import { randomInt, randomUUID } from 'node:crypto';
import type { CreateRoomResponse, DomainEvent, Intent, MatchView } from '@rejoltance/contracts';
import type { CardCatalog } from '@rejoltance/content';
import { IllegalIntentError, toView, toViewerEvents, type MatchEngine, type MatchState } from '@rejoltance/engine';
import { assertIntentAuthorized, resolveSeat, type Seat } from './intentGuard.ts';
import { generateRoomCode, normalizeRoomCode } from './roomCode.ts';

export interface RecordedIntent {
  readonly seat: Seat;
  readonly intent: Intent;
}

export interface SeatUpdate {
  readonly seat: Seat;
  readonly socketId: string;
  readonly view: MatchView;
  readonly events: DomainEvent[];
}

export interface ApplyResult {
  readonly callerView: MatchView;
  readonly updates: readonly SeatUpdate[];
}

export interface SessionManagerOptions {
  now?: () => Date;
  nextSeed?: () => number;
  nextRoomCode?: () => string;
  maxRooms?: number;
}

type RoomRecord =
  | {
      readonly status: 'waiting';
      readonly roomCode: string;
      readonly matchId: string;
      readonly hostSocketId: string;
      readonly hostDeckName: string;
    }
  | {
      readonly status: 'playing';
      readonly roomCode: string;
      readonly matchId: string;
    };

interface MatchSession {
  readonly id: string;
  readonly seed: number;
  readonly mode: 'sandbox' | 'pvp';
  readonly roomCode: string | null;
  readonly seats: readonly [string, string];
  state: MatchState;
  /** Replay = seed + ordered intents with seat (ADR-0004, R-83). */
  readonly intents: RecordedIntent[];
}

const DEFAULT_MAX_ROOMS = 100;
const MAX_CODE_ATTEMPTS = 16;

/**
 * Owns waiting rooms and live matches in memory. Node runs one intent at a time and the engine is synchronous,
 * so the engine never sees concurrent changes to one match.
 */
export class MatchSessionManager {
  readonly #sessions = new Map<string, MatchSession>();
  readonly #roomsByCode = new Map<string, RoomRecord>();
  readonly #waitingCodeBySocket = new Map<string, string>();
  readonly #catalog: CardCatalog;
  readonly #engine: MatchEngine;
  readonly #now: () => Date;
  readonly #nextSeed: () => number;
  readonly #nextRoomCode: () => string;
  readonly #maxRooms: number;

  constructor(catalog: CardCatalog, engine: MatchEngine, options: SessionManagerOptions = {}) {
    this.#catalog = catalog;
    this.#engine = engine;
    this.#now = options.now ?? (() => new Date());
    this.#nextSeed = options.nextSeed ?? (() => randomInt(0, 2 ** 48));
    this.#nextRoomCode = options.nextRoomCode ?? generateRoomCode;
    this.#maxRooms = options.maxRooms ?? DEFAULT_MAX_ROOMS;
  }

  get activeMatches(): number {
    let count = 0;
    for (const session of this.#sessions.values()) {
      if (session.state.result === null) count++;
    }
    return count;
  }

  get waitingRooms(): number {
    return this.#waitingCodeBySocket.size;
  }

  getRecordedIntents(matchId: string): readonly RecordedIntent[] {
    return this.#sessions.get(matchId)?.intents ?? [];
  }

