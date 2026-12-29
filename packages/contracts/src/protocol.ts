import { z } from 'zod';
import type { DomainEvent } from './events.ts';
import { IntentSchema } from './intents.ts';
import type { MatchView } from './view.ts';

// Real-time protocol (Socket.IO). Typed on both ends: the server and the client import these interfaces,
// so a renamed event or a changed payload is a compile error in the same PR.

/** Every request is answered through an acknowledgement callback. */
export type Ack<T> = { ok: true; value: T } | { ok: false; error: string };

export const StartSandboxRequestSchema = z
  .object({
    deckA: z.string().min(1),
    deckB: z.string().min(1),
    seed: z.number().int().nonnegative().optional(),
  })
  .strict();

export const CreateRoomRequestSchema = z
  .object({
    deckName: z.string().min(1),
  })
  .strict();

export const JoinRoomRequestSchema = z
  .object({
    roomCode: z.string().trim().min(1),
    deckName: z.string().min(1),
  })
  .strict();

export const SendIntentRequestSchema = z
  .object({
    matchId: z.string().min(1),
    intent: IntentSchema,
  })
  .strict();

export type StartSandboxRequest = z.infer<typeof StartSandboxRequestSchema>;
export type CreateRoomRequest = z.infer<typeof CreateRoomRequestSchema>;
export type JoinRoomRequest = z.infer<typeof JoinRoomRequestSchema>;
export type SendIntentRequest = z.infer<typeof SendIntentRequestSchema>;

export interface CreateRoomResponse {
  roomCode: string;
  matchId: string;
}

export interface ClientToServerEvents {
  startSandbox(request: StartSandboxRequest, ack: (result: Ack<MatchView>) => void): void;
  createRoom(request: CreateRoomRequest, ack: (result: Ack<CreateRoomResponse>) => void): void;
  joinRoom(request: JoinRoomRequest, ack: (result: Ack<MatchView>) => void): void;
  sendIntent(request: SendIntentRequest, ack: (result: Ack<MatchView>) => void): void;
}

export interface ServerToClientEvents {
  matchUpdated(update: { view: MatchView; events: DomainEvent[] }): void;
}

/** Public card data served by GET /api/cards (camelCase, without the effect DSL). */
export interface CardInfo {
  id: number;
  name: string;
  type: 'Unit' | 'Spell';
  cost: number;
  attack: number | null;
  health: number | null;
  description: string;
  keywords: string[];
}

/** Starter deck served by GET /api/decks. */
export interface DeckInfo {
  name: string;
  cards: number[];
}
