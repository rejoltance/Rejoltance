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

const isDrawEvent = (seat: 0 | 1) => (e: DomainEvent): e is Extract<DomainEvent, { type: 'cardDrawn' }> =>
  e.type === 'cardDrawn' && e.seat === seat;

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

beforeAll(async () => {
  let seed = 100;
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

describe('PvP rooms over Socket.IO', () => {
  it('R80_pvp_room_create_join_and_fog_of_war', async () => {
    const host = await openClient();
    const guest = await openClient();

    const room = unwrap(await createRoom(host, 'OG. M'));
    expect(room.roomCode).toHaveLength(5);

    const hostUpdatePromise = nextUpdate(host);
    const guestUpdatePromise = nextUpdate(guest);
    const guestAckView = unwrap(await joinRoom(guest, ` ${room.roomCode.toLowerCase()} `, 'OG C.'));
    const [hostUpdate, guestUpdate] = await Promise.all([hostUpdatePromise, guestUpdatePromise]);

    expect(guestAckView.matchId).toBe(room.matchId);
    expect(guestAckView.yourSeat).toBe(1);
    expect(hostUpdate.view.matchId).toBe(room.matchId);
    expect(hostUpdate.view.yourSeat).toBe(0);
    expect(guestUpdate.view.yourSeat).toBe(1);

    // R-80: each player sees only their own hand and the opponent's count.
    expect(hostUpdate.view.you.hand).toHaveLength(4);
    expect(hostUpdate.view.you.hand.every((c) => c.cardId > 0)).toBe(true);
    expect(hostUpdate.view.opponent.handCount).toBe(4);
    expect(guestUpdate.view.you.hand).toHaveLength(4);
    expect(guestUpdate.view.you.hand.every((c) => c.cardId > 0)).toBe(true);
    expect(guestUpdate.view.opponent.handCount).toBe(4);

    // R-80: opponent cardDrawn events are redacted to instanceId 0 and cardId 0.
    expect(hostUpdate.events.some((e) => e.type === 'matchStarted')).toBe(true);
    const hostOppDraws = hostUpdate.events.filter(isDrawEvent(1));
    const guestOppDraws = guestUpdate.events.filter(isDrawEvent(0));
    expect(hostOppDraws).toHaveLength(4);
    expect(guestOppDraws).toHaveLength(4);
    expect(hostOppDraws.every((e) => e.cardId === 0 && e.instanceId === 0)).toBe(true);
    expect(guestOppDraws.every((e) => e.cardId === 0 && e.instanceId === 0)).toBe(true);
  });

  it('R80_mulligan_card_replacement_redacts_drawn_cards_for_opponent', async () => {
    const host = await openClient();
    const guest = await openClient();
    const room = unwrap(await createRoom(host, 'OG. M'));
    const joinHost = nextUpdate(host);
    const joinGuest = nextUpdate(guest);
    unwrap(await joinRoom(guest, room.roomCode, 'OG C.'));
    const [initialHost] = await Promise.all([joinHost, joinGuest]);

    const replacedCard = initialHost.view.you.hand[0];
    expect(replacedCard).toBeDefined();
    if (!replacedCard) return;

    const hostMull = nextUpdate(host);
    const guestMull = nextUpdate(guest);
    unwrap(await sendIntent(host, room.matchId, { type: 'mulligan', cardInstanceIds: [replacedCard.instanceId] }));
    const [afterHost, afterGuest] = await Promise.all([hostMull, guestMull]);

    const hostDraws = afterHost.events.filter(isDrawEvent(0));
    const guestSeesHostDraws = afterGuest.events.filter(isDrawEvent(0));
    expect(hostDraws).toHaveLength(1);
    expect(hostDraws[0]?.cardId).toBeGreaterThan(0);
    expect(hostDraws[0]?.instanceId).toBeGreaterThan(0);
    expect(guestSeesHostDraws).toEqual([{ type: 'cardDrawn', seat: 0, instanceId: 0, cardId: 0 }]);
    expect(afterGuest.events).toContainEqual({ type: 'mulliganDone', seat: 0, replaced: 1 });
  });

  it('plays mulligan, chooseOrder, round 1 start and surrender between two players', async () => {
    const host = await openClient();
    const guest = await openClient();
    const room = unwrap(await createRoom(host, 'OG. M'));
    const joinHost = nextUpdate(host);
    const joinGuest = nextUpdate(guest);
    unwrap(await joinRoom(guest, room.roomCode, 'OG C.'));
    await Promise.all([joinHost, joinGuest]);

    let hUp = nextUpdate(host);
    let gUp = nextUpdate(guest);
    unwrap(await sendIntent(host, room.matchId, { type: 'mulligan', cardInstanceIds: [] }));
    const [m1Host, m1Guest] = await Promise.all([hUp, gUp]);
    expect(m1Host.view.pending).toBeNull();
    expect(m1Guest.view.pending?.kind).toBe('mulligan');
    expect(m1Guest.events).toContainEqual({ type: 'mulliganDone', seat: 0, replaced: 0 });

    hUp = nextUpdate(host);
    gUp = nextUpdate(guest);
    unwrap(await sendIntent(guest, room.matchId, { type: 'mulligan', cardInstanceIds: [] }));
    expect((await hUp).view.phase).toBe('chooseOrder');
    expect((await gUp).view.phase).toBe('chooseOrder');

    hUp = nextUpdate(host);
    gUp = nextUpdate(guest);
    unwrap(await sendIntent(host, room.matchId, { type: 'chooseOrder', wantsFirst: true }));
    await Promise.all([hUp, gUp]);

    hUp = nextUpdate(host);
    gUp = nextUpdate(guest);
    unwrap(await sendIntent(guest, room.matchId, { type: 'chooseOrder', wantsFirst: false }));
    const [r1Host, r1Guest] = await Promise.all([hUp, gUp]);
    expect(r1Host.view).toMatchObject({ round: 1, phase: 'unitStep', activeSeat: 0 });
    expect(r1Guest.view).toMatchObject({ round: 1, phase: 'unitStep', activeSeat: 0 });

    hUp = nextUpdate(host);
    gUp = nextUpdate(guest);
    unwrap(await sendIntent(host, room.matchId, { type: 'surrender' }));
    const [endHost, endGuest] = await Promise.all([hUp, gUp]);
    expect(endHost.view).toMatchObject({ phase: 'finished', result: { winnerSeat: 1, reason: 'surrender' } });
    expect(endGuest.view).toMatchObject({ phase: 'finished', result: { winnerSeat: 1, reason: 'surrender' } });
  });

  it('R82_rejects_stranger_and_unknown_match_intents', async () => {
    const host = await openClient();
    const guest = await openClient();
    const stranger = await openClient();
    const room = unwrap(await createRoom(host, 'OG C.'));
    const joinHost = nextUpdate(host);
    const joinGuest = nextUpdate(guest);
    unwrap(await joinRoom(guest, room.roomCode, 'OG P.'));
    await Promise.all([joinHost, joinGuest]);

    const leaked: MatchUpdatePayload[] = [];
    const onLeak = (payload: MatchUpdatePayload) => leaked.push(payload);
    host.on('matchUpdated', onLeak);
    guest.on('matchUpdated', onLeak);

    const hijack = await sendIntent(stranger, room.matchId, { type: 'surrender' });
    const missing = await sendIntent(stranger, 'm-nonexistent', { type: 'surrender' });
    await new Promise((resolve) => setTimeout(resolve, 50));

    host.off('matchUpdated', onLeak);
    guest.off('matchUpdated', onLeak);

    expect(hijack).toEqual({ ok: false, error: 'You are not a player in this match.' });
    expect(missing).toEqual({ ok: false, error: "Match 'm-nonexistent' does not exist." });
    expect(leaked).toEqual([]);
  });

  it('isolates matchUpdated broadcasts between two parallel PvP matches', async () => {
    const aHost = await openClient();
    const aGuest = await openClient();
    const bHost = await openClient();
    const bGuest = await openClient();

    const roomA = unwrap(await createRoom(aHost, 'OG C.'));
    const roomB = unwrap(await createRoom(bHost, 'OG B.'));
    const joinedA = Promise.all([nextUpdate(aHost), nextUpdate(aGuest)]);
    unwrap(await joinRoom(aGuest, roomA.roomCode, 'OG P.'));
    await joinedA;

    const joinedB = Promise.all([nextUpdate(bHost), nextUpdate(bGuest)]);
    unwrap(await joinRoom(bGuest, roomB.roomCode, 'OG. M'));
    await joinedB;

    const leakedToB: MatchUpdatePayload[] = [];
    const onLeak = (payload: MatchUpdatePayload) => leakedToB.push(payload);
    bHost.on('matchUpdated', onLeak);
    bGuest.on('matchUpdated', onLeak);

    const endA = Promise.all([nextUpdate(aHost), nextUpdate(aGuest)]);
    unwrap(await sendIntent(aHost, roomA.matchId, { type: 'surrender' }));
    await endA;
    await new Promise((resolve) => setTimeout(resolve, 50));

    bHost.off('matchUpdated', onLeak);
    bGuest.off('matchUpdated', onLeak);
    expect(leakedToB).toEqual([]);
  });

  it('keeps an active match alive when the host disconnects', async () => {
    const host = await openClient();
    const guest = await openClient();
    const room = unwrap(await createRoom(host, 'OG C.'));
    const joined = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await joinRoom(guest, room.roomCode, 'OG P.'));
    await joined;

    host.close();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const result = unwrap(await sendIntent(guest, room.matchId, { type: 'surrender' }));
    expect(result).toMatchObject({ phase: 'finished', result: { winnerSeat: 0, reason: 'surrender' } });
  });

  it('reports live waitingRooms and activeMatches counts on GET /api/info', async () => {
    const readInfo = async () =>
      (await server.app.inject({ method: 'GET', url: '/api/info' })).json<{
        name: string;
        activeMatches: number;
        waitingRooms: number;
      }>();

    const before = await readInfo();
    const host = await openClient();
    const guest = await openClient();

    const room = unwrap(await createRoom(host, 'OG C.'));
    expect(await readInfo()).toEqual({
      name: 'Rejoltance',
      activeMatches: before.activeMatches,
      waitingRooms: before.waitingRooms + 1,
    });

    const joined = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await joinRoom(guest, room.roomCode, 'OG P.'));
    await joined;
    expect(await readInfo()).toEqual({
      name: 'Rejoltance',
      activeMatches: before.activeMatches + 1,
      waitingRooms: before.waitingRooms,
    });

    const ended = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await sendIntent(host, room.matchId, { type: 'surrender' }));
    await ended;
    expect(await readInfo()).toEqual({
      name: 'Rejoltance',
      activeMatches: before.activeMatches,
      waitingRooms: before.waitingRooms,
    });
  });

  it('rejects a third player on a full room and an unknown room code', async () => {
    const host = await openClient();
    const guest = await openClient();
    const stranger = await openClient();
    const room = unwrap(await createRoom(host, 'OG C.'));
    const joined = Promise.all([nextUpdate(host), nextUpdate(guest)]);
    unwrap(await joinRoom(guest, room.roomCode, 'OG P.'));
    await joined;

    expect(await joinRoom(stranger, room.roomCode, 'OG B.')).toEqual({ ok: false, error: 'Room is full.' });
    expect(await joinRoom(stranger, 'ZZZZZ', 'OG B.')).toEqual({ ok: false, error: 'Room not found.' });
  });

  it('removes a waiting room when the host disconnects before a guest joins', async () => {
    const host = await openClient();
    const guest = await openClient();
    const room = unwrap(await createRoom(host, 'OG C.'));

    host.close();
    const deadline = Date.now() + 2000;
    while (server.sessions.waitingRooms > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    expect(await joinRoom(guest, room.roomCode, 'OG P.')).toEqual({ ok: false, error: 'Room not found.' });
  });

  it('rejects malformed room requests at the Zod boundary', async () => {
    const client = await openClient();

    const badCreate = await new Promise<Ack<CreateRoomResponse>>((resolve) =>
      client.emit('createRoom', {} as unknown as never, resolve),
    );
    const badJoin = await new Promise<Ack<MatchView>>((resolve) =>
      client.emit('joinRoom', { roomCode: 123 } as unknown as never, resolve),
    );

    expect(badCreate).toEqual({ ok: false, error: expect.stringContaining('Invalid createRoom request') });
    expect(badJoin).toEqual({ ok: false, error: expect.stringContaining('Invalid joinRoom request') });
  });
});
