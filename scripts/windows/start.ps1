<#
  Starts MERA on a Windows PC for local testing.

  Usage, from the claude_myra folder in PowerShell:
    .\scripts\windows\start.ps1            update the code, then open the server, worker, admin console, website and phone app
    .\scripts\windows\start.ps1 -NoWorker  do not open the background worker (recall checks, push, email, reminders)
    .\scripts\windows\start.ps1 -NoUpdate  skip downloading the latest code
    .\scripts\windows\start.ps1 -NoWebApp  keep the last browser version of the app (skips a 1-2 minute build)

  The first run asks for your PostgreSQL password and saves it in local-settings.ps1, a file that
  stays on this PC (git ignores it). Delete that file to be asked again. Optional lines you can add
  to it later (each turns on one free or paid extra; see docs\COST-PLAN.md):
    $env:MERA_EAS_PROJECT_ID = '...'   free Expo project id: real push notifications on the phone
    $env:SMTP_URL = 'smtp://...'        a real email server (otherwise emails go to the console's outbox)
    $env:OPENFDA_API_KEY = '...'        free openFDA key (raises the daily limit)
#>
param([switch]$Worker, [switch]$NoWorker, [switch]$NoUpdate, [switch]$NoWebApp)

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root
$settings = Join-Path $root 'local-settings.ps1'
$tokensFile = Join-Path $root 'local-tokens.json'
$shell = (Get-Process -Id $PID).Path

function Say($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Stop-With($text) {
  Write-Host ''
  Write-Host $text -ForegroundColor Red
  exit 1
}

# 1. Local settings (asked once)
if (-not (Test-Path $settings)) {
  Say 'First run: saving your local settings'
  $pw = Read-Host 'Your PostgreSQL password (the one you chose when installing PostgreSQL)'
  if ($pw -notmatch '^[A-Za-z0-9]+$') { Stop-With 'Please use a password with only letters and numbers.' }
  @(
    '# Local settings for scripts\windows\start.ps1. This file stays on this PC (git ignores it).',
    "`$env:DATABASE_URL = 'postgres://postgres:$pw@localhost:5432/mera_dev'",
    "`$env:SUPABASE_JWT_SECRET = 'local-dev-secret-change-me-at-least-32-chars'",
    "`$env:DB_LOCAL_SHIM = '1'"
  ) | Set-Content -Encoding ASCII $settings
}
. $settings

# 2. Database
Say 'Checking the database'
$psql = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
  Sort-Object { [int]$_.Directory.Parent.Name } -Descending | Select-Object -First 1 -ExpandProperty FullName
if (-not $psql) { $psql = (Get-Command psql -ErrorAction SilentlyContinue).Source }
if (-not $psql) { Stop-With 'PostgreSQL is not installed (psql.exe not found). See docs\TESTING-WINDOWS.md.' }
$adminUrl = $env:DATABASE_URL -replace '/mera_dev$', '/postgres'
$exists = & $psql $adminUrl -tAc "select 1 from pg_database where datname = 'mera_dev'" 2>&1
if ($LASTEXITCODE -ne 0) {
  Stop-With ("Cannot reach PostgreSQL: $exists`n" +
    "If it says 'password authentication failed': delete local-settings.ps1 and run this again.`n" +
    "If it says 'connection refused': open the Windows Services app and start the 'postgresql' service.")
}
if ("$exists".Trim() -ne '1') {
  & $psql $adminUrl -c 'create database mera_dev' | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-With 'Could not create the mera_dev database.' }
  Write-Host 'created the mera_dev database'
}
Write-Host 'database is running'

# 3. Latest code, packages and database tables
if (-not $NoUpdate) {
  Say 'Getting the latest code'
  git pull --ff-only
  if ($LASTEXITCODE -ne 0) { Write-Host 'Could not update the code; carrying on with what you have.' -ForegroundColor Yellow }
  Say 'Installing packages (quick when nothing changed)'
  pnpm install
  if ($LASTEXITCODE -ne 0) { Stop-With 'pnpm install failed. Paste the last lines above to Claude.' }
}
Say 'Updating the database tables'
pnpm --filter @mera/db migrate --seed
if ($LASTEXITCODE -ne 0) { Stop-With 'Updating the database failed. Paste the last lines above to Claude.' }

# 4. Settings files for the admin console and the phone app
$adminEnv = Join-Path $root 'apps\admin\.env.local'
if (-not (Test-Path $adminEnv)) { Copy-Item (Join-Path $root 'apps\admin\.env.example') $adminEnv }

$ip = $null
if (Get-Command Get-NetIPAddress -ErrorAction SilentlyContinue) {
  $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and
      $_.InterfaceAlias -notmatch 'vEthernet|Loopback|VirtualBox|VMware|Bluetooth' } |
    Sort-Object { if ($_.InterfaceAlias -like 'Wi*Fi*' -or $_.InterfaceAlias -like 'WLAN*') { 0 } else { 1 } } |
    Select-Object -First 1 -ExpandProperty IPAddress
}
if (-not $ip) {
  $ip = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
    Where-Object { $_.AddressFamily -eq 'InterNetwork' -and -not "$_".StartsWith('127.') } |
    Select-Object -First 1 | ForEach-Object { "$_" }
}
if (-not $ip) { $ip = 'localhost' }
$mobileEnv = @("EXPO_PUBLIC_API_URL=http://${ip}:8787", 'EXPO_PUBLIC_ALLOW_DEV_TOKEN=true')
if ($env:MERA_EAS_PROJECT_ID) { $mobileEnv += "EXPO_PUBLIC_EAS_PROJECT_ID=$($env:MERA_EAS_PROJECT_ID)" }
$mobileEnv |
  Set-Content -Encoding ASCII (Join-Path $root 'apps\mobile\.env')

