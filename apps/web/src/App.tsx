import { useEffect } from 'react';
import './App.css';
import { useMatchStore } from './state/matchStore';
import { Board } from './components/Board';

const DECKS = ['OG C.', 'OG P.', 'OG B.', 'OG. M'] as const;

export default function App() {
  const view = useMatchStore((s) => s.view);
  const cards = useMatchStore((s) => s.cards);
  const error = useMatchStore((s) => s.error);
  const busy = useMatchStore((s) => s.busy);
  const loadCards = useMatchStore((s) => s.loadCards);
  const startSandbox = useMatchStore((s) => s.startSandbox);
  const send = useMatchStore((s) => s.send);

  useEffect(() => {
    void loadCards();
  }, [loadCards]);

  return (
    <main className="app">
      <header>
        <h1>RE:JOLTANCE</h1>
        <p className="muted">Szkielet: sandbox meczu przez Socket.IO. Reguły gry powstają w backlogu (E1).</p>
      </header>

      {!view && (
        <button type="button" disabled={busy} onClick={() => void startSandbox(DECKS[0], DECKS[1])}>
          Start sandbox match
        </button>
      )}

      {error && <p role="alert" className="error">{error}</p>}

      {view && (
        <>
          <Board view={view} cards={cards} />
          <div className="actions">
            {view.pending?.kind === 'mulligan' && (
              <button type="button" disabled={busy} onClick={() => void send({ type: 'mulligan', cardInstanceIds: [] })}>
                Keep hand (mulligan 0)
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void send({ type: 'endStep' })}>
              End step (not implemented yet)
            </button>
          </div>
        </>
      )}
    </main>
  );
}
