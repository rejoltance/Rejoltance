---
trigger: model_decision
description: "Standardy kodu TypeScript (strict, noUncheckedIndexedAccess, Node 24), standard React 19 + Zustand, standard backendowy apps/server, fail loud, testy Rnn_ i weryfikacja."
---

# 40. Standardy kodu, determinizm i testy

> Pełna strategia jakości: [`docs/01-dokumentacja-systemowa/11-strategia-testow-qa.md`](../../docs/01-dokumentacja-systemowa/11-strategia-testow-qa.md).

## 1. TypeScript

- **Identyfikatory po angielsku**, `camelCase` dla zmiennych i pól, `PascalCase` dla typów. Komentarze o regułach gry odwołują się do numeru reguły (np. `// R-42: rozstrzyganie linii 0..3`).
- **`strict: true`**, **`noUncheckedIndexedAccess: true`** (w `packages/*` i `apps/*`; skrypty w `tools/` mają osobne `tools/tsconfig.json`), zero `any`. Node uruchamia pliki `.ts` bez kompilacji, więc dozwolona jest tylko składnia usuwalna (`erasableSyntaxOnly`: bez `enum` i `namespace`), a importy względne mają rozszerzenie `.ts`.
- **Reguły bezpieczeństwa i czystości (ESLint z `projectService`):** zakaz `no-floating-promises`, `no-misused-promises`, `@ts-ignore`/`@ts-nocheck`, zbędnych rzutowań (`@typescript-eslint/no-unnecessary-type-assertion`), preferowania rzutowań obiektów (`consistent-type-assertions`) oraz podwójnych rzutowań `as unknown as T` w kodzie produkcyjnym (poza plikami testowymi z fixturami JSON). Wyłączenie reguły lintera wymaga podania konkretnego powodu (`-- powód`), bez nieograniczonego `/* eslint-disable */`.
- **Progi anty-spaghetti (kod produkcyjny):** `max-lines` ≤ 300 linii (bez pustych i komentarzy), `complexity` ≤ 15, `max-depth` ≤ 4. Jeśli funkcja lub komponent rośnie ponad próg, rozbij ją na mniejsze części.
- **Niemutowalny stan:** silnik zwraca nowy stan zamiast zmieniać stary (`readonly`, kopie przez `{ ...obiekt }`).
- **Fail loud:** bez pustych `catch {}`, cichego pomijania błędów ani cichych wartości domyślnych. Nieznane słowo DSL odrzuca walidator, a niezaimplementowana reguła rzuca `NotImplementedError` z nazwą intencji (`R-68`).

## 2. Standard frontendowy React 19 + Zustand (`apps/web`)

