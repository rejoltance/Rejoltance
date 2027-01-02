# apps/server — serwer gry

**Po co:** jedyny sędzia meczu (konstytucja, art. V). Node.js 24, Fastify i Socket.IO; pliki `.ts` uruchamia bezpośrednio Node.

- **REST:** `GET /health`, `/api/info` (`activeMatches`, `waitingRooms`), `/api/cards` (publiczne dane kart), `/api/decks` (talie startowe);
- **Socket.IO:** `startSandbox`, `createRoom`, `joinRoom`, `sendIntent` (odpowiedź przez potwierdzenie `{ ok, value | error }`) i `matchUpdated` (osobna projekcja + zanonimizowane zdarzenia per miejsce, *Fog of War*);
- `src/app.ts` — `buildServer(options)` (Composition Root) bez nasłuchu, wygodne w testach; `src/main.ts` — start na `PORT` (domyślnie 3000);
- `src/roomCode.ts` — 5-znakowe kody pokojów (alfabet bez `0/O/1/I`) i normalizacja;
- `src/intentGuard.ts` — czysta autoryzacja miejsca (`resolveSeat`) i walidacja intencji przed wywołaniem silnika (`assertIntentAuthorized`, R-82);
- `src/sessions.ts` — pokoje oczekujące i mecze w pamięci (`sandbox` i `pvp`), blokada drugiego aktywnego meczu PvP na jednym gnieździe, mapowanie `socket.id → seat`, zapis `{ seat, intent }` pod powtórki, sprzątanie pokoju `waiting` po rozłączeniu hosta.

Każde żądanie Socket.IO przechodzi przez schemat zod z `@rejoltance/contracts`, zanim trafi do sesji i silnika. Uruchomienie: `npm run dev` (z klientem) albo `npm start`. Testy: `apps/server/test` (`server.test.ts`, `sessions.test.ts`, `pvp.test.ts`, `authorization.test.ts`).
