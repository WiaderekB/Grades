# Grades

Dziennik punktów PW z tablicami semestrów, konfiguracją YAML i prognozą oceny dla każdej ścieżki zaliczenia. Przeglądarka, REST API i MCP korzystają z tych samych wyników w SQLite.

## Uruchomienie lokalne

Wymagane są Node.js 24 i Ruby z biblioteką Psych. Przy pierwszym uruchomieniu po sklonowaniu skopiuj `.env.example` do `.env` i uzupełnij dane. W lokalnym katalogu autora plik `.env` może być już skonfigurowany.

```sh
ruby scripts/build.rb
node --env-file=.env server/index.mjs
```

Otwórz http://localhost:8080. Dziennik wymaga uruchomienia backendu. Testy można uruchomić po zbudowaniu aplikacji poleceniem `node --test tests/*.test.mjs`.

| Zmienna | Znaczenie |
| --- | --- |
| `GRADES_USER`, `GRADES_PASSWORD` | Login i hasło do jednego prywatnego konta. Serwer wymaga obu wartości. |
| `GRADES_API_TOKEN` | Oddzielny sekret Bearer dla klienta REST lub MCP. Pusta wartość wyłącza dostęp przez token. |
| `GRADES_ORIGIN` | Adres widziany przez przeglądarkę. Lokalnie `http://localhost:8080`, produkcyjnie `https://grades.wiaderek.xyz`. |
| `GRADES_DATA_DIR` | Katalog bazy SQLite. Domyślnie `data/`, w obrazie Docker `/data`. |
| `GRADES_BIND`, `PORT` | Adres i port nasłuchu. Lokalnie `127.0.0.1:8080`, w kontenerze `0.0.0.0:8080`. |

Losowy sekret można wygenerować poleceniem `openssl rand -hex 32`. Użyj różnych wartości dla hasła i tokenu. Pliki `.env` i baza danych są wyłączone z Git i kontekstu budowania obrazu.

## Wdrożenie na Coolify

### Istniejąca instalacja i odzyskanie danych

Przed następnym wdrożeniem ustal, który wolumen zawiera ostatnie wyniki. Zachowaj stare kontenery i wolumeny do czasu weryfikacji. Jeśli któryś klient pokazuje wyniki, zapisz też JSON przez **Dane → Eksportuj wyniki**. Kopia SQLite obejmuje również przedmioty, YAML i semestry.

1. Na serwerze Docker używanym przez Coolify uruchom `docker ps -a`. Dla obecnego i poprzedniego kontenera Grades sprawdź źródło katalogu danych. Wstaw nazwę lub ID w miejsce `KONTENER`.

   ```sh
   docker inspect KONTENER --format '{{range .Mounts}}{{println .Type .Name .Source "->" .Destination}}{{end}}'
   ```

2. Jeśli kontener został usunięty, poniższe polecenie wyszukuje pliki Grades także w odłączonych lokalnych wolumenach. Uruchom je na hoście Docker z uprawnieniami odczytu do katalogów wolumenów. Dla wcześniejszego bind mount sprawdź ścieżkę `Source` z poprzedniego kroku.

   ```sh
   docker volume ls -q | while IFS= read -r vol; do
     dir=$(docker volume inspect --format '{{.Mountpoint}}' "$vol") || continue
     if [ -f "$dir/grades.sqlite" ]; then
       printf '%s  %s/grades.sqlite\n' "$vol" "$dir"
     fi
   done
   ```

