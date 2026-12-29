# 1.4 Analiza rozbieżności i znanych błędów prototypu (D‑01..D‑20)

> **Źródło prawdy:** repozytorium (`docs/01-dokumentacja-systemowa/04-rozbieznosci-prototypu.md`) · **Kategoria dokumentacji:** Dokumentacja produktowa — systemowa (notatka analityczna rozbieżności) · **Etap SDD:** Specyfikacja.

Wzorcem zasad gry jest prototyp JavaScript `prototype/game` ([ADR-0013](07-decyzje-adr/0013-kanon-regul-rejoltance-prototype.md)). Pozycje D-nn spisano dla wersji v11 ([ADR-0005](07-decyzje-adr/0005-kanon-regul-prototyp-js.md)) i trzeba je sprawdzić na nowym prototypie. Tabela poniżej zbiera wszystkie znalezione różnice między prototypem a pierwotnym opisem tekstowym (`docs/99-archiwum-zrodel/pomoce-dydaktyczne/RE_JOLTANCE.md`). Zbiera też oczywiste błędy w kodzie prototypu.

Każdy punkt rozstrzygamy jako zespół w zadaniu `E0-S04`. Potem aktualizujemy regułę `R‑nn` w `openspec/specs/` i dopisujemy lub poprawiamy test jednostkowy oraz implementację w silniku.

Typ zgłoszenia:

- **R** — różnica w zasadach gry (obie wersje mają sens),
- **B** — błąd w kodzie prototypu,
- **I** — kwestia wewnętrznej architektury.

Kolumna „Decyzja” pokazuje stan: `?` oznacza, że czekamy na decyzję zespołu.

| # | Typ | Temat | Prototyp JS (`engine.js`) | Stara specyfikacja | Propozycja | Reguła | Decyzja |
|---|---|---|---|---|---|---|---|
| D-01 | B | Jednoczesna śmierć bohaterów | **obecny prototyp** (`prototype/game`, `chk`): remis, gdy obaj bohaterowie mają HP ≤ 0. Dawny v11: wynik zależał od kolejności sprawdzania (w `chk` wygrywał gracz 1, w walce ten, kto uderzył pierwszy) | brak | **remis** (silnik już tak działa) | R-71 | **remis**, jak w obecnym prototypie (zespół, 2026-12-29) |
| D-02 | R | Mulligan | dowolna liczba; zamienniki z góry, odrzucone wracają, talia tasowana | odrzucone na dno, bez tasowania | zostawić JS (zaimplementowane) | R-03 | ? |
| D-03 | R | Breakthrough | po trafieniu jednostki bohater dostaje **pełny** atak (komentarz w kodzie mówi „nadwyżka”) | brak słowa kluczowego | do decyzji: pełny vs nadwyżka | R-45 | ? |
| D-04 | B | Powrót do ręki przy pełnej ręce | karta znika z gry | — | jak przy Unkillable: na stos odrzuconych | R-53 | ? |
| D-05 | B | Walidacja celów | brak: gość może wskazać jednostkę wroga do poświęcenia; zły indeks wyboru rzuca wyjątek po zapłaceniu kosztu | — | serwer zawsze waliduje przed zmianą stanu | R-25, R-82 | błąd |
| D-06 | B | Brak wybranego celu | `TargetEnemyUnit` bez wyboru → przeciwnik naprzeciw lub **losowy** wróg | — | `PendingInteraction` albo błąd | R-84 | błąd |
| D-07 | R | Naziemny atakujący vs latający obrońca | uderzenie idzie w **bohatera** (liczy się „ten sam status Flying”). Wyjątek w obecnym prototypie (`engage`): jeśli naziemna z tej pary ma `AntiAirborne` i nie jest wyciszona, jednostki trafiają siebie nawzajem | uderzenie trafia jednostkę („Flying nie chroni przed naziemnymi”) | jak w obecnym prototypie, razem z wyjątkiem `AntiAirborne` | R-33 | **bohater**, wyjątek `AntiAirborne` (zespół, 2026-12-29) |
| D-08 | R | Pancerz a Burning | Armored redukuje obrażenia od Burning | Armored **nie** redukuje Burning | do decyzji | R-15, R-40 | ? |
| D-09 | R | BurnSource a efekty | Burning nakładany przy każdych obrażeniach od jednostki (także efektami) | tylko przy bezpośrednich uderzeniach | do decyzji | R-43 | ? |
| D-10 | R | Kolejność efektów przed walką | zawsze gracz 0, potem 1 | gracz A (rozpoczynający), potem B | specyfikacja (A, potem B) — sprawiedliwsze | R-31 | ? |
| D-11 | I | Efekty pasywne | Tea Maid (46), Wyvern (60), Survivalist (14) zakodowane po id; `Passive` z danych ignorowany | — | opisać w DSL (ADR + E2-S07) | R-23, R-67 | do zrobienia |
| D-12 | B | Obniżki kosztu po powrocie | README twierdzi, że zostają; kod je kasuje | „przepadają” | zgodnie z kodem i specyfikacją: przepadają | R-24, R-53 | zgodne |
| D-13 | B | Wyciek informacji | numery `uid` nadawane przed tasowaniem → gość zna rękę i kolejność talii hosta | — | identyfikator nadawany przy wyjściu z talii (zrobione w Kernelu) | R-81 | naprawione |
| D-14 | B | XSS | `innerHTML` z danymi od hosta | — | React bez `dangerouslySetInnerHTML` | — | naprawione (architektura) |
| D-15 | R | Tokeny‑czary | czary‑tokeny trafiają na stos odrzuconych (mogą wrócić przez `DrawFromDiscard`), tokeny‑jednostki znikają | brak | do decyzji: czy tokeny‑czary też znikają | R-22 | ? |
| D-16 | B | Parametr słowa kluczowego = 0 | `kwp` traktuje 0 jak 1 | — | 0 oznacza 0 | R-40, R-44 | ? |
| D-17 | B | Pętla reakcji | `resolve` przerywa po 30 iteracjach po cichu | — | błąd z diagnostyką | R-54 | błąd |
| D-18 | R | Mulligan w starym C# | — | (C#: maks. 3 karty) | zostawić JS (dowolna liczba) | R-03 | ? |
| D-19 | B | Opis karty Regifter | README: „tylko ty dobierasz 2” | dane: poświęcona → ty 2, wróg 1 | dane są kanonem; poprawić opis | — | ? |
| D-20 | I | Bot widzi efekty z ręki przeciwnika | projekcja bota zawiera prawdziwą rękę przeciwnika | — | bot gra tylko na `MatchView` (fog of war) | R-80 | do zrobienia (E5) |
| D-21 | R | Dobranie przy pełnej ręce | `prototype/game` (`RULES.fullHandRework`, `draw`): dobranie jest **anulowane**, karta zostaje w talii | v11 i obecny silnik: karta **spala się** na stos odrzuconych | do decyzji przy przeglądzie reguł na nowym prototypie | R-13 | ? |
| D-22 | R | Ręka startowa | `prototype/game` (`FAIR_HAND`, `fairOpen`): 3 losowe karty + gwarantowana karta o koszcie ≤ 1, jeśli żadnej takiej nie ma, inaczej czwarta losowa | v11 i obecny silnik: 4 losowe karty | do decyzji przy przeglądzie reguł na nowym prototypie | R-02 | ? |
