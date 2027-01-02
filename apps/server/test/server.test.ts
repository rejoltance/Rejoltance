import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ack, ClientToServerEvents, MatchView, ServerToClientEvents } from '@rejoltance/contracts';
import { loadCatalog } from '@rejoltance/content';
import { createEngine, type MatchEngine } from '@rejoltance/engine';
import { buildServer, type GameServer } from '../src/app.ts';

let server: GameServer;
let client: Socket<ServerToClientEvents, ClientToServerEvents>;

beforeAll(async () => {
  server = buildServer();
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = server.app.server.address() as AddressInfo;
  client = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  await new Promise<void>((resolve) => client.on('connect', () => resolve()));
});

afterAll(async () => {
  client.close();
  await server.io.close();
  await server.app.close();
});

const startSandbox = (seed: number) =>
  new Promise<Ack<MatchView>>((resolve) => client.emit('startSandbox', { deckA: 'OG. M', deckB: 'OG C.', seed }, resolve));

const unwrap = <T>(result: Ack<T>): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('REST', () => {
  it.each(['/health', '/api/info', '/api/cards', '/api/decks'])('%s responds 200', async (url) => {
    const response = await server.app.inject({ method: 'GET', url });

    expect(response.statusCode).toBe(200);
  });

  it('/api/cards returns public camelCase card data', async () => {
    const cards = (await server.app.inject({ method: 'GET', url: '/api/cards' })).json();

    expect(cards[0]).toEqual(expect.objectContaining({ id: 1, name: expect.any(String), cost: expect.any(Number) }));
    expect(cards[0]).not.toHaveProperty('Effects');
  });
});

describe('matches over Socket.IO', () => {
  it('starts a sandbox and accepts a mulligan', async () => {
    const view = unwrap(await startSandbox(42));

    const after = unwrap(
      await new Promise<Ack<MatchView>>((resolve) => client.emit('sendIntent', { matchId: view.matchId, intent: { type: 'mulligan', cardInstanceIds: [] } }, resolve)),
    );

    expect(view.you.hand).toHaveLength(4);
    expect(view.opponent.handCount).toBe(4);
    expect(after.pending).toBeNull();
  });

  it('rejects intents outside legalActions during mulligan', async () => {
    const view = unwrap(await startSandbox(1));

    const result = await new Promise<Ack<MatchView>>((resolve) =>
      client.emit('sendIntent', { matchId: view.matchId, intent: { type: 'endStep' } }, resolve),
    );

    expect(result).toEqual({ ok: false, error: "Action 'endStep' is not allowed now." });
  });

  it('maps NotImplementedError from the engine to a readable error ack', async () => {
    const catalog = loadCatalog();
    const real = createEngine(catalog);
    const fakeEngine: MatchEngine = {
      newMatch: real.newMatch,
      reduce: real.reduce,
      legalActions: (state, seat) => [...real.legalActions(state, seat), { kind: 'endStep', cardInstanceId: null, lanes: null }],
    };
    const tempServer = buildServer({ catalog, engine: fakeEngine });
    await tempServer.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = tempServer.app.server.address() as AddressInfo;
    const tempClient: Socket<ServerToClientEvents, ClientToServerEvents> = connect(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
    });
    try {
      await new Promise<void>((resolve) => tempClient.on('connect', () => resolve()));
      const view = unwrap(
        await new Promise<Ack<MatchView>>((resolve) =>
          tempClient.emit('startSandbox', { deckA: 'OG. M', deckB: 'OG C.', seed: 1 }, resolve),
        ),
      );
      const result = await new Promise<Ack<MatchView>>((resolve) =>
        tempClient.emit('sendIntent', { matchId: view.matchId, intent: { type: 'endStep' } }, resolve),
      );
      expect(result).toEqual({ ok: false, error: expect.stringContaining('not implemented yet') });
    } finally {
      tempClient.close();
      await tempServer.io.close();
      await tempServer.app.close();
    }
  });

  it('rejects a malformed intent before it reaches the engine', async () => {
    const view = unwrap(await startSandbox(1));
    const bogus = { type: 'mulligan', cardInstanceIds: 'all' } as unknown as never;

    const result = await new Promise<Ack<MatchView>>((resolve) => client.emit('sendIntent', { matchId: view.matchId, intent: bogus }, resolve));

    expect(result).toEqual({ ok: false, error: expect.stringContaining('Invalid intent') });
  });

  it('rejects a malformed startSandbox request at the Zod boundary', async () => {
    const result = await new Promise<Ack<MatchView>>((resolve) =>
      client.emit('startSandbox', { deckA: '', deckB: 'OG C.', seed: -1 }, resolve),
    );

    expect(result).toEqual({ ok: false, error: expect.stringContaining('Invalid startSandbox request') });
  });
});
