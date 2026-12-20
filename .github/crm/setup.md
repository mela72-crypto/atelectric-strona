# A.T.-ELECTRIC CRM — uruchomienie

Pierwsza wersja jest celowo przygotowana oddzielnie od produkcji (branch + Vercel Preview). Na /admin/index.html dostępny jest podgląd demonstracyjny na fikcyjnych danych, bez zapisu. Nie używać demo do wpisywania danych klientów.

## Baza i konta

1. Utwórz nowy projekt Supabase w odpowiednim regionie EOG. Sprawdź aktualny plan, warunki przetwarzania danych, okresy przechowywania i kopie zapasowe. Nie używaj projektu testowego do danych produkcyjnych.
2. Uruchom `schema.sql` przez SQL Editor lub migrację. Sprawdź RLS na wszystkich pięciu tabelach.
3. W Authentication wyłącz samodzielną rejestrację nowych użytkowników, a pierwszego użytkownika zaproś / utwórz przez bezpieczny panel Supabase. Nie umieszczaj hasła w repozytorium lub czacie.
4. W SQL Editor nadaj członkostwo po zweryfikowaniu UUID istniejącego użytkownika:
   ```sql
   insert into public.crm_admins(user_id) values ('UUID_użytkownika') on conflict do nothing;
   ```
   Usunięcie członkostwa administratora blokuje jego kolejne żądania do CRM. Samo konto Supabase nie daje dostępu bez członkostwa.
5. Ustaw krótki czas ważności access token w Authentication (np. 1 godzina). Wersja v1 wymaga ponownego logowania po wygaśnięciu sesji.

## Vercel

Dodaj zmienne środowiskowe wyłącznie w panelu Vercel (nie w repo):
- `CRM_ENABLED=true`
- `SUPABASE_URL=https://<project-ref>.supabase.co` — adres projektu
- `SUPABASE_PUBLISHABLE_KEY` — klucz publishable (lub `SUPABASE_ANON_KEY` dla starszego projektu)
- `CRM_CAPTURE_ENABLED=false` — pozostawić wyłączone w trakcie testów
- `SUPABASE_SERVICE_ROLE_KEY` — legacy service_role JWT, tylko po zatwierdzeniu integracji formularza; nie używać w kliencie ani w Preview z produkcyjną bazą

Skonfiguruj oddzielną testową bazę dla Preview, żeby nie uzyskać dostępu do produkcyjnych danych poza produkcyjną domeną. Nie włączaj przechwytywania zgłoszeń w Preview.

## Testy przed produkcją

- Niezalogowany użytkownik widzi ekran logowania. GET /api/crm?action=data zwraca 401, bez danych.
- Zalogowany użytkownik bez członkostwa nie otrzymuje dostępu; RLS odrzuca jego bezpośrednie próby odczytu i zapisu.
- Konto z członkostwem może dodać fikcyjne zapytanie, klienta, zlecenie, termin, wpłatę i zmienić status.
- Konwersja zapytania tworzy dokładnie jednego klienta i zlecenie; ponowienie nie duplikuje rekordów.
- Wylogowanie usuwa cookie sesji; kolejne żądanie danych zwraca 401.
- Obce pochodzenie, błędna kwota / identyfikator, niedozwolone statusy zostają odrzucone.
- Główna strona i formularze nadal działają; włączenie CRM nie jest warunkiem wysłania e-maila.
- Weryfikuj RLS kontem bez członkostwa i niezalogowaną rolą w oddzielnym środowisku testowym.

## Integracja formularzy

Po pozytywnych testach, sprawdzeniu warunków przetwarzania danych przez Supabase i aktualizacji polityki prywatności, ustaw w produkcji `CRM_CAPTURE_ENABLED=true` i klucz serwisowy. Przechwytywane są wyłącznie zaakceptowane zgłoszenia wysyłane bezpośrednio przez formularz e-mail; WhatsApp, SMS i własna poczta wymagają ręcznego dodania. W razie problemu z bazą powiadomienie e-mail nadal jest wysyłane, a zgłoszenie należy przepisać ręcznie. Vercel rejestruje jedynie ogólny kod błędu przechwytywania, nie treść danych klienta.

Przed włączeniem produkcyjnym ustal uprawnienia zespołu, procedurę usuwania danych, kopie zapasowe i retencję. V1 nie ma automatycznego usuwania, odzyskiwania hasła w panelu, synchronizacji z pocztą, wystawiania dokumentów, faktur ani sum księgowych. Widoki pobierają maksymalnie 500 najnowszych wpisów z każdej tabeli; dla większego zbioru należy wdrożyć stronicowanie i agregaty w bazie. Panel pokazuje operacyjne rozliczenia zleceń, nie księgowość.

