---
name: rj-backlog-to-jira
description: "Planuje pracę w jednym źródle prawdy (docs/03-dokumentacja-procesowa/02-backlog/backlog.toml): historyjki, zadania, podzadania, zadania zespołowe, osoby, Story Pointy, godziny i sprinty. Sprawdza spójność z regułami R-nn i przygotowuje podgląd zmian w Jirze (npm run jira:plan) do wysłania przez Product Ownera."
---

# Umiejętność: Planowanie backlogu i synchronizacja z Jirą (`rj-backlog-to-jira`)

## Kiedy używać tej procedury?

Gdy człowiek prosi o zaplanowanie albo zmianę pracy w Jirze: nowe historyjki lub zadania, podział zadania na podzadania, zadanie zespołowe z przydziałem godzin, przeniesienie do sprintu, Story Pointy, osoby, przygotowanie planningu sprintu albo raportu sprintu.

Pełna instrukcja dla ludzi: `docs/03-dokumentacja-procesowa/02-backlog/instrukcja-jira.md`.

---

## Kroki wykonawcze

1. **Zmieniaj tylko `backlog.toml`.** Nie edytuj `BACKLOG.md` ani `jira-keys.json` — generują je skrypty.
2. **Planuj według zasad z pliku:**
   - historyjka (`[[epic.story]]`): „Jako… chcę… aby…”, kryteria `GIVEN / WHEN / THEN`, `sp`, `wave`, powiązane reguły `rules`;
   - zadanie lub błąd spoza historyjek (`[[item]]`): krótki `desc` (2–3 proste zdania), `sp`, `who`, `h`;
   - **podział zadania** (`[[…task]]`): części po maks. 4 h, nowe części dopisuj na końcu listy;
   - **zadanie zespołowe**: `team` + `h_each` / `h_total` (+ `h_by`) — każdy dostaje podzadanie ze swoim czasem;
   - **powtarzalne zadania**: `use = "<szablon>"` z `[[template]]` (np. `spotkanie`, `ceremonie-sprintu`);
   - sprint: pole `sprint` (bez niego pozycja leży w backlogu); Story Points ze skali ½, 1, 2, 3, 5, 8, 13.
3. **Nie zgaduj osób ani godzin.** Kto co robił i ile to trwało — pytaj człowieka (Product Ownera). Puste `who` jest w porządku.
4. **Pilnuj spójności z indeksem reguł:** reguła w `rules = ["R-nn"]` historyjki musi mieć ten sam klucz `Ex-Syy` w kolumnie *Story* pliku `docs/01-dokumentacja-systemowa/03-indeks-regul-r-nn.md`.
5. **Sprawdź i pokaż podgląd:**

   ```bash
   npm run backlog
   npm run jira:check
   npm run lint:md
   ```

   Poproś człowieka o uruchomienie `npm run jira:plan` w jego terminalu (token jest w jego `.env`) i omów wynik.

6. **Nie wysyłaj do Jiry.** `npm run jira:push` uruchamia Product Owner. Agent nie czyta `.env`, nie używa tokenów i nie startuje ani nie zamyka sprintów.
7. **Po wysyłce:** `backlog.toml`, `BACKLOG.md` i `jira-keys.json` trafiają do jednego PR.
