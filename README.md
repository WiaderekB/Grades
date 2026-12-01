# Grades

Osobisty dziennik punktów w formie instalowalnej PWA. Tablica zimowa 2026/2027 obejmuje APRO1, MAT1, MAT2, POTEC, SPIN, WCYB i PAPIN. Kliknij kartę, uzupełnij wyniki i wybierz **Zapisz wyniki**. W szczegółach MAT1 i MAT2 można zmieniać ścieżkę zaliczenia, zachowując wyniki wspólnych prac.

## Uruchomienie

Z katalogu projektu:

```sh
ruby scripts/build.rb
python3 -m http.server 4187 --directory dist
```

Otwórz http://localhost:4187. Budowanie wymaga Ruby 2.6 lub nowszego z biblioteką standardową. Wersja produkcyjna ma wyłącznie statyczne zasoby. Testy po zbudowaniu katalogu: `node --test tests/*.test.mjs` (Node 20+).

## Coolify

Dodaj aplikację z repozytorium Git. Wybierz **Dockerfile**, katalog bazowy projektu i plik `/Dockerfile`. Kontener nasłuchuje na **8080**. Skieruj DNS dla `grades.wiaderek.xyz` na swój reverse proxy. Powiąż domenę HTTPS z portem wewnętrznym 8080 (w polu domeny Coolify: `https://grades.wiaderek.xyz:8080`). Przy własnym Nginx Proxy Manager skieruj ruch do aplikacji zgodnie z konfiguracją swojej sieci. Sprawdzenie zdrowia kontenera odczytuje stronę główną.

Na iPhonie/iPadzie użyj opcji dodania strony do ekranu początkowego. Na Macu można dodać stronę do Docka. Pierwsze otwarcie online zapisuje zasoby na potrzeby pracy offline. Nowa wersja aktywuje się po zamknięciu kart poprzedniej wersji.

## Wyniki i prywatność

Wyniki są przechowywane lokalnie dla danej domeny i przeglądarki. **Dane → Eksportuj wyniki** tworzy kopię JSON. **Importuj wyniki** scala ją z dziennikiem i pozwala rozwiązać konflikty. Można w ten sposób przenosić wyniki pomiędzy urządzeniami. Wyczyszczenie danych witryny usuwa lokalny dziennik.

USOS i LeON pełnią rolę źródeł do ręcznego przepisywania punktów. Kopię startową z udostępnionych raportów można zaimportować tak samo jak własny eksport. Prywatne raporty i kopie z katalogu `private/` są wyłączone z Git i obrazu Docker. W LeON wybieraj pozycję swojej grupy oraz kolumnę z oceną. W USOS wybieraj wyniki cząstkowe. Wiersze sum, brakujące i ukryte wyniki pomijaj. Wynik poprawkowy wpisz w miejsce poprzedniego, jeśli tak przewiduje regulamin.

W szczegółach przedmiotu wybierz **Punkty** albo **Procenty**. Możesz także wkleić wartość z jednostką, np. `70,85 %` z LeON lub `14,17 pkt` z USOS. Dla kolokwium za 20 pkt oba wpisy oznaczają ten sam wynik. Pola bez znanego maksimum oraz zbiorcze pule aktywności przyjmują punkty. Jeśli podasz tylko jeden ze składników puli, prognoza pokaże przedział do czasu uzupełnienia drugiego.

## Semestry i konfiguracje YAML

Tablice są zdefiniowane w `config/semesters.yml`. Lista `courses` wskazuje nazwy plików w `config/courses/` bez rozszerzenia. Można używać tej samej konfiguracji w kilku semestrach. Klucz zapisu zawiera identyfikator semestru i przedmiotu. Zachowuj identyfikatory elementów przy zmianie nazw. Po zmianie YAML przebuduj aplikację lub wykonaj ponowny deploy.

Przykład kompletnego pliku przedmiotu:

