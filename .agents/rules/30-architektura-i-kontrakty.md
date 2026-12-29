---
trigger: model_decision
description: "Granice pakietów (web -> contracts; server -> engine -> content -> contracts), warstwy wewnętrzne w apps/web i apps/server, czystość silnika i ochrona 5 zamrożonych kontraktów."
---

# 30. Architektura i ochrona kontraktów

> Pełny opis architektury: [`docs/01-dokumentacja-systemowa/05-sad-architektura-systemu.md`](../../docs/01-dokumentacja-systemowa/05-sad-architektura-systemu.md) oraz [ADR-0015](../../docs/01-dokumentacja-systemowa/07-decyzje-adr/0015-backend-node-typescript.md).

## 1. Kierunek zależności (npm workspaces)

```text
apps/web (React) ──(Socket.IO + REST, typy z contracts)──► apps/server (Fastify + Socket.IO)
     │                                                          │
     └──────────────► packages/contracts ◄── packages/content ◄── packages/engine
```

- **`packages/contracts`:** typy 5 kontraktów, protokół Socket.IO i schemat zod dla `Intent`. Nie importuje innych pakietów.
- **`packages/content`:** `data/cards.json`, `data/decks.json`, słownik DSL i walidator. Nie importuje silnika, serwera ani modułów `node:*`.
- **`packages/engine`:** czysty silnik: `createEngine(catalog)`, `reduce`, `legalActions`, `toView`. **Zakaz:** `Date`, `Math.random`, timerów, `fetch`, `crypto` i modułów `node:*`. Losowość tylko przez `rng.ts`.
- **`apps/server`:** REST (`/health`, `/api/*`), Socket.IO (`startSandbox`, `sendIntent`, `matchUpdated`), sesje meczów. Waliduje `Intent` schematem zod przed silnikiem.
- **`apps/web`:** renderuje wyłącznie `MatchView` i wysyła `Intent`. Importuje tylko `@rejoltance/contracts`.

Granice sprawdza ESLint (`no-restricted-imports`, `no-restricted-globals`, `no-restricted-properties` w `eslint.config.js`) oraz test `tools/architecture.test.ts`.

## 2. Pięć zamrożonych kontraktów

1. `Intent` — intencja gracza (klient → serwer), schemat zod.
2. `LegalAction` — dozwolona akcja wyliczona przez silnik.
3. `PendingInteraction` — silnik czeka na wybór celu lub opcji.
4. `MatchView` — widok meczu dla jednego gracza (*Fog of War*, `R-80…R-82`).
5. `DomainEvent` — fakt wyemitowany przy rozstrzyganiu intencji (animacje, dziennik).

Zmiana tych typów wymaga: (1) nowego **ADR**, (2) zmiany w `packages/contracts` (serwer i klient dostają ją automatycznie, `tsc` pokaże miejsca do poprawy) oraz (3) odświeżenia próbki `UPDATE_CONTRACT_SAMPLES=1 npm test`.

## 3. Warstwy wewnętrzne w `apps/web` i `apps/server`

### Klient webowy (`apps/web/src/`) — *default-deny* dla sieci

```text
features/ (ekrany i przepływy: LobbyScreen, MatchScreen)
   ├──► state/      (store Zustand: matchStore.ts) ──► net/ (adapter Socket.IO + REST)
   └──► components/ (czyste komponenty UI: propsy i callbacki)
```

- **`net/`:** jedyne miejsce w całym `apps/web/src/`, które może importować `socket.io-client` oraz wywoływać `fetch`, `window.fetch` i `globalThis.fetch` (w tym `fetchCardsFromApi`). Eksportuje interfejs transportu (`MatchTransport`) i jego fabrykę (`createSocketTransport`), żeby testy mogły wstrzykiwać sztuczny transport bez sieci.
- **`state/`:** store Zustand tworzony fabryką (`createMatchStore(transport, fetchCards)`). Jedyna warstwa poza `net/`, która może importować z `net/` (nie wywołuje `fetch` bezpośrednio i nie importuje `components/` ani `features/`).
- **`features/`:** kontenery ekranów łączące `useMatchStore` z komponentami prezentacyjnymi i lokalnym stanem interakcji. Bez `fetch` i bez importów z `net/`.
- **`components/`:** czyste komponenty prezentacyjne. Dostają dane przez propsy i zgłaszają zdarzenia przez callbacki — **bez `useMatchStore`, bez `features/`, bez `net/`, bez `fetch` i `socket.io-client`**.

### Serwer (`apps/server/src/`) — *default-deny* dla transportu

- **Composition Root:** `buildServer(options)` w `app.ts` składa katalog, silnik, menedżer sesji, Fastify i Socket.IO — **bez globalnych singletonów**.
- **Fabryki i klasy z jawnym wstrzykiwaniem zależności (DI):** cały kod w `apps/server/src/` poza `app.ts` i `main.ts` (`sessions.ts`, `sessions/`, `services/` i kolejne moduły) otrzymuje zależności przez konstruktor/parametry (np. `catalog`, `engine`, zegar `now`) i **nie może importować `fastify` ani `socket.io`** (pilnuje ESLint).
- **Cienkie handlery transportu:** zdarzenia Fastify i Socket.IO wyłącznie parsują wejście schematem zod, wołają serwis/sesję i mapują wynik lub błąd domenowy na odpowiedź `Ack`.
