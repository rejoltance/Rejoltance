import type { Intent, LegalAction } from '@rejoltance/contracts';
import { IllegalIntentError, type MatchEngine, type MatchState } from '@rejoltance/engine';

export type Seat = 0 | 1;

const DEFERRED_ENGINE_INTENTS = new Set<Intent['type']>(['playCard', 'endStep', 'answerPending']);

/** Resolves the seat controlled by `socketId`, rejecting sockets that do not belong to this match (R-82). */
export function resolveSeat(mode: 'sandbox' | 'pvp', seats: readonly [string, string], socketId: string): Seat {
  if (mode === 'sandbox') {
    if (seats[0] !== socketId) throw new IllegalIntentError('You are not a player in this match.');
    return 0;
  }
  if (seats[0] === socketId) return 0;
  if (seats[1] === socketId) return 1;
  throw new IllegalIntentError('You are not a player in this match.');
}

function matchesLegalAction(action: LegalAction, intent: Intent): boolean {
  if (action.kind !== intent.type) return false;
  if (intent.type !== 'playCard') return true;
  if (action.cardInstanceId !== null && action.cardInstanceId !== intent.cardInstanceId) return false;
  if (action.lanes !== null && (intent.lane === null || !action.lanes.includes(intent.lane))) return false;
  return true;
}

/**
 * Validates that `seat` may submit `intent` in `state` before the engine executes it (R-82).
 * Unimplemented engine intents are deferred to `engine.reduce` when not off-turn and not already
 * enumerated in `legalActions`, preserving fail-loud `NotImplementedError` (R-68).
 */
export function assertIntentAuthorized(engine: MatchEngine, state: MatchState, seat: Seat, intent: Intent): void {
  if (state.result !== null) throw new IllegalIntentError('The match is already finished.');

  const legal = engine.legalActions(state, seat);
  if (legal.some((action) => matchesLegalAction(action, intent))) return;

  if (state.activeSeat !== null && state.activeSeat !== seat && intent.type !== 'surrender') {
    throw new IllegalIntentError('It is not your turn.');
  }

  if (DEFERRED_ENGINE_INTENTS.has(intent.type) && !legal.some((action) => action.kind === intent.type)) return;

  throw new IllegalIntentError(`Action '${intent.type}' is not allowed now.`);
}
