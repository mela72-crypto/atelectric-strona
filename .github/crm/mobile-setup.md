# AT ELECTRIC — aplikacje mobilne (PWA)

Dwa samodzielne, instalowalne interfejsy wykorzystują istniejące konta i bazę:
- `/mobile/admin/index.html` — tylko konto administratora.
- `/mobile/worker/index.html` — tylko aktywne konto pracownika.

Android: Chrome → Zainstaluj aplikację. iOS 16.4 lub nowszy: Safari → Udostępnij → Do ekranu początkowego. Uruchom ikonę, zaloguj się, otwórz Ustawienia → Włącz powiadomienia i przyznaj zgodę. To nie jest plik APK/IPA, a aplikacja PWA w trybie standalone, z Web Push. Apple Developer Program nie jest potrzebny. Potwierdzenie dostarczenia push wymaga fizycznego urządzenia i udzielonej zgody. Zachowaj stabilny adres HTTPS — instalacje i subskrypcje są przypisane do origin.

## Dane i bezpieczeństwo
- `mobile-login` sprawdza istniejącą rolę, `mobile-refresh` odnawia sesję z rotowanym refresh tokenem w Secure/HttpOnly/SameSite Strict cookie (30 dni od odnowienia). Wylogowanie usuwa cookies, sesję i subskrypcję tego urządzenia. Nie przechowujemy CRM w cache/service worker ani localStorage. Dostęp jest weryfikowany przy każdym żądaniu.
- START/STOP/przerwy wykonywane w dotychczasowym RPC `crm_clock`: czas serwera, audyt, stawka zapisana na moment rozpoczęcia. Internet wymagany do zapisania operacji. Po zapisaniu START aplikacja nie musi być otwarta. Dane pracownika dostępne wyłącznie w jego RLS; własne koszty, nie cudze. Admin zatwierdza wpisy i dodaje klientów, zlecenia, przydziały i wpłaty.
- Przychody minus materiały i znane koszty godzin nie są zyskiem księgowym — inne koszty i podatki nie są tu odjęte. Rozliczenia indywidualne pozostają poza sumami godzinowymi.
- Historia i listy w wersji mobilnej korzystają z dotychczasowego limitu 500 ostatnich rekordów; aktywne wpisy czasu są pobierane osobno. Widoki odświeżane przy powrocie do aplikacji i co 30 s, gdy aplikacja jest aktywna.

## Powiadomienia
1. `mobile-push.sql` tworzy własne polityki płac, prywatne subskrypcje oraz kolejkę z deduplikacją.
2. W Vault utwórz `crm_web_push_config` zawierający JSON: `publicKey`, `privateKey` (VAPID P-256) i `schedulerKey` (losowe 32 bajty jako 64 znaki hex). Nigdy nie zapisuj prywatnej części klucza ani klucza harmonogramu w Git.
3. Wdróż `supabase/functions/crm-web-push/index.ts`. Funkcja weryfikuje prywatny klucz harmonogramu, używa klucza serwisowego tylko w Edge runtime. Zawartość powiadomień nie zawiera danych klientów ani kwot.
4. Zastosuj `mobile-push-schedule.sql` do uruchomienia co 5 minut. Wysyłka dla przypisań planowanych 24h / 2h wcześniej (przy późniejszym dodaniu — najbliższy próg), z retry i deduplikacją. Wysyłka zależy od zgody, dostępu do sieci i działania usługi push. Przy 404/410 subskrypcja jest wyłączana. Zmiana terminu tworzy nowe przypomnienia. Wyłączony pracownik i anulowany termin nie kwalifikują się do wysyłki.
5. W razie potrzeby wyłącz harmonogram za pomocą `select cron.unschedule('crm-mobile-push');`. Nie usuwaj istniejących danych CRM.

## Weryfikacja
`node --experimental-transform-types --test .github/crm/tests/*.test.cjs`
Test interfejsu z mockiem: `CHROMIUM_PATH=/path/to/chromium node .github/crm/tests/mobile-ui.cjs` (wymaga Playwright). Przed wdrożeniem produkcyjnym przetestuj odbieranie Web Push na rzeczywistym iPhonie i Androidzie, logout, zmianę terminu i użytkownika oraz uprawnienia. Docelowy adres domenowy należy ustalić przed masową instalacją.
