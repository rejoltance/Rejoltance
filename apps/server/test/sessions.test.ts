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
});
