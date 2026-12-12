# Instrukcja synchronizacji backlogu z Jirą PB

> **Źródło prawdy:** repozytorium (`docs/03-dokumentacja-procesowa/02-backlog/instrukcja-jira.md`) · **Kategoria AltexSoft:** Process Documentation — Tooling Guide · **Etap SDD:** dekompozycja zadań (`Tasks`) · **Wymogi uczelniane:** EU1, EU3, EU4

Plan pracy zespołu jest w repozytorium, w pliku [`backlog.toml`](backlog.toml). Do uczelnianej Jiry (`https://devtools.wi.pb.edu.pl/jira`, projekt `PT2026GCGS`) wysyła go skrypt `tools/jira/sync-jira.ts`. To bliźniak skryptu do Confluence.

Zasada jest prosta: **najpierw planujemy w repo, potem podgląd, potem wysyłka.** W Jirze zespół pracuje na co dzień: przesuwa karty na tablicy i loguje czas.

---

## Jednorazowo: token w `.env`

1. W Jirze: avatar → **Profil** → **Personal Access Tokens** → utwórz token z datą wygaśnięcia (np. koniec semestru).
2. W katalogu repo skopiuj `.env.example` do `.env` (albo uruchom `npm run setup`) i wpisz token za `JIRA_PERSONAL_TOKEN=`.
3. Polecenia `npm run jira:*` same wczytują `.env`. Tokenu nie wpisujesz w terminalu ani nie wklejasz do czatu. Plik `.env` nie trafia do gita.

---

## Polecenia

| Polecenie | Co robi | Zmienia Jirę? |
|---|---|---|
| `npm run backlog` | Sprawdza `backlog.toml` i odświeża [`BACKLOG.md`](BACKLOG.md). | Nie |
| `npm run jira:check` | Sprawdza `backlog.toml` i plik kluczy bez łączenia z Jirą (tak robi CI). | Nie |
| `npm run jira:pull` | Tabela wszystkich zgłoszeń z Jiry i ich odpowiedniki w backlogu. | Nie |
| `npm run jira:plan` | Podgląd: co `jira:push` utworzy i co zmieni. | Nie |
| `npm run jira:push` | Wysyła zmiany: sprinty, epiki, historyjki, zadania i podzadania. | **Tak** |
| `npm run jira:report -- --sprint S2` | Story Pointy i godziny w sprincie: razem i na osobę. Bez `--sprint` — wszystkie sprinty. | Nie |
| `npm run jira:worklog` | Podgląd Twoich wpisów czasu do zalogowania. Z `-- --apply` zapisuje je w Jirze. | Tak (z `--apply`) |

`-- --only <id>` (można powtarzać) ogranicza `jira:plan` i `jira:push` do wybranych pozycji i ich podzadań, np. `npm run jira:push -- --only s3-skrypt`.

**`jira:push` uruchamia Product Owner** we własnym terminalu, po przejrzeniu `jira:plan`. Agent AI przygotowuje zmiany w `backlog.toml` i pokazuje podgląd, ale sam niczego do Jiry nie wysyła.

---

## Codzienna praca

1. Zmień `backlog.toml`: dodaj zadanie, przenieś historyjkę do sprintu, wpisz osobę albo godziny.
2. `npm run backlog` — sprawdzenie i odświeżenie `BACKLOG.md`.
3. `npm run jira:plan` — przeczytaj, co się zmieni.
4. `npm run jira:push` — wysyłka. Nowe klucze Jiry skrypt zapisuje w [`jira-keys.json`](jira-keys.json).
5. Commit `backlog.toml`, `BACKLOG.md` i `jira-keys.json` w jednym PR.

---

## Co jest w `backlog.toml`

| Sekcja | Co opisuje |
|---|---|
| `[[member]]` | Osoba z zespołu: `id` (np. `gabriel`), imię i nazwisko, login w Jirze. |
| `[[sprint]]` | Sprint tak, jak jest w Jirze: nazwa, daty, cel. |
| `[[template]]` | Szablon powtarzalnego zadania, np. `spotkanie` albo `ceremonie-sprintu`. |
| `[[epic]]` i `[[epic.story]]` | Epiki i historyjki użytkownika z kryteriami `GIVEN / WHEN / THEN`. |
| `[[item]]` | Zadania i błędy spoza historyjek: faktyczna praca, spotkania, porządki. |

Pola pracy (historyjka albo `item`):

| Pole | Znaczenie | Przykład |
|---|---|---|
| `sprint` | Sprint w Jirze. Bez tego pola pozycja leży w backlogu. | `sprint = "S3"` |
| `status` | `Do zrobienia`, `W toku` albo `Gotowe`. Wpisuj tylko przy nadrabianiu historii: na co dzień karty przesuwacie w Jirze, a status z backlogu `jira:push` by nadpisał. Puste pole nie zmienia statusu w Jirze. | `status = "Gotowe"` |
| `sp` | Story Points: ½, 1, 2, 3, 5, 8 albo 13. | `sp = 3` |
| `who` | Osoba odpowiedzialna (`id` z `[[member]]`). | `who = "adrian"` |
| `h` / `estimate_h` | Szacunek czasu dla `item` / historyjki. | `h = 1.5` albo `h = "2h 20m"` |
| `date` | Dzień pracy (do logowania czasu). Domyślnie koniec sprintu. | `date = "2026-11-21"` |
| `desc` | Prosty opis w 2–3 zdaniach. Historyjki mają opis z pól „Jako… chcę… aby…” i kryteriów. | |