3. Porównaj liczbę zapisanych pól według semestru i przedmiotu w znalezionych bazach. Użyj programu `sqlite3` na hoście. Poniższe polecenia odczytują bazę razem z zatwierdzonymi zmianami w WAL. Do kopii wybierz nową nazwę pliku.

   ```sh
   sqlite3 -readonly "/ścieżka/grades.sqlite" 'SELECT semester, course, COUNT(*) FROM scores GROUP BY semester, course;'
   sqlite3 -readonly "/ścieżka/grades.sqlite" ".backup '/bezpieczny/katalog/grades-odzyskane.sqlite'"
   ```

   Jeśli starsza baza ma jedynie tabelę `workspace`, wykonaj jej kopię. Grades obsługuje migrację tego formatu. Jeżeli różne bazy mają rozłączne wpisy, zachowaj kopie obu przed scaleniem. Sam rozmiar pliku ani data modyfikacji nie wskazują kompletności wyników.

4. **Przy dotychczasowym wdrożeniu Dockerfile** zachowaj ten sam zasób Coolify. W **Persistent Storage** zamontuj zweryfikowany wolumen lub jego katalog jako bind mount pod `/data`. Sprawdź rzeczywiste źródło montowania przez `docker inspect`. Użytkownik kontenera `node` potrzebuje zapisu w tym katalogu. Nowy obraz podczas zwykłego startu wymaga istniejącej bazy Grades. Przy braku bazy zatrzyma start przed udostępnieniem dziennika.

### Wdrożenie przez Docker Compose

Plik `compose.yaml` montuje wskazany zewnętrzny wolumen pod `/data`. Wybierz **Docker Compose** i plik `/compose.yaml`. Ustaw `GRADES_VOLUME_NAME` na dokładną nazwę zweryfikowanego wolumenu z danymi, także jeśli jest to długi identyfikator nadany wcześniej przez Docker. Wskaż ten sam serwer Docker, domenę HTTPS i port wewnętrzny 8080. Ustaw login, hasło, opcjonalny token oraz `GRADES_ORIGIN=https://grades.wiaderek.xyz`. Endpoint zdrowia to `GET /health`.

**Tylko dla pierwszej, celowo pustej instalacji** utwórz wolumen i jednorazowo zainicjuj bazę. Poniższe polecenia uruchom na docelowym hoście z repozytorium i uzupełnionym środowiskiem Compose. Zachowaj tę samą wartość `GRADES_VOLUME_NAME` w Coolify. Inicjalizacja odmówi zastąpienia istniejącego pliku.

```sh
export GRADES_VOLUME_NAME=grades-journal
docker volume create "$GRADES_VOLUME_NAME"
docker compose run --rm --build grades node server/index.mjs --init-db
```

## Baza danych

Plik bazy to `data/grades.sqlite` lokalnie i `/data/grades.sqlite` w kontenerze. Pełny schemat znajduje się w [server/schema.sql](server/schema.sql). Tabela `semesters` przechowuje tablice, `courses` zachowuje oryginalny YAML, a `semester_courses` przypisuje przedmioty do semestrów. Każdy zapisany wynik zajmuje oddzielny wiersz w `scores` pod kluczem semestr–przedmiot–pole. Zero jest wartością punktową, a wyczyszczenie pola usuwa wiersz. Zmiana wyników i zwiększenie wersji odbywają się w jednej transakcji.

Jednorazowa inicjalizacja tworzy tablice i przedmioty z YAML. Aby przenieść całą lokalną bazę razem z własnymi zmianami YAML, skopiuj jej spójną kopię zapasową do pustego wolumenu przed uruchomieniem kontenera. Do przeniesienia samych wyników służy import JSON w zakładce **Dane**.

## Korzystanie z dziennika

