# Run on the owner's trusted Windows PC. Requires GitHub CLI and Java keytool.
# Never send the resulting keys/passwords in chat or commit them to Git.
$ErrorActionPreference = 'Stop'
$Repo = 'mela72-crypto/atelectric-strona'
$Directory = Join-Path $env:USERPROFILE 'AT-ELECTRIC-Signing'
if (!(Get-Command gh -ErrorAction SilentlyContinue) -or !(Get-Command keytool -ErrorAction SilentlyContinue)) {
    throw 'Zainstaluj GitHub CLI (gh) oraz Java JDK 17 (keytool), następnie uruchom ponownie.'
}
& gh auth status --hostname github.com
if ($LASTEXITCODE -ne 0) { throw 'Najpierw zaloguj się: gh auth login --hostname github.com --web' }
$existing = & gh secret list --repo $Repo --json name --jq '.[].name'
if ($LASTEXITCODE -ne 0) { throw 'Nie udało się potwierdzić dostępu do sekretów repozytorium.' }
if ($existing | Where-Object { $_ -like 'AT_ANDROID_*' }) { throw 'Sekrety podpisu już istnieją. Nie wolno ich nadpisywać ani generować nowych kluczy; skontaktuj się z administratorem.' }
New-Item -ItemType Directory -Force -Path $Directory | Out-Null
function Set-GitHubSecret([string]$Name,[string]$Value) {
    $Info = New-Object System.Diagnostics.ProcessStartInfo
    $Info.FileName = (Get-Command gh).Source
    $Info.Arguments = "secret set $Name --repo $Repo"
    $Info.UseShellExecute = $false
    $Info.RedirectStandardInput = $true
    $Process = [System.Diagnostics.Process]::Start($Info)
    try { $Process.StandardInput.Write($Value); $Process.StandardInput.Close(); $Process.WaitForExit(); if ($Process.ExitCode -ne 0) { throw "GitHub odrzucił sekret $Name. Zachowaj lokalny klucz, nie generuj ponownie." } }
    finally { $Process.Dispose() }
}
foreach ($Role in @('WORKER','ADMIN')) {
    $File = Join-Path $Directory "$Role.p12"
    if (Test-Path $File) { throw "Kopia klucza $Role już istnieje. Nie wolno jej nadpisywać." }
}
foreach ($Role in @('WORKER','ADMIN')) {
    $File = Join-Path $Directory "$Role.p12"
    Write-Host "Utwórz i ZAPISZ w menedżerze haseł osobne, silne hasło dla $Role (min. 16 znaków)."
    $Secure = Read-Host 'Hasło klucza (nie jest wyświetlane)' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try {
        $env:AT_LOCAL_SIGN_PASS = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        if ($env:AT_LOCAL_SIGN_PASS.Length -lt 16) { throw 'Hasło musi mieć minimum 16 znaków.' }
        & keytool -genkeypair -storetype PKCS12 -keystore $File -alias at-electric -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=A.T.-ELECTRIC $Role,O=A.T.-ELECTRIC,C=PL" '-storepass:env' AT_LOCAL_SIGN_PASS '-keypass:env' AT_LOCAL_SIGN_PASS
        if ($LASTEXITCODE -ne 0) { throw 'Nie udało się utworzyć klucza.' }
        Set-GitHubSecret "AT_ANDROID_${Role}_KEYSTORE" ([Convert]::ToBase64String([IO.File]::ReadAllBytes($File)))
        Set-GitHubSecret "AT_ANDROID_${Role}_PASSWORD" $env:AT_LOCAL_SIGN_PASS
        Write-Host "Skonfigurowano $Role. Zabezpiecz kopię $File w bezpiecznym miejscu."
    } finally {
        Remove-Item Env:AT_LOCAL_SIGN_PASS -ErrorAction SilentlyContinue
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
        $Secure.Dispose()
    }
}
Write-Host 'Gotowe. Kolejne APK muszą używać dokładnie tych samych kluczy.'