Opis historyjki w Jirze wygląda tak: „Jako gracz chcę…, aby…”, a pod spodem lista **Gotowe, gdy:** z kryteriami zapisanymi po polsku (*ZAKŁADAJĄC* … *GDY* … *WTEDY* …).

---

## Podzadania: dwa przypadki

**a) Podział zadania na mniejsze części** — dla przejrzystości. Każda część ma maks. 4 h i może mieć inną osobę:

```toml
[[item]]
id = "s1-ui"
title = "Nowe UI, samouczek i ekran ładowania"
sp = 3
[[item.task]]
title = "Nowe UI i ekran ładowania"
h = 3
who = "adrian"
[[item.task]]
title = "Samouczek"
h = 2
who = "adrian"
```

**b) Zadanie zespołowe** — każdy uczestnik dostaje własne podzadanie ze swoim przydziałem czasu (np. „Spotkanie zespołu #3 — Paweł”):

```toml
[[item]]
id = "spotkanie-3"
use = "spotkanie"            # szablon: typ, epika, etykiety, opis
title = "Spotkanie zespołu #3 (02.11)"
sprint = "S0"
team = "all"                 # albo lista: ["gabriel", "maciej"]
h_each = 3                   # albo h_total = 6 (dzielone po równo)
h_by = { pawel = 2, dawid = 2 }   # wyjątki dla wybranych osób
```

Podzadania mają w kluczu backlogu nazwę rodzica: `s1-ui-T1`, `s1-ui-T2` (część zadania) oraz `spotkanie-3/pawel` (przydział osoby). Nowe części dopisuj **na końcu** listy, bo numer `T1, T2…` wynika z kolejności.

---

## Sprinty

- Skrypt **zakłada** brakujące sprinty z `[[sprint]]`, poprawia daty sprintów, które jeszcze nie wystartowały, i przenosi zgłoszenia między sprintami a backlogiem.
- Skrypt **nie startuje i nie zamyka** sprintów. Robi to Product Owner na tablicy w Jirze.
- Przed startem sprintu wyślij `jira:push`: Jira zapamiętuje zobowiązanie sprintu (Story Pointy) w chwili startu. Na tym opiera się wykres Velocity.
- Przy zamykaniu sprintu Jira pyta, gdzie przenieść niezrobione zgłoszenia: do następnego sprintu albo do backlogu.
- Zgłoszeń w zamkniętych sprintach skrypt nie rusza.

Wykresy: **Burndown** pokazuje spalanie w jednym sprincie, **Velocity** — punkty zaplanowane i zrobione w kolejnych sprintach, **Epic Burndown** — jak maleje backlog epiki z każdym sprintem.

---

## Logowanie czasu

Wpis czasu w Jirze ma zawsze autora — właściciela tokenu. Dlatego każdy loguje **swój** czas:

```powershell
npm run jira:worklog                    # podgląd
npm run jira:worklog -- --apply         # zapis
npm run jira:worklog -- --sprint S0     # tylko jeden sprint
```

Skrypt bierze zgłoszenia przypisane do Ciebie, ze statusem `Gotowe` i szacunkiem czasu, i loguje ten szacunek z datą z backlogu. Pomija zgłoszenia, na których masz już jakikolwiek wpis. Zamiast skryptu możesz kliknąć **Zaloguj pracę** w Jirze.

---

## Klucze w gicie i w Jirze

W gicie zostaje klucz `REJ`, w Jirze projekt ma klucz `PT2026GCGS`. **Numer jest wspólny:** gałąź `feature/REJ-20-kroki-rundy` i commit `REJ-20: …` dotyczą zgłoszenia `PT2026GCGS-20`. `REJ-0` oznacza pracę bez zgłoszenia.

---

## Szacunek czasu (Original Estimate)

Na ekranach projektu `PT2026GCGS` nie ma dziś pola **Śledzenie czasu**, więc Jira nie przyjmuje szacunku przez API (stan z 2026-12-12). Skrypt wykrywa to sam, wypisuje jedno ostrzeżenie i wpisuje szacunek do opisu zgłoszenia (*Szacunek czasu:* 2h). `jira:report` bierze wtedy szacunki z backlogu. Logowanie czasu (`jira:worklog`, **Zaloguj pracę**) działa normalnie.

Gdy prowadzący doda pole *Śledzenie czasu* do ekranów projektu, kolejny `npm run jira:push` uzupełni szacunki we wszystkich zgłoszeniach.

---

## Czego skrypt nie robi

- Nie czyści pól: puste `who`, `sp` albo `status` w backlogu nie usuwają wartości z Jiry.
- Nie nadpisuje opisów napisanych ręcznie w Jirze. Zmienia tylko opisy puste albo te, które sam wcześniej wpisał.
- Nie zmienia typu zgłoszenia ani rodzica podzadania (pokazuje ostrzeżenie).
- Priorytet ustawia tylko przy zakładaniu zgłoszenia.
- Nie usuwa zgłoszeń. Zgłoszenia z Jiry, których nie ma w backlogu, wypisuje i zostawia.
- Nie startuje i nie zamyka sprintów.
