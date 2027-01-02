import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  Ack,
  ClientToServerEvents,
  CreateRoomResponse,
  DomainEvent,
  Intent,
  MatchView,
  ServerToClientEvents,
} from '@rejoltance/contracts';
import { buildServer, type GameServer } from '../src/app.ts';

type GameClient = Socket<ServerToClientEvents, ClientToServerEvents>;
type MatchUpdatePayload = { view: MatchView; events: DomainEvent[] };

let server: GameServer;
let url: string;
const clients: GameClient[] = [];

const openClient = async (): Promise<GameClient> => {
  const client: GameClient = connect(url, { transports: ['websocket'] });
  clients.push(client);
  await new Promise<void>((resolve) => client.on('connect', () => resolve()));
  return client;
};

const nextUpdate = (client: GameClient): Promise<MatchUpdatePayload> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for matchUpdated')), 3000);
    client.once('matchUpdated', (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

const startSandbox = (client: GameClient, seed: number) =>
  new Promise<Ack<MatchView>>((resolve) => client.emit('startSandbox', { deckA: 'OG. M', deckB: 'OG C.', seed }, resolve));

const createRoom = (client: GameClient, deckName: string) =>
  new Promise<Ack<CreateRoomResponse>>((resolve) => client.emit('createRoom', { deckName }, resolve));

const joinRoom = (client: GameClient, roomCode: string, deckName: string) =>
  new Promise<Ack<MatchView>>((resolve) => client.emit('joinRoom', { roomCode, deckName }, resolve));

const sendIntent = (client: GameClient, matchId: string, intent: Intent) =>
  new Promise<Ack<MatchView>>((resolve) => client.emit('sendIntent', { matchId, intent }, resolve));

const unwrap = <T>(result: Ack<T>): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const startPvpMatch = async (hostDeck = 'OG. M', guestDeck = 'OG C.') => {
  const host = await openClient();
  const guest = await openClient();
  const room = unwrap(await createRoom(host, hostDeck));
  const joined = Promise.all([nextUpdate(host), nextUpdate(guest)]);
  unwrap(await joinRoom(guest, room.roomCode, guestDeck));
  const [hostUpdate, guestUpdate] = await joined;
  return { host, guest, room, hostUpdate, guestUpdate };
};

const advanceToRoundOne = async (host: GameClient, guest: GameClient, matchId: string) => {
  let step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
  unwrap(await sendIntent(host, matchId, { type: 'mulligan', cardInstanceIds: [] }));
  await step;

  step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
  unwrap(await sendIntent(guest, matchId, { type: 'mulligan', cardInstanceIds: [] }));
  await step;

  step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
  unwrap(await sendIntent(host, matchId, { type: 'chooseOrder', wantsFirst: true }));
  await step;

  step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
  unwrap(await sendIntent(guest, matchId, { type: 'chooseOrder', wantsFirst: false }));
  return step;
};

beforeAll(async () => {
  let seed = 500;
  server = buildServer({ nextSeed: () => seed++ });
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = server.app.server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  for (const client of clients) client.close();
  await server.io.close();
  await server.app.close();
});

describe('seat authorization and intent guard (R-81, R-82)', () => {
  it('R82_rejects_intent_from_non_participant_in_pvp_and_sandbox', async () => {
    const { host, guest, room } = await startPvpMatch();
    const owner = await openClient();
    const stranger = await openClient();
    const sandbox = unwrap(await startSandbox(owner, 99));

    const leaked: MatchUpdatePayload[] = [];
    const onLeak = (payload: MatchUpdatePayload) => leaked.push(payload);
    host.on('matchUpdated', onLeak);
    guest.on('matchUpdated', onLeak);
    owner.on('matchUpdated', onLeak);

    const pvpAttempt = await sendIntent(stranger, room.matchId, { type: 'mulligan', cardInstanceIds: [] });
    const sandboxAttempt = await sendIntent(stranger, sandbox.matchId, { type: 'mulligan', cardInstanceIds: [] });
    await new Promise((resolve) => setTimeout(resolve, 40));

    host.off('matchUpdated', onLeak);
    guest.off('matchUpdated', onLeak);
    owner.off('matchUpdated', onLeak);

    expect(pvpAttempt).toEqual({ ok: false, error: 'You are not a player in this match.' });
    expect(sandboxAttempt).toEqual({ ok: false, error: 'You are not a player in this match.' });
    expect(leaked).toEqual([]);
    expect(server.sessions.getRecordedIntents(room.matchId)).toEqual([]);
    expect(server.sessions.getRecordedIntents(sandbox.matchId)).toEqual([]);
  });

  it('R82_rejects_off_turn_intents_in_round_1_while_allowing_surrender', async () => {
    const { host, guest, room } = await startPvpMatch();
    await advanceToRoundOne(host, guest, room.matchId);

    const guestCard = 5;
    const offTurnIntents: Intent[] = [
      { type: 'endStep' },
      { type: 'playCard', cardInstanceId: guestCard, lane: 0, targets: [] },
      { type: 'mulligan', cardInstanceIds: [] },
      { type: 'chooseOrder', wantsFirst: true },
    ];
    for (const intent of offTurnIntents) {
      expect(await sendIntent(guest, room.matchId, intent)).toEqual({ ok: false, error: 'It is not your turn.' });
    }

    const ended = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    const surrendered = unwrap(await sendIntent(guest, room.matchId, { type: 'surrender' }));
    await ended;
    expect(surrendered).toMatchObject({ phase: 'finished', result: { winnerSeat: 0, reason: 'surrender' } });
  });

  it('R82_rejects_waiting_match_intent_without_leaking_to_stranger', async () => {
    const host = await openClient();
    const stranger = await openClient();
    const guest = await openClient();
    const room = unwrap(await createRoom(host, 'OG C.'));

    expect(await sendIntent(host, room.matchId, { type: 'surrender' })).toEqual({
      ok: false,
      error: `Match '${room.matchId}' has not started yet.`,
    });
    expect(await sendIntent(stranger, room.matchId, { type: 'surrender' })).toEqual({
      ok: false,
      error: `Match '${room.matchId}' does not exist.`,
    });

    const joined = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    expect(unwrap(await joinRoom(guest, room.roomCode, 'OG P.')).matchId).toBe(room.matchId);
    await joined;
  });

  it('R82_rejects_seat_spoofing_payload_at_zod_boundary', async () => {
    const { host, room } = await startPvpMatch();
    const spoofed = { matchId: room.matchId, intent: { type: 'surrender' }, seat: 1 } as unknown as never;

    const result = await new Promise<Ack<MatchView>>((resolve) => host.emit('sendIntent', spoofed, resolve));

    expect(result).toEqual({ ok: false, error: expect.stringContaining('Invalid intent') });
    expect(server.sessions.getRecordedIntents(room.matchId)).toEqual([]);
  });

  it('R82_rejects_opponent_card_instance_id_in_mulligan_without_mutating_state', async () => {
    const { host, guestUpdate, room } = await startPvpMatch();
    const opponentCard = guestUpdate.view.you.hand[0];
    expect(opponentCard).toBeDefined();
    if (!opponentCard) return;

    const attempt = await sendIntent(host, room.matchId, { type: 'mulligan', cardInstanceIds: [opponentCard.instanceId] });

    expect(attempt).toEqual({ ok: false, error: `Card instance ${opponentCard.instanceId} is not in your hand.` });
    expect(server.sessions.getRecordedIntents(room.matchId)).toEqual([]);
  });

  it('R82_rejects_duplicate_mulligan_wrong_phase_and_post_finish_intents', async () => {
    const { host, guest, room } = await startPvpMatch();

    expect(await sendIntent(host, room.matchId, { type: 'chooseOrder', wantsFirst: true })).toEqual({
      ok: false,
      error: "Action 'chooseOrder' is not allowed now.",
    });

    let step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(host, room.matchId, { type: 'mulligan', cardInstanceIds: [] }));
    await step;

    expect(await sendIntent(host, room.matchId, { type: 'mulligan', cardInstanceIds: [] })).toEqual({
      ok: false,
      error: "Action 'mulligan' is not allowed now.",
    });

    step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(guest, room.matchId, { type: 'mulligan', cardInstanceIds: [] }));
    await step;

    expect(await sendIntent(host, room.matchId, { type: 'mulligan', cardInstanceIds: [] })).toEqual({
      ok: false,
      error: "Action 'mulligan' is not allowed now.",
    });

    step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(host, room.matchId, { type: 'chooseOrder', wantsFirst: true }));
    await step;

    expect(await sendIntent(host, room.matchId, { type: 'chooseOrder', wantsFirst: false })).toEqual({
      ok: false,
      error: "Action 'chooseOrder' is not allowed now.",
    });

    step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(host, room.matchId, { type: 'surrender' }));
    await step;

    expect(await sendIntent(guest, room.matchId, { type: 'surrender' })).toEqual({
      ok: false,
      error: 'The match is already finished.',
    });
  });

  it('R82_processes_concurrent_intents_sequentially_per_match', async () => {
    const { host, guest, room } = await startPvpMatch();
    const results = await Promise.all([
      sendIntent(host, room.matchId, { type: 'surrender' }),
      sendIntent(guest, room.matchId, { type: 'surrender' }),
    ]);

    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    expect(ok).toHaveLength(1);
    expect(failed).toEqual([{ ok: false, error: 'The match is already finished.' }]);
    expect(server.sessions.getRecordedIntents(room.matchId)).toHaveLength(1);
  });

  it('R82_rejects_reconnected_socket_using_old_match_id', async () => {
    const { host, room } = await startPvpMatch();
    host.close();
    const reconnected = await openClient();

    expect(await sendIntent(reconnected, room.matchId, { type: 'surrender' })).toEqual({
      ok: false,
      error: 'You are not a player in this match.',
    });
  });

  it('R82_blocks_second_active_pvp_match_for_same_socket', async () => {
    const { host, guest, room } = await startPvpMatch();
    const otherHost = await openClient();
    const otherRoom = unwrap(await createRoom(otherHost, 'OG B.'));

    expect(await createRoom(host, 'OG C.')).toEqual({ ok: false, error: 'You are already in an active match.' });
    expect(await joinRoom(guest, otherRoom.roomCode, 'OG P.')).toEqual({
      ok: false,
      error: 'You are already in an active match.',
    });

    const ended = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(host, room.matchId, { type: 'surrender' }));
    await ended;

    const next = unwrap(await createRoom(host, 'OG C.'));
    expect(next.roomCode).toHaveLength(5);
  });

  it('R81_wire_views_and_events_never_expose_opponent_instance_ids', async () => {
    const { host, guest, room, hostUpdate, guestUpdate } = await startPvpMatch();
    const hostPayloads: MatchUpdatePayload[] = [hostUpdate];
    const guestInstanceIds = new Set<number>(guestUpdate.view.you.hand.map((c) => c.instanceId));

    const hostReplace = hostUpdate.view.you.hand.slice(0, 2).map((c) => c.instanceId);
    const guestReplace = guestUpdate.view.you.hand.slice(0, 2).map((c) => c.instanceId);

    let step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(host, room.matchId, { type: 'mulligan', cardInstanceIds: hostReplace }));
    const [h1] = await step;
    hostPayloads.push(h1);

    step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(guest, room.matchId, { type: 'mulligan', cardInstanceIds: guestReplace }));
    const [h2, g2] = await step;
    hostPayloads.push(h2);
    for (const card of g2.view.you.hand) guestInstanceIds.add(card.instanceId);

    step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(host, room.matchId, { type: 'chooseOrder', wantsFirst: true }));
    hostPayloads.push((await step)[0]);

    step = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(guest, room.matchId, { type: 'chooseOrder', wantsFirst: false }));
    hostPayloads.push((await step)[0]);

    expect(guestInstanceIds.size).toBe(6);
    for (const payload of hostPayloads) {
      expect(payload.view.opponent).not.toHaveProperty('hand');
      expect(payload.view.opponent).not.toHaveProperty('deck');
      const serialized = JSON.stringify(payload);
      for (const id of guestInstanceIds) {
        expect(serialized).not.toMatch(new RegExp(`"instanceId":${id}([,}])`));
      }
      for (const event of payload.events) {
        if (event.type === 'cardDrawn' && event.seat === 1) {
          expect(event.instanceId).toBe(0);
          expect(event.cardId).toBe(0);
        }
      }
    }
  });
});
