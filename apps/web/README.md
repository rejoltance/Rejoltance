# apps/web — klient gry (React + TypeScript + Vite)

**Po co:** renderuje `MatchView` i wysyła `Intent`. Nie zna reguł gry.

**Struktura (4 warstwy, jednokierunkowe importy):**

- `src/net/` — jedyny kontakt z serwerem (`MatchTransport`, Socket.IO, `fetch`);
- `src/state/` — store Zustand (`createMatchStore(transport, fetchCards)`; w testach sztuczny transport);
- `src/features/` — kontenery ekranów łączące `useMatchStore` z komponentami (bez bezpośredniego dostępu do `net/` i `fetch`);
- `src/components/` — czyste komponenty prezentacyjne: wyłącznie propsy i callbacki (bez `useMatchStore`, `net/` i `fetch`).

**Standardy i niezmienniki:**

- pełny standard Reacta (atomowe selektory Zustand, `<button>`, zakaz `dangerouslySetInnerHTML`, CSS Modules, testy): [`.agents/rules/40-kod-i-testy.md`](../../.agents/rules/40-kod-i-testy.md);
- typy kontraktów importujesz tylko z `@rejoltance/contracts`; ESLint blokuje import silnika, katalogu kart oraz łamanie granic wewnętrznych (ADR-0015);
- legalność ruchu bierzesz z `view.legalActions` i `view.pending`, nie liczysz jej w kliencie;
- zero `innerHTML` i `dangerouslySetInnerHTML`.

**Komendy (z katalogu głównego repo):** `npm run dev` (serwer gry + ten klient), `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`.

**Referencja wizualna:** `prototype/game` (wachlarz ręki, glosariusz, animacje).
