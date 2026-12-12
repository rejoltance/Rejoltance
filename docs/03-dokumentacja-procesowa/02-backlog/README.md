# 3.2 Rejestr produktu i eksport do Jiry PB

> **Źródło prawdy:** repozytorium (`docs/03-dokumentacja-procesowa/02-backlog/backlog.toml`) · **Kategoria dokumentacji:** Dokumentacja procesowa — rejestr produktu i sprintów · **Etap SDD:** dekompozycja zadań · **Wymogi uczelniane:** EU1, EU3, EU4

Ten katalog zawiera rejestr produktu (*product backlog*): zespół, sprinty, 7 epików (`E0–E6`) z historyjkami użytkownika i kryteriami akceptacji `GIVEN / WHEN / THEN`, zadania spoza historyjek oraz podzadania o szacunku ≤ 4 godzin. Skrypt `npm run jira:push` wysyła go do Jiry PB.

## Pliki w katalogu

| Plik | Co zawiera | Czy edytować ręcznie? |
|---|---|---|
| [`backlog.toml`](backlog.toml) | **Źródło prawdy rejestru produktu:** zespół, sprinty, szablony, epiki, historyjki, zadania, osoby, Story Pointy i godziny oraz powiązane reguły `R-nn`. | **Tak** (ręcznie albo skillem `rj-backlog-to-jira`) |
| [`BACKLOG.md`](BACKLOG.md) | Czytelne podsumowanie: zespół, sprinty, zadania i historyjki w każdym epiku. | **Nie** (generuje go `npm run backlog`) |
| [`jira-keys.json`](jira-keys.json) | Powiązanie pozycji z backlogu ze zgłoszeniami i sprintami w Jirze (`"E1-S02": "PT2026GCGS-20"`). | **Nie** (zapisuje go `npm run jira:push`) |
| [`instrukcja-jira.md`](instrukcja-jira.md) | Instrukcja: jak planować w repo i wysyłać zmiany do Jiry PB. | Instrukcja |

Po każdej zmianie w `backlog.toml` uruchom:

```bash
npm run backlog
npm run jira:plan
```
