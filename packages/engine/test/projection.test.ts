import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { draw, playerOf, toView, toViewerEvents } from '../src/index.ts';
import { catalog, deck, engine, start } from './helpers.ts';

describe('projection (fog of war)', () => {
  it('R80_opponent_hand_is_only_a_count', () => {
    const { state } = start();

    const view = toView(catalog, engine, state, 0);

    expect(view.you.hand).toHaveLength(4);
    expect(view.opponent.handCount).toBe(4);
    expect(view.opponent).not.toHaveProperty('hand');
    const json = JSON.stringify(view.opponent);
    for (const card of playerOf(state, 1).hand) expect(json).not.toContain(`"instanceId":${card.instanceId},`);
  });

  it('R80_opponent_draw_events_are_redacted', () => {
    const { events } = start();

    const drawn = toViewerEvents(events, 0).flatMap((e) => (e.type === 'cardDrawn' ? [e] : []));

    for (const e of drawn.filter((d) => d.seat === 1)) expect([e.instanceId, e.cardId]).toEqual([0, 0]);
    for (const e of drawn.filter((d) => d.seat === 0)) expect(e.cardId).not.toBe(0);
  });

  it('R84_mulligan_is_offered_as_legal_action_and_pending_interaction', () => {
    const view = toView(catalog, engine, start().state, 1);

    expect(view.legalActions.map((a) => a.kind)).toContain('mulligan');
    expect(view.pending?.kind).toBe('mulligan');
  });

  it('R81_instance_ids_do_not_leak_opponent_deck_order', () => {
    const deckA = deck('OG. M');
    const deckB = deck('OG C.');
    const reversedB = [...deckB].reverse();

    const m1 = engine.newMatch({ matchId: 'r81-a', seed: 42, deckSeatA: deckA, deckSeatB: deckB });
    const m2 = engine.newMatch({ matchId: 'r81-b', seed: 42, deckSeatA: deckA, deckSeatB: reversedB });

    const view1 = toView(catalog, engine, m1.state, 0);
    const view2 = toView(catalog, engine, m2.state, 0);

    expect(view1.you.hand.map((c) => c.instanceId)).toEqual([1, 2, 3, 4]);
    expect(view2.you.hand.map((c) => c.instanceId)).toEqual([1, 2, 3, 4]);
    expect(playerOf(m1.state, 1).hand.map((c) => c.instanceId)).toEqual([5, 6, 7, 8]);
    expect(playerOf(m2.state, 1).hand.map((c) => c.instanceId)).toEqual([5, 6, 7, 8]);
    expect(playerOf(m1.state, 1).deck.every((entry) => typeof entry === 'number')).toBe(true);
    expect(playerOf(m2.state, 1).deck.every((entry) => typeof entry === 'number')).toBe(true);
    expect(m1.state.nextInstanceId).toBe(9);
    expect(m2.state.nextInstanceId).toBe(9);
  });

  it('R81_mulligan_returned_cards_receive_fresh_instance_ids_on_redraw', () => {
    const initial = start(42).state;
    const returnedIds = playerOf(initial, 0)
      .hand.slice(0, 2)
      .map((c) => c.instanceId);
    const maxInitialId = initial.nextInstanceId - 1;

    const afterMulligan = engine.reduce(initial, 0, { type: 'mulligan', cardInstanceIds: returnedIds }).state;
    const seat0HandIds = playerOf(afterMulligan, 0).hand.map((c) => c.instanceId);

    for (const oldId of returnedIds) {
      expect(seat0HandIds).not.toContain(oldId);
    }
    expect(seat0HandIds.filter((id) => id > maxInitialId)).toEqual([maxInitialId + 1, maxInitialId + 2]);
    expect(playerOf(afterMulligan, 0).deck.every((entry) => typeof entry === 'number')).toBe(true);

    const events: Parameters<typeof draw>[2] = [];
    const afterNextDraw = draw(afterMulligan, 0, events);
    const drawn = events.find((e) => e.type === 'cardDrawn');
    expect(drawn?.type === 'cardDrawn' ? drawn.instanceId : -1).toBe(afterMulligan.nextInstanceId);
    expect(afterNextDraw.nextInstanceId).toBe(afterMulligan.nextInstanceId + 1);
  });
});

/**
 * The committed MatchView sample (packages/contracts/samples) is the wire format the web client's tests use.
 * Regenerate after an approved contract change: UPDATE_CONTRACT_SAMPLES=1 npm test
 */
describe('MatchView sample', () => {
  it('matches the committed sample', () => {
    const state = engine.newMatch({ matchId: 'sample', seed: 2026, deckSeatA: deck(), deckSeatB: deck() }).state;
    const json = `${JSON.stringify(toView(catalog, engine, state, 0), null, 2)}\n`;
    const path = fileURLToPath(import.meta.resolve('@rejoltance/contracts/samples/match-view.sample.json'));

    if (process.env.UPDATE_CONTRACT_SAMPLES === '1') writeFileSync(path, json);

    expect(json).toBe(readFileSync(path, 'utf8').replaceAll('\r\n', '\n'));
  });
});
