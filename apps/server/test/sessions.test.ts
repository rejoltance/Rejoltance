import { describe, expect, it } from 'vitest';
import type { LegalAction } from '@rejoltance/contracts';
import { loadCatalog } from '@rejoltance/content';
import { createEngine, IllegalIntentError, type MatchEngine, type MatchState } from '@rejoltance/engine';
import { assertIntentAuthorized } from '../src/intentGuard.ts';
import { generateRoomCode, normalizeRoomCode, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '../src/roomCode.ts';
import { MatchSessionManager } from '../src/sessions.ts';

const catalog = loadCatalog();
const engine = createEngine(catalog);

const makeManager = (options: ConstructorParameters<typeof MatchSessionManager>[2] = {}) =>
  new MatchSessionManager(catalog, engine, { nextSeed: () => 42, ...options });

describe('roomCode', () => {
  it('generates 5-character codes using only the unambiguous alphabet', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      for (const ch of code) expect(ROOM_CODE_ALPHABET).toContain(ch);
      expect(code).not.toMatch(/[0O1I]/);
    }
  });

  it('normalizes room codes by trimming and uppercasing', () => {
    expect(normalizeRoomCode(' ab34k ')).toBe('AB34K');
  });
});

describe('MatchSessionManager rooms', () => {
  it('retries when the generated room code collides and fails loud when exhausted', () => {
    const seq = ['AAAAA', 'AAAAA', 'BBBBB'];
    let i = 0;
    const manager = makeManager({ nextRoomCode: () => seq[i++] ?? 'AAAAA' });

    const first = manager.createRoom('host-1', 'OG C.');
    const second = manager.createRoom('host-2', 'OG P.');
    expect(first.roomCode).toBe('AAAAA');
    expect(second.roomCode).toBe('BBBBB');

    const stuck = makeManager({ nextRoomCode: () => 'XXXXX' });
    stuck.createRoom('host-1', 'OG C.');
    expect(() => stuck.createRoom('host-2', 'OG P.')).toThrow(IllegalIntentError);
  });

  it('keeps the previous waiting room intact if reallocating a new code fails', () => {
    const manager = makeManager({ nextRoomCode: () => 'SAME2' });
    const first = manager.createRoom('host-1', 'OG C.');

    expect(() => manager.createRoom('host-1', 'OG P.')).toThrow('Could not allocate a unique room code.');
    expect(manager.waitingRooms).toBe(1);
    expect(manager.joinRoom('guest-1', first.roomCode, 'OG P.').callerView.matchId).toBe(first.matchId);
  });

  it('rejects unknown decks without corrupting the waiting room', () => {
    const manager = makeManager({ nextRoomCode: () => 'ABCDE' });

    expect(() => manager.createRoom('host-1', 'Nope')).toThrow("Unknown starter deck 'Nope'.");
    expect(manager.waitingRooms).toBe(0);

    const { roomCode } = manager.createRoom('host-1', 'OG C.');
    expect(() => manager.joinRoom('guest-1', roomCode, 'Nope')).toThrow("Unknown starter deck 'Nope'.");
    expect(manager.waitingRooms).toBe(1);
    expect(manager.activeMatches).toBe(0);
  });

  it('enforces maxRooms and frees the slot when the host disconnects while waiting', () => {
    let n = 0;
    const codes = ['AAAA2', 'BBBB2', 'CCCC2'];
    const manager = makeManager({ maxRooms: 1, nextRoomCode: () => codes[n++] ?? 'DDDD2' });

    const room = manager.createRoom('host-1', 'OG C.');
    expect(() => manager.createRoom('host-2', 'OG P.')).toThrow('Maximum number of rooms reached.');

    manager.handleDisconnect('host-1');
    expect(manager.waitingRooms).toBe(0);
    expect(() => manager.joinRoom('guest-1', room.roomCode, 'OG P.')).toThrow('Room not found.');

    const next = manager.createRoom('host-2', 'OG P.');
    expect(next.roomCode).toBe('BBBB2');
  });

  it('releases maxRooms and decrements activeMatches when a match finishes while keeping replay intents', () => {
    let n = 0;
    const codes = ['MATCH', 'NEXT2'];
    const manager = makeManager({ maxRooms: 1, nextRoomCode: () => codes[n++] ?? 'FULL2' });

    const first = manager.createRoom('host-1', 'OG C.');
    manager.joinRoom('guest-1', first.roomCode, 'OG P.');
    expect(manager.activeMatches).toBe(1);
    expect(() => manager.createRoom('host-2', 'OG B.')).toThrow('Maximum number of rooms reached.');

    manager.apply(first.matchId, 'host-1', { type: 'surrender' });
    expect(manager.activeMatches).toBe(0);
    expect(manager.getRecordedIntents(first.matchId)).toEqual([{ seat: 0, intent: { type: 'surrender' } }]);

    const second = manager.createRoom('host-2', 'OG B.');
    expect(second.roomCode).toBe('NEXT2');
  });

  it('closes the previous waiting room when the same socket calls createRoom again', () => {
    let n = 0;
    const codes = ['FIRST', 'SEC22'];
    const manager = makeManager({ nextRoomCode: () => codes[n++] ?? 'THIRD' });

    const first = manager.createRoom('host-1', 'OG C.');
    const second = manager.createRoom('host-1', 'OG P.');

    expect(manager.waitingRooms).toBe(1);
    expect(() => manager.joinRoom('guest-1', first.roomCode, 'OG B.')).toThrow('Room not found.');
    expect(manager.joinRoom('guest-1', second.roomCode, 'OG B.').callerView.yourSeat).toBe(1);
  });

  it('closes a player waiting room only after a valid joinRoom or createSandbox succeeds', () => {
    let n = 0;
    const codes = ['ROOMA', 'ROOMB', 'ROOMC'];
    const manager = makeManager({ nextRoomCode: () => codes[n++] ?? 'ROOMD' });

    const roomA = manager.createRoom('player-a', 'OG C.');
    const roomB = manager.createRoom('player-b', 'OG P.');

    expect(() => manager.joinRoom('player-b', 'ZZZZZ', 'OG P.')).toThrow('Room not found.');
    expect(() => manager.joinRoom('player-b', roomA.roomCode, 'Invalid')).toThrow("Unknown starter deck 'Invalid'.");
    expect(manager.waitingRooms).toBe(2);

    manager.joinRoom('player-b', roomA.roomCode, 'OG P.');
    expect(manager.waitingRooms).toBe(0);
    expect(() => manager.joinRoom('player-c', roomB.roomCode, 'OG B.')).toThrow('Room not found.');

    const roomC = manager.createRoom('sandbox-user', 'OG C.');
    manager.createSandbox('sandbox-user', 'OG C.', 'OG P.', 1);
    expect(manager.waitingRooms).toBe(0);
    expect(() => manager.joinRoom('player-c', roomC.roomCode, 'OG B.')).toThrow('Room not found.');
  });

  it('rejects joining your own room and records intents with their seat', () => {
    const manager = makeManager({ nextRoomCode: () => 'QWERT' });
    const { roomCode, matchId } = manager.createRoom('host-1', 'OG C.');

    expect(() => manager.joinRoom('host-1', roomCode, 'OG P.')).toThrow('You cannot join your own room.');

    manager.joinRoom('guest-1', roomCode, 'OG P.');
    manager.apply(matchId, 'host-1', { type: 'mulligan', cardInstanceIds: [] });
    manager.apply(matchId, 'guest-1', { type: 'mulligan', cardInstanceIds: [] });

    expect(manager.getRecordedIntents(matchId)).toEqual([
      { seat: 0, intent: { type: 'mulligan', cardInstanceIds: [] } },
      { seat: 1, intent: { type: 'mulligan', cardInstanceIds: [] } },
    ]);
  });

  it('generates distinct matchIds even when the clock does not advance', () => {
    const manager = makeManager({ now: () => new Date('2026-12-30T10:00:00.000Z') });
    const ids = new Set<string>();
    for (let i = 0; i < 30; i++) {
      ids.add(manager.createSandbox(`owner-${i}`, 'OG C.', 'OG P.', i).matchId);
    }
    expect(ids.size).toBe(30);
    expect(manager.activeMatches).toBe(30);
  });

  it('blocks createRoom, joinRoom and createSandbox while a socket is in an active PvP match and unblocks after surrender', () => {
    let n = 0;
    const codes = ['PLAY1', 'OPEN2', 'NEW33'];
    const manager = makeManager({ nextRoomCode: () => codes[n++] ?? 'MORE4' });

    const active = manager.createRoom('host-1', 'OG C.');
    const other = manager.createRoom('host-2', 'OG B.');
    manager.joinRoom('guest-1', active.roomCode, 'OG P.');

    expect(() => manager.createRoom('host-1', 'OG C.')).toThrow('You are already in an active match.');
    expect(() => manager.joinRoom('host-1', other.roomCode, 'OG C.')).toThrow('You are already in an active match.');
    expect(() => manager.createSandbox('host-1', 'OG C.', 'OG P.', 1)).toThrow('You are already in an active match.');
    expect(() => manager.createRoom('guest-1', 'OG P.')).toThrow('You are already in an active match.');
    expect(() => manager.joinRoom('guest-1', other.roomCode, 'OG P.')).toThrow('You are already in an active match.');
    expect(() => manager.createSandbox('guest-1', 'OG C.', 'OG P.', 2)).toThrow('You are already in an active match.');

    manager.apply(active.matchId, 'host-1', { type: 'surrender' });

    expect(manager.createSandbox('host-1', 'OG C.', 'OG P.', 1).yourSeat).toBe(0);
    expect(manager.createRoom('host-1', 'OG C.').roomCode).toBe('NEW33');
    expect(manager.joinRoom('guest-1', other.roomCode, 'OG P.').callerView.matchId).toBe(other.matchId);
  });

  it('distinguishes waiting matchId only for the host', () => {
    const manager = makeManager({ nextRoomCode: () => 'WAIT2' });
    const room = manager.createRoom('host-1', 'OG C.');

    expect(() => manager.apply(room.matchId, 'host-1', { type: 'surrender' })).toThrow(
      `Match '${room.matchId}' has not started yet.`,
    );
    expect(() => manager.apply(room.matchId, 'stranger-1', { type: 'surrender' })).toThrow(
      `Match '${room.matchId}' does not exist.`,
    );
  });
});

