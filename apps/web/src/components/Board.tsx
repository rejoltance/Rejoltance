import type { CardInfo, MatchView, UnitView } from '@rejoltance/contracts';

const LANE_INDICES = [0, 1, 2, 3] as const;

export interface BoardProps {
  view: MatchView;
  cards?: Record<number, CardInfo>;
}

/** Pure presentational view of a MatchView. Never reads the store or decides legality. */
export function Board({ view, cards = {} }: BoardProps) {
  const name = (id: number) => cards[id]?.name ?? `#${id}`;

  return (
    <section className="board" aria-label="board">
      <div className="hero">
        Opponent — HP {view.opponent.hp} · Blood {view.opponent.blood}/{view.opponent.maxBlood} · hand{' '}
        <span data-testid="opponent-hand-count">{view.opponent.handCount}</span> · deck {view.opponent.deckCount}
      </div>
      <Lanes units={view.opponent.lanes} name={name} />
      <Lanes units={view.you.lanes} name={name} />
      <div className="hero">
        You — HP {view.you.hp} · Blood {view.you.blood}/{view.you.maxBlood} · deck {view.you.deckCount} · phase{' '}
        <strong>{view.phase}</strong> · round {view.round}
      </div>
      <ul className="hand" aria-label="your hand">
        {view.you.hand.map((c) => (
          <li key={c.instanceId} className="card">
            <span className="cost">{c.cost}</span> {name(c.cardId)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Lanes({ units, name }: { units: (UnitView | null)[]; name: (id: number) => string }) {
  return (
    <div className="lanes">
      {LANE_INDICES.map((lane) => {
        const unit = units[lane] ?? null;
        return (
          <div key={`lane-${lane}`} className="slot">
            {unit ? `${name(unit.cardId)} ${unit.attack}/${unit.health}` : `lane ${lane}`}
          </div>
        );
      })}
    </div>
  );
}