# 5. Test users and sign-in tokens (kept for 30 days, then made again)
$adminId = '11111111-1111-4111-8111-111111111111'
$phoneId = '22222222-2222-4222-8222-222222222222'
$tokens = $null
if (Test-Path $tokensFile) {
  $tokens = Get-Content $tokensFile -Raw | ConvertFrom-Json
  if (((Get-Date) - [datetime]$tokens.created).TotalDays -gt 25) { $tokens = $null }
}
if (-not $tokens) {
  Say 'Making sign-in tokens'
  pnpm -s --filter @mera/api grant-staff $adminId super_admin | Out-Null
  $adminTok = (pnpm -s --filter @mera/api dev-token $adminId admin@example.test --aal2 --days=30 | Out-String | ConvertFrom-Json).token
  $phoneTok = (pnpm -s --filter @mera/api dev-token $phoneId me@example.test --days=30 | Out-String | ConvertFrom-Json).token
  if (-not $adminTok -or -not $phoneTok) { Stop-With 'Could not make sign-in tokens. Paste the lines above to Claude.' }
  $tokens = [pscustomobject]@{ created = (Get-Date).ToString('s'); admin = $adminTok; phone = $phoneTok }
  $tokens | ConvertTo-Json | Set-Content -Encoding ASCII $tokensFile
}

# Test accounts to sign in with (one of each kind; the same password for all)
Say 'Preparing test accounts'
$accounts = pnpm -s --filter @mera/api seed-test-accounts --json | Out-String | ConvertFrom-Json
if (-not $accounts) { Stop-With 'Could not prepare the test accounts. Paste the lines above to Claude.' }

# 6. Open a window for each part
function Open-Window($title, $command) {
  $script = "`$Host.UI.RawUI.WindowTitle = '$title'; Set-Location '$root'; . '$settings'; $command"
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
  Start-Process $shell -ArgumentList '-NoExit', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded
}

# This PC has only test accounts: let their reviews show on the local website (ignored on live servers).
$env:MERA_PUBLIC_SHOW_TEST = 'true'
Say 'Starting the server (window "MERA server")'
Open-Window 'MERA server' 'pnpm dev:api'
$up = $false
for ($i = 0; $i -lt 60 -and -not $up; $i++) {
  Start-Sleep -Seconds 2
  try { $up = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://localhost:8787/v1/health').StatusCode -eq 200 } catch { }
}
if (-not $up) { Stop-With 'The server did not start within 2 minutes. Look at the "MERA server" window and paste its last lines to Claude.' }
Write-Host 'server is running'

# The browser version of the app, served by the website at http://localhost:3001/app (same address as
# the public pages, as it will be on the real domain).
$webApp = Join-Path $root 'apps\web\public\app\index.html'
if (-not $NoWebApp -or -not (Test-Path $webApp)) {
  Say 'Building the browser version of the app (1-2 minutes)'
  pnpm -s build:webapp
  if ($LASTEXITCODE -ne 0) { Stop-With 'Building the browser app failed. Paste the lines above to Claude.' }
}

Say 'Starting the worker, the admin console, the public website and the phone app'
# The worker checks recall sources, sends push and email, and sends expiry reminders.
if (-not $NoWorker) { Open-Window 'MERA worker' 'pnpm dev:worker' }
Open-Window 'MERA admin' 'pnpm dev:admin'
# The website: public pages (home, browse, product reviews) and the full app at /app after sign-in.
Open-Window 'MERA website' 'pnpm dev:web'
Open-Window 'MERA phone app' 'pnpm dev:mobile'


Write-Host ''
Write-Host 'MERA is running.' -ForegroundColor Green
Write-Host ''
Write-Host 'Admin console: http://localhost:3000  (MERA staff and manufacturers sign in here)'
Write-Host 'Website:       http://localhost:3001  (public pages; Sign in opens the app in the browser at /app)'
Write-Host ''
Write-Host 'Test accounts (password for all: Mera-test-1). Or press "Create an account" to make more.' -ForegroundColor Green
$accounts | Format-Table -AutoSize kind, email, where | Out-String | Write-Host
Write-Host 'Staff sign-ins show a test 6-digit code on screen (live servers use an authenticator app).'
Write-Host 'Forgot-password emails are not sent on this PC: open them under Test tools -> Sign-in emails.'
Write-Host "Phone app:     scan the QR code in the 'MERA phone app' window. Server address for the phone: http://${ip}:8787"
Write-Host "Dev tokens:    optional (Developer section of the sign-in pages); in local-tokens.json until $(([datetime]$tokens.created).AddDays(30).ToString('d'))."
Write-Host '               Run: Get-Content local-tokens.json   to see them again.'
Write-Host ''
Write-Host 'To stop everything, close the MERA windows.'