Na wejściu aplikacja otwiera tablicę bieżącą według daty w Warszawie. Odnośnik z identyfikatorem semestru, np. `/#2026L`, otwiera wskazaną tablicę. Jeżeli w danym dniu nie ma semestru, aplikacja wybiera ostatni zakończony lub najbliższy przyszły. Początkowy zestaw obejmuje zimę i lato 2026/27. Lato zaczyna się 22 lutego i czeka na dodanie przedmiotów. [Harmonogram PW](https://pw.edu.pl/studia/harmonogram-roku-akademickiego)

W widoku przedmiotu wpisz punkty lub wartość z symbolem procentu. Przykładowo **14,17** i **70,85%** oznaczają ten sam wynik kolokwium za 20 pkt. Przy zadaniu punktowym możesz wkleić **12/15** lub wpisać maksimum w prawym polu. Samo maksimum pozwala zaplanować zadanie przed oceną. Wyczyszczenie prawego pola przywraca ustawienie YAML. Własne maksimum dotyczy tej pozycji w wybranym semestrze. Jeśli YAML określa wagę zadania, aplikacja przelicza ułamek na tę wagę dla każdej ścieżki. Zero oznacza ocenioną pracę, a puste pole oczekuje na wynik. Prognoza przelicza się podczas pisania. Przycisk **Zapisz wyniki** utrwala zmiany.

Wszystkie oceny korzystają z tej samej tabeli w `config/grading.yml`. Wyniki końcowe są przeliczane na **0–100 pkt**, włącznie z bonusem. Domyślne progi dla ocen od 3,0 do 5,0 to 51, 60, 70, 80 i 90 pkt. Warunki dotyczące obecności, minimów poszczególnych prac i zwolnienia z egzaminu obowiązują osobno. Karta i szczegóły pokazują ścieżki jednocześnie. Przy zwolnieniu MAT1 punkty z 40 przeliczane są na 100, a spełnienie warunków daje stałą ocenę 4,0.

**Obecne tempo** pokazuje jedną orientacyjną ocenę. Każda część korzysta z własnej historii. Dla części bez wyników aplikacja stosuje odsetek punktów zdobytych z ocenionych prac tej ścieżki, z uwzględnieniem wag. Pierwsza prognoza wymaga wyniku ze znanym maksimum. Samo maksimum i nieprzyznane bonusy nie tworzą historii. **Od teraz 100%** zachowuje dotychczasowe wyniki i zakłada komplet pozostałych punktów o znanej puli. Na PAPIN znana jest łączna skala, lecz brakuje maksimów zadań, więc 100 pozostaje górnym oszacowaniem do czasu uzupełnienia konfiguracji.

PWA sprawdza aktualizacje przy otwarciu, po powrocie do aplikacji, po odzyskaniu połączenia i co godzinę podczas pracy. Możesz też wybrać **Dane → Sprawdź aktualizacje**. Po pobraniu wersji przycisk **Zaktualizuj** przeładowuje bieżącą kartę. W pozostałych kartach możesz dokończyć edycję i zastosować aktualizację osobno. Przy pierwszym przejściu z wersji bez tego mechanizmu zamknij wszystkie karty Grades oraz okno zainstalowanej PWA i otwórz aplikację ponownie.

Sesja trwa 12 godzin. Otwarta, zalogowana karta może pracować offline w czasie ważności sesji. Zapisane offline zmiany są przechowywane na urządzeniu do czasu przesłania. Przy konflikcie wybierz **Dane → Połącz zmiany offline**. Możesz także wyeksportować oczekujące wyniki i wczytać wersję serwera. Zarządzanie konfiguracją, logowanie i wylogowanie wymagają połączenia. Restart serwera zamyka jego sesje.

## Konfiguracja przedmiotów i semestrów

**Zarządzaj → Przedmioty** pozwala dodać przedmiot z szablonu, wczytać plik YAML, edytować tekst, przypisać przedmiot do tablic i go usunąć. Jeden przedmiot może mieć wspólny regulamin w kilku semestrach i osobne wyniki w każdym z nich. Usunięcie przedmiotu wymaga potwierdzenia i obejmuje jego wyniki. Zmiana YAML, która unieważnia zapisane wyniki, jest odrzucana. **Zarządzaj → Semestry** pozwala dodawać i edytować nazwy, daty i lata akademickie.

Katalog `config/courses/` oraz `config/semesters.yml` zasilają nową bazę przy pierwszym uruchomieniu. Późniejsze edycje z interfejsu są przechowywane w bazie. Globalna tabela ocen jest odczytywana z konfiguracji podczas startu serwera.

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
  - id: semester
    name: Zaliczenie semestralne
    groups: [tests, labs]
    gates: [{group: labs, min: 30}]
```

| Pole | Działanie |
| --- | --- |
| `items`, `series`, `seriesList` | Pojedyncze prace lub serie. Pozycja ma ID, nazwę i opcjonalne maksimum. Zachowuj ID przy zmianie nazwy. |
| `factors` | Wynik ćwiczenia jako iloczyn czynników 0–1 i maksimum. |
| `pool`, `cap`, `bands` | Narastająca pula zdobytych i ocenionych punktów, limit grupy albo przeliczenie procentów na punkty według progów. |
| `bonus` | Dodatkowe punkty zaliczane po sprawdzeniu warunków danej ścieżki. |
| `counters`, `zeroWhen` | Obecność, naruszenia i ewentualne wyzerowanie grupy. |
| `routes[].weights`, `pointsMax` | Docelowa pula grupy oraz surowe maksimum ścieżki przeliczane na 100. Domyślnie aplikacja sumuje znane maksima grup podstawowych. |
| `gates` | Minimum dla grupy, grup lub całej surowej sumy. `above` jest progiem ostrym. `each` z `fraction` sprawdza każdą pracę. |
| `fixedGrade`, `unavailableAfter` | Stała ocena po spełnieniu warunków i element zamykający ścieżkę po wpisaniu wyniku. |

## REST API i MCP

Klient AI przekazuje `Authorization: Bearer <GRADES_API_TOKEN>`. Ten token uprawnia do odczytu i zapisu prywatnego dziennika. Każda modyfikacja wymaga najnowszego `revision` odczytanego z serwera. Status 409 przy równoczesnej modyfikacji oznacza, że trzeba odczytać aktualny stan, sprawdzić zmiany i ponowić żądanie.

| Metoda i ścieżka | Zastosowanie |
| --- | --- |
| `GET /api/semesters` | Tablice, daty, ID przedmiotów i numer wersji. |
| `GET /api/semesters/:board/courses/:course` | Wyniki, klucze pól, regulamin i prognozy wszystkich ścieżek. |
| `PATCH /api/semesters/:board/courses/:course/scores` | Zmiana wybranych wyników. Treść JSON np. `{"revision":7,"scores":{"K1":14.17,"K2":null}}`. Null czyści pole. |
| `GET /api/state` | Pełny stan z YAML oraz dziennikiem. |
| `PUT /api/semesters/:id` | Utworzenie lub edycja tablicy z polami name, year, start, end, revision. |
| `PUT /api/courses/:id` | Utworzenie lub edycja przedmiotu z polami yaml, semesters, revision. |
| `DELETE /api/courses/:id` | Usunięcie z polami revision i confirm równym ID. |
| `PUT /api/journal` | Zastąpienie dziennika zweryfikowaną kopią z polami journal i revision. |

MCP jest dostępne przez Streamable HTTP pod **/mcp**. Klient obsługujący nagłówek Bearer może wywołać `list_boards`, `get_course` oraz `update_scores`. Najpierw pobierz przedmiot, a następnie użyj zwróconych kluczy pól oraz revision do zapisu. Dla zadań punktowych pole `maximumKey` wskazuje klucz maksimum w mapie `scores`. Na przykład `{"K1":12,"max:K1":15}` zapisuje wynik i maksimum w tej samej transakcji. Wartość `null` pod kluczem maksimum przywraca skalę YAML.

Przykład konfiguracji klienta Codex, po udostępnieniu aplikacji pod docelową domeną:

```toml
[mcp_servers.grades]
url = "https://grades.wiaderek.xyz/mcp"
bearer_token_env_var = "GRADES_API_TOKEN"
```

Ustaw zmienną o tej nazwie także w środowisku klienta. Serwer obsługuje odpowiedzi JSON i bezstanowe wywołania HTTP.
