# Testing MERA on Windows

This runs the whole system on a Windows PC: database, server, admin console and the phone app (through Expo Go). No Docker, WSL or paid service is needed.

What to test once it is running: the checklist in [demo/phase-1.md](demo/phase-1.md).

## What runs where

| Window | What it is | Needed for |
|---|---|---|
| **MERA server** | The API that the app and the console talk to (port 8787) | Everything |
| **MERA admin** | The admin console website (http://localhost:3000) | Changing settings, forms, plans |
| **MERA phone app** | Expo, which sends the app to Expo Go on your phone (shows the QR code) | Testing on the phone |
| **MERA worker** | Background jobs: schedules now; recall checks and reminders from Phase 2 | Schedule tests (start with `-Worker`) |

PostgreSQL (the database) is not a window: it runs as a Windows service and starts with Windows.

Closing a window stops that part. Restarting the PC stops them all; start them again with the command below.

## Each time you test (after a restart, too)

Open **PowerShell** and run:

```powershell
cd ~\claude_myra
```

```powershell
.\scripts\windows\start.ps1
```

It downloads the latest code, updates packages and database tables, prepares the test accounts, and opens the MERA windows. The first time, it asks for your PostgreSQL password and saves it on this PC in `local-settings.ps1` (never uploaded).

Then:

1. **Admin console:** open http://localhost:3000 and sign in as `admin@example.test` with password `Mera-test-1` (Super Admin), then type the 6-digit test code shown on screen. Other test accounts are listed at the end of the start script and in the cheat sheet.
2. **Phone:** scan the QR code in the **MERA phone app** window (iPhone: Camera app; Android: Expo Go → Scan QR code). If you are already signed in on the phone, nothing else is needed.
3. **Phone sign-in** (only the first time): `me@example.test` and `Mera-test-1`, or **Create an account**. (The old development token still works under **▸ Developer**.)

Options: add `-Worker` to also start the worker; add `-NoUpdate` to skip downloading new code.

## One-time setup (done)

1. Installed **Git**, **Node.js** and **pnpm** (`npm install -g pnpm@10.28.0`), and allowed PowerShell scripts with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
2. Installed **PostgreSQL** (any version from 16; version 19 works) with a letters-and-numbers password, on port 5432.
3. Downloaded the code: `cd ~` then `git clone https://github.com/kumarkkrao/claude_myra.git`.
4. Installed **Expo Go** on the phones.
5. Set the PC's Wi-Fi network to **Private** (Settings → Network & internet → Wi-Fi → your network → Network profile type), and allowed Node.js through the firewall on **Private networks** when Windows asked.
6. Checked the phone reaches the PC: http://YOUR-PC-ADDRESS:8787/v1/health in the phone's browser shows `"ok":true`.

The start script does the rest (database, tables, settings files, admin user, tokens) each time.

## Starting over with empty test data

Close the MERA windows, then (use your PostgreSQL version number in the path):

```powershell
& "C:\Program Files\PostgreSQL\19\bin\dropdb.exe" -U postgres mera_dev
```

Then run the start script again; it creates a fresh database. Sign in on the phone again with the token from `local-tokens.json`.

## If something goes wrong

| Problem | Fix |
|---|---|
| "running scripts is disabled" | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once. |
| "password authentication failed" | Delete `local-settings.ps1` and run the start script again to re-enter the password. |
| "connection refused" | PostgreSQL is not running: Win+R → `services.msc`, find **postgresql-x64-19** (your version), click **Start**. |
| `git pull` says local changes would be overwritten | Run `git checkout -- .` (it only resets the code files; your settings and tokens are kept), then the start script again. |
| Phone shows "Could not reach MERA" or the app never loads | Same Wi-Fi? Network profile Private? The start script prints the address the phone uses; check it opens in the phone's browser. |
| Console says "Two-factor sign-in is required" or "no access" | Sign in with a staff account (`admin@example.test` or `mera.admin@example.test`) and type the test code. Shoppers have no console access. |
| "Invalid or expired token" | Delete `local-tokens.json` and run the start script again for new tokens. |
| A console change does not appear in the app | Switch away from Expo Go and back (the app checks for changes each time it comes to the front). |
| "Port already in use" | An old MERA window is still open; close it and run the start script again. |
| Anything else | Paste the last 10 lines of the window that shows the error to Claude. |
