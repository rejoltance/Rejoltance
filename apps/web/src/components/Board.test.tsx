import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CardInfo, MatchView } from '@rejoltance/contracts';
import sample from '@rejoltance/contracts/samples/match-view.sample.json';
import { Board } from './Board';

describe('Board', () => {
  it('renders own hand and only the opponent hand count', () => {
    const view = { ...sample, phase: 'mulligan' } as MatchView;

    render(<Board view={view} />);

    expect(screen.getByLabelText('your hand').children).toHaveLength(view.you.hand.length);
    expect(screen.getByTestId('opponent-hand-count').textContent).toBe('4');
  });

  it('renders card names from the cards prop without accessing the store', () => {
    const view = { ...sample, phase: 'mulligan' } as MatchView;
    const firstCard = view.you.hand[0];
    expect(firstCard).toBeDefined();
    if (!firstCard) return;

    const cards: Record<number, CardInfo> = {
      [firstCard.cardId]: {
        id: firstCard.cardId,
        name: 'Iron Hound',
        type: 'Unit',
        cost: firstCard.cost,
        attack: 2,
        health: 3,
        description: 'Test card',
        keywords: [],
      },
    };

    render(<Board view={view} cards={cards} />);

    expect(screen.getByText('Iron Hound')).toBeTruthy();
  });
});