```yaml
code: FIZ
name: Fizyka
sources: [USOS]
groups:
  - id: tests
    name: Kolokwia
    series: {prefix: K, label: Kolokwium, count: 2, max: 20}
  - id: labs
    name: Laboratoria
    items: [[L1, Pomiary, 30], [L2, Sprawozdanie, 30]]
routes:
  - id: usual
    name: Zaliczenie semestralne
    groups: [tests, labs]
    gates: [{group: labs, min: 30}]
scale: [[50, 3], [60, 3.5], [70, 4], [80, 4.5], [90, 5]]
```

| Pole | Działanie |
| --- | --- |
| `items`, `series`, `seriesList` | Nazwane pozycje, seria lub kilka serii. Klucz pozycji musi być unikalny w przedmiocie. Trzecia wartość w wierszu jest maksimum. Pominięcie jej oznacza nieznaną pulę. |
| `factors` w serii | Wartości od 0 do 1. Punkty pozycji są iloczynem czynników i maksimum. |
| `pool` | Rosnąca pula. Wprowadź sumę punktów oraz maksimum już ocenionych aktywności. |
| `cap`, `bands` | Limit wspólny dla grupy lub przelicznik progowy, np. procent prac domowych na punkty MAT2. |
| `bonus` | Opcjonalne punkty. Prognoza tempa zachowuje przyznane bonusy. Scenariusz 100% uwzględnia jeszcze dostępne bonusy o znanym maksimum. |
| `counters`, `zeroWhen` | Liczniki z opcjonalnym limitem zaliczenia. Przekroczenie limitu może także zerować wybraną grupę, jak aktywność MAT1. Brak wpisu oznacza zero odnotowanych naruszeń. |
| `routes[].groups`, `weights` | Skład ścieżki i docelowa pula po przeliczeniu wyniku grupy. |
| `gates` | Warunek `min` (≥) albo `above` (>), dla grupy, grup lub całej sumy. Para `each` i `fraction` wymaga minimum z każdej pozycji grupy. |
| `fixedGrade`, `unavailableAfter` | Stała ocena po spełnieniu warunków oraz element zamykający ścieżkę po wpisaniu wyniku, także zera. |
| `scale`, `strictScale` | Rosnące pary [próg, ocena]. Progi domyślnie włączne. Trzeci element `strict` ustawia próg ostry dla jednego wiersza. |
| `uncertain` | Przedziały (dolna, górna], w których regulamin nie określa oceny. |
| `notes` | Objaśnienia prowadzącego, rozbieżności w źródłach i zasady poprawek. |

## Jak czytać prognozę

**Obecne tempo** uzupełnia przyszłe wyniki procentem uzyskanym dotąd w tej samej części. Liczy go jako sumę zdobytych punktów podzieloną przez sumę maksimów ocenionych pozycji. Przy braku historii pokazuje przedział od zera do kompletu w tej części. Dla par zadanie × wejściówka prognozuje brakujące czynniki oddzielnie. Puste pole pozostawia wynik otwarty, a wpisane 0 oznacza już ocenioną pracę.

**Od teraz 100%** zachowuje wpisane wyniki i maksymalizuje pozostałe znane pule. Uwzględnia warunki zaliczenia i obecność. Pozycje bonusowe bez opublikowanego maksimum uwzględnia jedynie w wysokości już przyznanej. Prognozy zakładają udział w przyszłych obowiązkowych aktywnościach.

W szczegółach przedmiotu znajdziesz przyjęte reguły. Dla PAPIN raport zawiera wyniki bez skali ocen. Dla POTEC raport obejmuje techniczne maksima USOS, a podział regulaminowych 60 pkt na prace wymaga uzupełnienia. Dla WCYB pozostałe etapy projektu są zbiorcze do czasu podania ich maksimów. MAT1 stosuje limit 4 pkt aktywności z rozpiski semestralnej. Wpisuj punkty w skalach opisanych przy polach.
