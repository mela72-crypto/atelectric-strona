# Android – A.T.-ELECTRIC Pracownicy

Aplikacja testowa ma package `pl.atelectric.pracownicy`, korzysta z istniejącego bezpiecznego panelu pracownika i FCM. Konta, godziny pracy i rozliczenia pozostają w Supabase. Native WebView dopuszcza tylko znany origin i ścieżki pracownika, a rejestrację telefonu wykonuje dopiero po zalogowaniu.

Serwer wysyła FCM poprzez dotychczasowe kolejki (test, oferta, terminy 24 h i 2 h). W Supabase ustaw sekret `FCM_SERVICE_ACCOUNT_JSON`. Wdróż migration `native-fcm.sql` oraz funkcję `crm-web-push`. Sekret prywatny nie może trafić do Git ani APK. Publiczny identyfikator Firebase Android znajduje się w konfiguracji SDK.

Build testowy: GitHub Actions → Build Android worker APK → artifact. To APK debug do próby na jednym telefonie. Przed dystrybucją do zespołu należy ustalić trwały podpis release i docelowy stabilny adres HTTPS. Przy pierwszym logowaniu zaakceptuj jednorazową systemową zgodę na powiadomienia. Test: odbiór po zamknięciu aplikacji, nowe zlecenie, kliknięcie prowadzące do właściwego widoku, wylogowanie i ponowne logowanie, odmowa zgody. Warunek dostawy: Android z usługami Google Play, internet, aktywne powiadomienia.