## Adres

Wersja v1 działa pod `/admin/index.html`. Subdomena `admin.atelectric.pl` wymaga osobnego ustawienia domeny i routingu; nie jest konieczna do testowania.

## Zespół i godziny — V2

Po pierwszej migracji uruchom `team.sql` (tylko raz). W panelu administratora wybierz „Ekipa i godziny”. Najpierw dodaj klienta i zlecenie w CRM, następnie pracownika i przydział w kalendarzu. Dla każdej osoby utwórz indywidualne konto Authentication w Supabase (bez publicznej rejestracji), potwierdź zgodny adres e-mail, połącz UUID konta z pracownikiem. Nie przypisuj roli administratora pracownikom. Stawka jest w groszach i zapamiętywana przy rozpoczęciu zmiany. Pracownik widzi tylko swoje przydziały i czas pracy; ceny klientów i stawki zespołu są wyłącznie dla administratora. Dane adresowe, telefon i zakres wpisuj w dedykowanych polach przydziału, nie wklejaj prywatnych notatek rozliczeniowych. Czasy zapisuje serwer; zmiany są przypisane do dnia Europe/Warsaw. Zatwierdzaj zakończone wpisy przed rozliczeniem. Nie jest to system płac ani automatyczny import rozmów.

Panel może być dodany do ekranu głównego jako aplikacja webowa. Service worker nie przechowuje treści prywatnych ani odpowiedzi API; brak trybu offline i powiadomień push. Wpłata rozdzielana na odłożone na materiały i część dla firmy (nie zysk netto). Nie wykonuje przelewów. Zestawienia obejmują maksymalnie 500 ostatnich rekordów i aktywne sesje; pełne archiwum i eksport to odrębne zadania.

## Dane zespołu — V2.1

Po migracji `team.sql` uruchom `staff-profile.sql`. W panelu można przechowywać telefon, e-mail kontaktowy oraz stanowisko „Pracownik” lub „Brygadzista”. Stanowisko jest informacyjne (nie zwiększa uprawnień). Adres e-mail nie tworzy ani nie łączy automatycznie konta logowania. Konta pozostają odrębne; dane kontaktowe nie są widoczne dla innych pracowników. Dane osobowe nie należą do repozytorium.

## Rozliczenie indywidualne — V2.2

Po `staff-profile.sql` uruchom `individual-pay.sql`. Stanowisko Kierownik jest informacyjne. Wybierz godzinową stawkę albo rozliczenie indywidualne (NULL w stawce i zapamiętanej stawce zmiany). Pracownicy rozliczani indywidualnie mogą liczyć czas, jednak kwoty ich wynagrodzeń nie są obliczane automatycznie ani doliczane do sumy znanych kosztów godzinowych. Stawki i dane płacowe są ograniczone do administratora.

## Zaproszenia do panelu — V3

Uruchom migrację `invitations.sql` i wdróż Edge Function `crm-invitations` z `supabase/functions/crm-invitations/index.ts` z weryfikacją JWT przez samą funkcję (verify_jwt=false). Funkcja waliduje sesję administratora przez Auth i sprawdza jego członkostwo w bazie przed utworzeniem lub cofnięciem zaproszenia. Aktywacja bez sesji wymaga 256-bitowego jednorazowego tokenu. Token trafia wyłącznie do fragmentu URL i jest przechowywany w bazie tylko jako SHA-256; wygasa po 24 h. Ustawione w środowisku Supabase klucze serwerowe pozostają wyłącznie w Edge Function, z preferencją dla nowych secret keys. Nie dodawaj sekretów do GitHub ani do publicznego frontendu.

Administrator: Ekipa i godziny → Pracownicy → wprowadź prawidłowy e-mail → Zaproś → skopiuj unikalny link → przekaż wyłącznie tej osobie przez prywatny kanał. Wygenerowanie nowego linku cofa poprzedni; można także cofnąć zaproszenie. Odbiorca ustawia własne hasło (min. 12 znaków) i loguje się na podany adres. Administrator odpowiada za zweryfikowanie adresu i odbiorcy; system nie wysyła automatycznych wiadomości ani nie potwierdza niezależnie adresu e-mail. Konto powstaje dopiero podczas aktywacji. Istniejące konta Auth nie są automatycznie przypisywane po e-mailu. W razie niejednoznacznego błędu podczas tworzenia konta stan „Aktywacja w toku” pozostaje zablokowany do sprawdzenia administracyjnego, by nie przypisać niewłaściwego konta. Samoobsługowy reset hasła przez e-mail wymaga osobnego bezpiecznego procesu. Publiczna rejestracja pozostaje wyłączona.