1. **Podział na 4 warstwy (*default-deny* dla sieci):** `net/` to jedyne miejsce z `fetch`, `window.fetch`, `globalThis.fetch` i `socket.io-client`; `state/` (Zustand) to jedyny konsument `net/`; `features/` (ekrany) łączą `useMatchStore` z komponentami bez `net/`; `components/` są czyste (wyłącznie propsy i callbacki — bez `useMatchStore`, `features/`, `net/` i sieci).
2. **Zero reguł gry w kliencie:** nie obliczaj w React, czy karta jest grywalna ani jaki jest jej koszt końcowy — jedynym źródłem legalności i podświetleń są `view.legalActions` i `view.pending` z `@rejoltance/contracts`.
3. **Atomowe selektory Zustand i czysty `useEffect`:** zawsze `useMatchStore((s) => s.view)`, nigdy `useMatchStore()` bez selektora (blokuje ESLint). `react-hooks/exhaustive-deps` działa jako `error`. Nie używaj `useEffect` do liczenia stanu pochodnego (licz go w renderze lub `useMemo`). `useEffect` musi zwracać funkcję sprzątającą **dla subskrypcji, listenerów i timerów** (jednorazowe wywołania takie jak `void loadCards()` jej nie wymagają).
4. **Małe, płaskie komponenty:** jeden eksportowany komponent = jeden plik `PascalCase.tsx` (test obok: `PascalCase.test.tsx`). Dziel komponent, gdy przekracza ~150–200 linii lub ma > 3 poziomy warunkowego JSX. Nigdy nie definiuj komponentu wewnątrz innego komponentu (pilnuje `@eslint-react/no-nested-component-definitions`).
5. **Bezpieczeństwo i dostępność (`D-14`, `NFR-21`, `NFR-22`):** absolutny zakaz `dangerouslySetInnerHTML`, `innerHTML` i `outerHTML`. Każdy klikalny element to natywny `<button type="button">` (pilnuje `@eslint-react/dom-no-missing-button-type`), nie `<div onClick>`. Atrybut `aria-label` dodawaj **wyłącznie do przycisków ikonowych / bez jednoznacznego tekstu** (nie nadpisuj etykietą przycisków, które mają już widoczny tekst). W listach dynamicznych używaj stabilnego klucza (`card.instanceId`), nigdy indeksu tablicy (`@eslint-react/no-array-index-key`).
6. **Style CSS:** wspólne zmienne wizualne (paleta, odstępy, fonty z `prototype/game/style.css`) trzymaj raz w `:root` (`src/styles/tokens.css`). Dla komponentów i ekranów preferuj CSS Modules (`*.module.css`), żeby uniknąć kolizji nazw klas.
7. **Testy frontendu:** komponenty z `components/` testuj w `@testing-library/react` bezpośrednio na próbce `MatchView` bez store i sieci; logikę `state/` testuj przez fabrykę `createMatchStore(fakeTransport, fakeFetchCards)`. Szukaj elementów semantycznie (`getByRole`, `getByLabelText`, `getByText`), `data-testid` tylko gdy brakuje semantycznej roli.

## 3. Standard backendowy (`apps/server`)

- **Fabryki i klasy z DI:** komponuj zależności w `buildServer(options)` (Composition Root) — bez globalnych singletonów sesji, zegara ani losowości. Dzięki temu testy wstrzykują deterministyczne zależności i uruchamiają serwer na porcie `0`.
- **Walidacja na granicy:** każde przychodzące zdarzenie Socket.IO i żądanie HTTP waliduj schematem zod z `@rejoltance/contracts`, zanim trafi do logiki sesji lub silnika. Błędy walidacji i reguł mapuj na czytelne `Ack { ok: false, error }`, bez wyciekania stosu błędu.
- **Separacja transportu (*default-deny*):** cały kod w `apps/server/src/` poza `app.ts` i `main.ts` nie może importować `fastify` ani `socket.io`; cała logika HTTP/WebSocket mieszka w cienkich handlerach w `app.ts`.

## 4. Testy reguł (`R-nn`)

Testy piszemy w Vitest. Każda reguła z [`03-indeks-regul-r-nn.md`](../../docs/01-dokumentacja-systemowa/03-indeks-regul-r-nn.md) ma test, którego nazwa zaczyna się od numeru reguły:

```ts
it('R43_mutual_strike_kills_both_units_when_damage_meets_hp', () => {
  // GIVEN stan meczu i ustalone ziarno RNG
  // WHEN  engine.reduce(state, seat, intent)
  // THEN  asercje na nowym stanie i na zdarzeniach DomainEvent[]
});
```

- Testy silnika: `packages/engine/test`, testy katalogu kart: `packages/content/test`, serwera: `apps/server/test`, klienta: `apps/web/src/**/*.test.tsx`.
- Po dodaniu testu zaktualizuj status reguły (`📋 → ✅`) w indeksie R-nn.
- Testy silnika nie używają opóźnień, sieci ani plików.

## 5. Weryfikacja przed zakończeniem pracy

Przed zgłoszeniem gotowości uruchom i potwierdź zielony wynik:

- `npm run verify` — lint (z granicami modułów, regułami type-aware i Reacta), typecheck, wszystkie testy, build klienta;
- `npm run check` — OpenSpec, markdownlint, adaptery agentów, karty, backlog, Jira, Confluence oraz `knip` (martwe pliki i eksporty).