describe('assertIntentAuthorized', () => {
  const makeFakeEngine = (actionsBySeat: Record<0 | 1, LegalAction[]>): MatchEngine => ({
    newMatch: engine.newMatch,
    reduce: engine.reduce,
    legalActions: (_state, seat) => (seat === 0 ? actionsBySeat[0] : actionsBySeat[1]),
  });

  const baseState = (): MatchState => ({
    ...engine.newMatch({ matchId: 'fake', seed: 1, deckSeatA: catalog.starterDecks[0]!.cards, deckSeatB: catalog.starterDecks[0]!.cards }).state,
    round: 1,
    phase: 'unitStep',
    activeSeat: 0,
    firstSeat: 0,
  });

  it('checks playCard cardInstanceId and lanes against legalActions', () => {
    const fake = makeFakeEngine({
      0: [
        { kind: 'playCard', cardInstanceId: 7, lanes: [0, 2] },
        { kind: 'playCard', cardInstanceId: 9, lanes: null },
        { kind: 'surrender', cardInstanceId: null, lanes: null },
      ],
      1: [{ kind: 'surrender', cardInstanceId: null, lanes: null }],
    });
    const state = baseState();

    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 7, lane: 0, targets: [] })).not.toThrow();
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 7, lane: 2, targets: [] })).not.toThrow();
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 7, lane: 1, targets: [] })).toThrow(
      "Action 'playCard' is not allowed now.",
    );
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 7, lane: null, targets: [] })).toThrow(
      "Action 'playCard' is not allowed now.",
    );
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 8, lane: 0, targets: [] })).toThrow(
      "Action 'playCard' is not allowed now.",
    );
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 9, lane: null, targets: [] })).not.toThrow();
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 9, lane: 0, targets: [] })).toThrow(
      "Action 'playCard' is not allowed now.",
    );
  });

  it('rejects off-turn intents except surrender and legal pending answers, enforces strict legalActions on-turn, and blocks finished matches', () => {
    const fake = makeFakeEngine({
      0: [{ kind: 'surrender', cardInstanceId: null, lanes: null }],
      1: [
        { kind: 'answerPending', cardInstanceId: null, lanes: null },
        { kind: 'surrender', cardInstanceId: null, lanes: null },
      ],
    });
    const state = baseState();

    expect(() => assertIntentAuthorized(fake, state, 1, { type: 'endStep' })).toThrow('It is not your turn.');
    expect(() => assertIntentAuthorized(fake, state, 1, { type: 'playCard', cardInstanceId: 7, lane: 0, targets: [] })).toThrow(
      'It is not your turn.',
    );
    expect(() => assertIntentAuthorized(fake, state, 1, { type: 'surrender' })).not.toThrow();
    expect(() =>
      assertIntentAuthorized(fake, state, 1, { type: 'answerPending', pendingId: 'p1', targets: [] }),
    ).not.toThrow();
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'endStep' })).toThrow("Action 'endStep' is not allowed now.");
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'playCard', cardInstanceId: 7, lane: 0, targets: [] })).toThrow(
      "Action 'playCard' is not allowed now.",
    );
    expect(() => assertIntentAuthorized(fake, state, 0, { type: 'answerPending', pendingId: 'p1', targets: [] })).toThrow(
      "Action 'answerPending' is not allowed now.",
    );

    const finished: MatchState = { ...state, phase: 'finished', activeSeat: null, result: { winnerSeat: 0, reason: 'surrender' } };
    expect(() => assertIntentAuthorized(fake, finished, 0, { type: 'surrender' })).toThrow('The match is already finished.');
  });
});
