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
