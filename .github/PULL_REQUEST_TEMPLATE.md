## REJ-___: <tytuł>

**Jira:** <https://devtools.wi.pb.edu.pl/jira/browse/REJ-___>
**Zmiana OpenSpec:** `openspec/changes/rej-___-…` (lub „—” dla zadań < 3 SP)

### Co i dlaczego

<!-- 2–4 zdania. Co się zmienia dla gracza / zespołu. -->

### Reguły i kontrakty

- Reguły R‑nn: <!-- np. R-04, R-10 albo „brak” -->
- Kontrakt zmieniony? <!-- nie / tak → ADR-____ + packages/contracts + próbka JSON w tym PR -->

### Jak przetestowano

```text
<!-- wklej komendy i wynik, np.:
npm run verify  → lint/typecheck/test/build passed
npm run check   → openspec/md/agents/cards/backlog/jira/docs/unused passed -->
```

<!-- UI: zrzut ekranu lub GIF -->

### Checklista autora i recenzenta (Definition of Done)

- [ ] gałąź `typ/REJ-___-opis`, commity `REJ-___: …`, cel PR: `develop`
- [ ] `npm run verify` i `npm run check` (w tym `knip`) są zielone w CI
- [ ] testy dodane/zmienione (w tym negatywne przypadki brzegowe dla reguł i autoryzacji)
- [ ] granice warstw zachowane (`apps/web/src` poza `net/` bez sieci, `components/` bez `useMatchStore`/`features/`; `apps/server/src` poza `app.ts`/`main.ts` bez Fastify/Socket.IO)
- [ ] brak `any`, `@ts-ignore`, podwójnych rzutowań `as unknown as T` i nieuzasadnionych obejść lintera (`eslint-disable` zawsze z powodem)
- [ ] standard Reacta zachowany (brak reguł gry w UI, atomowe selektory Zustand, `<button type="button">` z `aria-label` dla przycisków ikonowych, brak `dangerouslySetInnerHTML`)
- [ ] mały, przeglądany PR (jeśli > 800 linii zmian bez lockfile i `prototype/` — uzasadnij poniżej dlaczego nie dało się go podzielić)
- [ ] `docs/01-dokumentacja-systemowa/03-indeks-regul-r-nn.md` zaktualizowany (jeśli zmieniła się gra)
- [ ] README modułu / dokumentacja aktualna, czas zalogowany w Jirze (Log Work)
- [ ] pracował agent AI? → opisz, który i w czym; kod przejrzał człowiek

### Ryzyka / do decyzji

<!-- co może pójść źle, czego nie sprawdzono -->