  createSandbox(ownerId: string, deckA: string, deckB: string, seed?: number): MatchView {
    if (this.#hasActivePvpMatch(ownerId)) {
      throw new IllegalIntentError('You are already in an active match.');
    }
    const matchId = this.#newMatchId();
    const matchSeed = seed ?? this.#nextSeed();
    const { state } = this.#engine.newMatch({ matchId, seed: matchSeed, deckSeatA: this.#deck(deckA), deckSeatB: this.#deck(deckB) });
    this.handleDisconnect(ownerId);
    this.#sessions.set(matchId, { id: matchId, seed: matchSeed, mode: 'sandbox', roomCode: null, seats: [ownerId, ownerId], state, intents: [] });
    return toView(this.#catalog, this.#engine, state, 0);
  }

  createRoom(socketId: string, deckName: string): CreateRoomResponse {
    if (this.#hasActivePvpMatch(socketId)) {
      throw new IllegalIntentError('You are already in an active match.');
    }
    this.#deck(deckName);
    const previousCode = this.#waitingCodeBySocket.get(socketId);
    if (previousCode === undefined && this.#roomsByCode.size >= this.#maxRooms) {
      throw new IllegalIntentError('Maximum number of rooms reached.');
    }

    // Allocate the new room before discarding the host's previous waiting room so failures stay atomic.
    const roomCode = this.#allocateRoomCode();
    const matchId = this.#newMatchId();
    if (previousCode !== undefined) this.handleDisconnect(socketId);

    this.#roomsByCode.set(roomCode, { status: 'waiting', roomCode, matchId, hostSocketId: socketId, hostDeckName: deckName });
    this.#waitingCodeBySocket.set(socketId, roomCode);
    return { roomCode, matchId };
  }

  joinRoom(socketId: string, rawCode: string, deckName: string): ApplyResult {
    if (this.#hasActivePvpMatch(socketId)) {
      throw new IllegalIntentError('You are already in an active match.');
    }
    const roomCode = normalizeRoomCode(rawCode);
    const room = this.#roomsByCode.get(roomCode);
    if (!room) throw new IllegalIntentError('Room not found.');
    if (room.status === 'playing') throw new IllegalIntentError('Room is full.');
    if (room.hostSocketId === socketId) throw new IllegalIntentError('You cannot join your own room.');

    const deckSeatA = this.#deck(room.hostDeckName);
    const deckSeatB = this.#deck(deckName);
    const matchSeed = this.#nextSeed();
    const { state, events } = this.#engine.newMatch({ matchId: room.matchId, seed: matchSeed, deckSeatA, deckSeatB });

    // Close the guest's own waiting room only after validation and match creation succeed.
    this.handleDisconnect(socketId);

    const session: MatchSession = {
      id: room.matchId,
      seed: matchSeed,
      mode: 'pvp',
      roomCode,
      seats: [room.hostSocketId, socketId],
      state,
      intents: [],
    };
    this.#roomsByCode.set(roomCode, { status: 'playing', roomCode, matchId: room.matchId });
    this.#waitingCodeBySocket.delete(room.hostSocketId);
    this.#sessions.set(room.matchId, session);

    const updates = this.#buildUpdates(session, state, events);
    const guestUpdate = updates[1];
    if (!guestUpdate) throw new Error('PvP join did not produce a guest update.');
    return { callerView: guestUpdate.view, updates };
  }

  apply(matchId: string, socketId: string, intent: Intent): ApplyResult {
    const session = this.#sessions.get(matchId);
    if (!session) {
      if (this.#isHostOfWaitingMatch(matchId, socketId)) {
        throw new IllegalIntentError(`Match '${matchId}' has not started yet.`);
      }
      throw new IllegalIntentError(`Match '${matchId}' does not exist.`);
    }

    const seat = resolveSeat(session.mode, session.seats, socketId);
    assertIntentAuthorized(this.#engine, session.state, seat, intent);
    const result = this.#engine.reduce(session.state, seat, intent);
    session.state = result.state;
    session.intents.push({ seat, intent });

    // Release the room code once the match finishes so maxRooms counts only waiting/active rooms.
    if (result.state.result !== null && session.roomCode !== null) {
      this.#roomsByCode.delete(session.roomCode);
    }

    const updates = this.#buildUpdates(session, result.state, result.events);
    const callerUpdate = updates[seat];
    if (!callerUpdate) throw new Error(`Missing update for seat ${seat}.`);
    return { callerView: callerUpdate.view, updates };
  }

  /** Removes a waiting room hosted by `socketId`. Active matches stay alive (reconnect is backlog E3-S05). */
  handleDisconnect(socketId: string): void {
    const roomCode = this.#waitingCodeBySocket.get(socketId);
    if (roomCode === undefined) return;
    this.#waitingCodeBySocket.delete(socketId);
    const room = this.#roomsByCode.get(roomCode);
    if (room && room.status === 'waiting' && room.hostSocketId === socketId) {
      this.#roomsByCode.delete(roomCode);
    }
  }

  #buildUpdates(session: MatchSession, state: MatchState, events: readonly DomainEvent[]): SeatUpdate[] {
    const seats: readonly Seat[] = session.mode === 'sandbox' ? [0] : [0, 1];
    return seats.map((seat) => ({
      seat,
      socketId: session.seats[seat],
      view: toView(this.#catalog, this.#engine, state, seat),
      events: toViewerEvents(events, seat),
    }));
  }

  #hasActivePvpMatch(socketId: string): boolean {
    for (const session of this.#sessions.values()) {
      if (session.mode === 'pvp' && session.state.result === null && (session.seats[0] === socketId || session.seats[1] === socketId)) {
        return true;
      }
    }
    return false;
  }

  #isHostOfWaitingMatch(matchId: string, socketId: string): boolean {
    for (const room of this.#roomsByCode.values()) {
      if (room.status === 'waiting' && room.matchId === matchId && room.hostSocketId === socketId) {
        return true;
      }
    }
    return false;
  }

  #allocateRoomCode(): string {
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const code = normalizeRoomCode(this.#nextRoomCode());
      if (code.length > 0 && !this.#roomsByCode.has(code)) return code;
    }
    throw new IllegalIntentError('Could not allocate a unique room code. Please try again.');
  }

  #newMatchId(): string {
    const stamp = this.#now().toISOString().replace(/\D/g, '').slice(0, 14);
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const candidate = `m-${stamp}-${randomUUID().slice(0, 12)}`;
      if (!this.#sessions.has(candidate) && !this.#hasWaitingMatchId(candidate)) return candidate;
    }
    throw new Error('Could not allocate a unique matchId.');
  }

  #hasWaitingMatchId(matchId: string): boolean {
    for (const room of this.#roomsByCode.values()) {
      if (room.matchId === matchId) return true;
    }
    return false;
  }

  #deck(name: string): number[] {
    const deck = this.#catalog.starterDecks.find((d) => d.name === name);
    if (!deck) throw new IllegalIntentError(`Unknown starter deck '${name}'.`);
    return [...deck.cards];
  }
}
