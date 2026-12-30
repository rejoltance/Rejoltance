import { describe, expect, it } from 'vitest';
import { loadCatalog } from '@rejoltance/content';
import { createEngine, IllegalIntentError } from '@rejoltance/engine';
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
});
