# Android release i aktualizacje A.T.-ELECTRIC

Obie aplikacje Android wyświetlają panel na Vercel. Zmiany webowe nie wymagają nowych APK. W Ustawieniach jest przycisk Odśwież aplikację.

## Jednorazowe przygotowanie podpisu

Na zaufanym komputerze właściciela, poza repozytorium i poza czatem, uruchom `provision-android-signing.ps1` po zalogowaniu się `gh auth login --hostname github.com --web`. Skrypt wymaga GitHub CLI i JDK 17. Tworzy osobny klucz PKCS12 dla każdego pakietu, zapisuje kopię w katalogu użytkownika i ustawia cztery sekrety repozytorium. Zachowaj zaszyfrowane klucze i hasła w bezpiecznych, niezależnych kopiach. Nie rotuj ani nie nadpisuj kluczy; utrata klucza oznacza brak możliwości standardowej aktualizacji zainstalowanych APK.

Obecne instalatory debug były budowane z kluczami testowymi. Pierwszą stabilnie podpisaną wersję trzeba najpewniej zainstalować po usunięciu testowej. Konta, godziny i zlecenia są na serwerze; po ponownym zalogowaniu trzeba sprawdzić powiadomienia i włączyć zgodę, jeśli Android o nią poprosi. Kolejne APK muszą używać tego samego identyfikatora pakietu i tego samego klucza, z wyższym `versionCode`.

## Budowa i publikacja

- Workflow `android-signed-release.yml` oczekuje sekretów `AT_ANDROID_WORKER_KEYSTORE`, `AT_ANDROID_WORKER_PASSWORD`, `AT_ANDROID_ADMIN_KEYSTORE`, `AT_ANDROID_ADMIN_PASSWORD`.
- Uruchom go z rosnącym numerem wersji (minimum 3) i nazwą. Na gałęzi CRM można zlecić kompilację przez nowy commit pliku `android-release/request.json` o zawartości np. `{"versionCode":3,"versionName":"1.2"}`. Nie dodawaj tego pliku, dopóki sekrety nie są skonfigurowane i właściciel nie potwierdzi budowy.
- Workflow sprawdza podpis obu APK, wylicza SHA-256 i tworzy **szkic** wydania. Nie publikuje go automatycznie. Sprawdź instalację, logowanie, push i aparat na obu aplikacjach.
- Po akceptacji i publikacji wpisz adresy właściwych instalatorów z tego wydania do `mobile/android-updates.json`, oddzielnie dla `worker` i `admin`: `{"versionCode":3,"versionName":"1.2","url":"https://github.com/mela72-crypto/atelectric-strona/releases/download/android-release-3/AT-ELECTRIC-Pracownicy.apk"}`. Manifest domyślnie jest pusty. Nie reklamuj wersji, której instalacja nie została zweryfikowana.
- Telefon wyświetli informację o nowszej podpisanej wersji. Link otworzy instalator przez przeglądarkę; użytkownik zatwierdza instalację w Androidzie. To nie jest cicha instalacja ani publikacja w Google Play. Link do APK musi być dostępny dla odbiorcy.
- Kompilacje debug nadal służą do kontroli, ale nie publikują nowych testowych wydań po zwykłym pushu.

## Samodzielna aktualizacja Android (od 1.5)
- Włącz w Ustawieniach „Automatyczne aktualizacje” i jednorazowo zezwól tej aplikacji na instalowanie aktualizacji w Androidzie. Zgoda jest odwracalna. Nie wyłączaj Play Protect.
- Android 12+ może wykonać samodzielną aktualizację bez dalszego potwierdzenia, gdy system dopuszcza taką instalację; w innych przypadkach pojawi się systemowe potwierdzenie lub ręczny link. Nie obiecujemy cichej instalacji na każdym telefonie.
- Natywny JobScheduler sprawdza manifest po okresie nieużywania i okresowo z dostępem do sieci. Nie instaluje, gdy aplikacja jest widoczna. Pobiera wyłącznie oficjalny HTTPS APK dla swojej roli i weryfikuje sumę SHA-256, numer wersji, identyfikator oraz certyfikat podpisu przed przekazaniem do PackageInstaller. Ciche aktualizacje wymagają wersji Android i target SDK zgodnych z regułami systemu; harmonogram zależy od oszczędzania baterii.
- Dla każdej opublikowanej, sprawdzonej wersji dodaj do wpisu roli w mobile/android-updates.json także pole sha256 (64 znaki hex, SHA-256 właściwego pliku APK z SHA256SUMS.txt). Nie ustawiaj manifestu dla szkicu. Obie role można wdrażać niezależnie.
- Zmiany PWA (w tym iOS) są pobierane z Vercel bez ponownej instalacji. Otwarty panel sam wykrywa zmianę swoich plików po powrocie na ekran i okresowo; przeładowuje bezpiecznie ekran Start, nie otwarte formularze. iOS nie gwarantuje wykonywania kodu PWA, gdy system wstrzyma aplikację.

### Publikacja po potwierdzeniu
Po zatwierdzeniu wersji przez właściciela można zlecić publikację szkicu bez PowerShella: zapisać android-release/publish.json z versionCode zatwierdzonego wydania i approved=true. Osobny workflow sprawdza poprawność sum plików i znane certyfikaty obu aplikacji, a potem publikuje wydanie. Repozytorium jest publiczne: publikacja udostępnia instalatory każdemu, kto zna adres, nie udostępnia natomiast kont ani danych. Nie uruchamiaj bez świadomej akceptacji. Po potwierdzeniu publikacji ustaw osobno właściwe url i sha256 w manifeście aktualizacji dla przetestowanych ról; nie włączaj aktualizacji pracowników przed akceptacją. Wersje testowe pozostają szkicami.

### Diagnostyka od 1.7
Sprawdzenie oraz pobranie podpisanego pliku następuje również przy otwartej aplikacji. Gotowy, zweryfikowany APK czeka na moment nieaktywności. Harmonogram tła jest okresowy co 15 minut; system może nadal opóźniać wykonanie. Ustawienia pokazują rzeczywisty numer natywnego APK, stan oraz czas ostatniej próby. Przycisk instalacji w aplikacji przekazuje APK do PackageInstaller bez otwierania przeglądarki; nie omija zgody ani skanowania Play Protect. Nie włączaj aktualizacji pracowników przed testem.
