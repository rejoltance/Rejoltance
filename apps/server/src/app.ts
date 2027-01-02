import Fastify, { type FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import {
  CreateRoomRequestSchema,
  JoinRoomRequestSchema,
  SendIntentRequestSchema,
  StartSandboxRequestSchema,
  type Ack,
  type CardInfo,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@rejoltance/contracts';
import { isUnit, loadCatalog, type CardCatalog } from '@rejoltance/content';
import { createEngine, IllegalIntentError, NotImplementedError, type MatchEngine } from '@rejoltance/engine';
import { MatchSessionManager, type SeatUpdate, type SessionManagerOptions } from './sessions.ts';

export interface GameServer {
  app: FastifyInstance;
  io: Server<ClientToServerEvents, ServerToClientEvents>;
  sessions: MatchSessionManager;
}

export interface BuildServerOptions extends SessionManagerOptions {
  catalog?: CardCatalog;
  engine?: MatchEngine;
  logger?: boolean;
}

interface SafeParseSchema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: { issues: readonly { message: string }[] } };
}

/** Builds the server without listening, so tests can use `app.inject` or listen on a random port. */
export function buildServer(options: BuildServerOptions = {}): GameServer {
  const catalog = options.catalog ?? loadCatalog();
  const engine = options.engine ?? createEngine(catalog);
  const sessions = new MatchSessionManager(catalog, engine, options);
  const app = Fastify({ logger: options.logger ?? false });

  const cards: CardInfo[] = catalog.all.map((c) => ({
    id: c.Id,
    name: c.Name,
    type: isUnit(c) ? 'Unit' : 'Spell',
    cost: c.Cost,
    attack: c.Attack ?? null,
    health: c.Health ?? null,
    description: c.Description,
    keywords: c.Keywords ?? [],
  }));

  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/api/info', async () => ({ name: 'Rejoltance', activeMatches: sessions.activeMatches, waitingRooms: sessions.waitingRooms }));
  app.get('/api/cards', async () => cards);
  app.get('/api/decks', async () => catalog.starterDecks);

  const io = new Server<ClientToServerEvents, ServerToClientEvents>(app.server, { serveClient: false });

  const logError = (error: unknown) => app.log.error(error);

  io.on('connection', (socket) => {
    socket.on('startSandbox', (request, ack) => {
      reply(ack, logError, () => {
        const data = parseRequest(StartSandboxRequestSchema, request, 'Invalid startSandbox request');
        return sessions.createSandbox(socket.id, data.deckA, data.deckB, data.seed);
      });
    });

    socket.on('createRoom', (request, ack) => {
      reply(ack, logError, () => {
        const data = parseRequest(CreateRoomRequestSchema, request, 'Invalid createRoom request');
        return sessions.createRoom(socket.id, data.deckName);
      });
    });

    socket.on('joinRoom', (request, ack) => {
      reply(ack, logError, () => {
        const data = parseRequest(JoinRoomRequestSchema, request, 'Invalid joinRoom request');
        const { callerView, updates } = sessions.joinRoom(socket.id, data.roomCode, data.deckName);
        emitUpdates(io, updates);
        return callerView;
      });
    });

    socket.on('sendIntent', (request, ack) => {
      reply(ack, logError, () => {
        // Contract check at the boundary: anything that is not a valid Intent never reaches the engine.
        const data = parseRequest(SendIntentRequestSchema, request, 'Invalid intent');
        const { callerView, updates } = sessions.apply(data.matchId, socket.id, data.intent);
        emitUpdates(io, updates);
        return callerView;
      });
    });

    socket.on('disconnect', () => {
      sessions.handleDisconnect(socket.id);
    });
  });

  return { app, io, sessions };
}

function parseRequest<T>(schema: SafeParseSchema<T>, input: unknown, errorPrefix: string): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new IllegalIntentError(`${errorPrefix}: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  return parsed.data;
}

/** Fog of war (R-80): emit each seat's own projection directly to that player's socket. */
function emitUpdates(io: Server<ClientToServerEvents, ServerToClientEvents>, updates: readonly SeatUpdate[]): void {
  for (const update of updates) {
    io.to(update.socketId).emit('matchUpdated', { view: update.view, events: update.events });
  }
}

/** Rule errors go back to the caller as a message; anything else is a server bug and is logged. */
function reply<T>(ack: (result: Ack<T>) => void, onError: (error: unknown) => void, action: () => T): void {
  if (typeof ack !== 'function') return;
  try {
    ack({ ok: true, value: action() });
  } catch (error) {
    if (error instanceof IllegalIntentError || error instanceof NotImplementedError) {
      ack({ ok: false, error: error.message });
      return;
    }
    onError(error);
    ack({ ok: false, error: 'Internal server error.' });
  }
}
