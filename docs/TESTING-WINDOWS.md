# Testing Mera on Windows

This runs the whole system on a Windows PC: database, server, admin console and the phone app (through Expo Go). Setup takes about 45 minutes the first time. Afterwards, starting everything takes about 2 minutes.

What to test once it is running: the checklist in [demo/phase-1.md](demo/phase-1.md).

## One-time setup

Install these and restart the PC when asked:

1. **Git for Windows**: https://git-scm.com/download/win (accept the defaults).
2. **Node.js 22 LTS**: https://nodejs.org (accept the defaults).
3. **Docker Desktop**: https://www.docker.com/products/docker-desktop (accept the defaults; it may ask to install WSL 2 and restart). Start Docker Desktop and wait until it says "Engine running".
4. **Expo Go** on each phone, from the App Store or Google Play.

Make sure the phones and the PC are on the **same Wi-Fi**. In Windows Settings → Network & internet → Wi-Fi → (your network), set **Network profile type** to **Private**; on Public networks Windows blocks the phone from reaching the PC.

Open **PowerShell** (Start menu → type "PowerShell"). Run each block below one at a time.

Allow PowerShell to run the pnpm command (once per Windows user):

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

Install pnpm:

```powershell
npm install -g pnpm@10.28.0
```

Download the code (into your user folder) and install its packages:

```powershell
cd ~
```

```powershell
git clone https://github.com/kumarkkrao/claude_myra.git
```

```powershell
cd claude_myra
```

```powershell
pnpm install
```

Create the database (Docker Desktop must be running):

```powershell
docker run -d --name mera-pg -e POSTGRES_HOST_AUTH_METHOD=trust -p 54329:5432 postgres:16
```

Wait about 10 seconds, then:

```powershell
docker exec mera-pg psql -U postgres -c "create database mera_dev"
```

Load the schema and starting data:

```powershell
$env:DATABASE_URL = "postgres://postgres@localhost:54329/mera_dev"
```

```powershell
$env:DB_LOCAL_SHIM = "1"
```

```powershell
pnpm --filter @mera/db migrate --seed
```

You should see `applied …` six times and then `seeded`.

## Each time you test

You need **four PowerShell windows**, each starting in the `claude_myra` folder (`cd ~\claude_myra`). Settings made with `$env:` apply only to the window they are typed in. If Docker Desktop was closed, start it, then run `docker start mera-pg`.

### Window 1: server

```powershell
$env:DATABASE_URL = "postgres://postgres@localhost:54329/mera_dev"
```

```powershell
$env:SUPABASE_JWT_SECRET = "local-dev-secret-change-me-at-least-32-chars"
```

```powershell
pnpm dev:api
```

If Windows Firewall asks about Node.js, tick **Private networks** and click **Allow**. Leave this window open. Check http://localhost:8787/v1/health in a browser: it should show `"ok":true`.

### Window 2: admin console

Create an admin login (first time only, but harmless to repeat):

```powershell
$env:DATABASE_URL = "postgres://postgres@localhost:54329/mera_dev"
```

```powershell
$env:SUPABASE_JWT_SECRET = "local-dev-secret-change-me-at-least-32-chars"
```

```powershell
pnpm --filter @mera/api grant-staff 11111111-1111-4111-8111-111111111111 super_admin
```

Make a sign-in token for it (tokens last 12 hours; run this again for a new one):

```powershell
pnpm --filter @mera/api dev-token 11111111-1111-4111-8111-111111111111 admin@example.test --aal2
```

Copy the long `token` value (between the quotes). Then start the console:

```powershell
Copy-Item apps\admin\.env.example apps\admin\.env.local
```

```powershell
pnpm dev:admin
```

Open http://localhost:3000, paste the token into the box and click **Use dev token**.

### Window 3: phone app

Find your PC's Wi-Fi address:

```powershell
ipconfig
```

Under "Wireless LAN adapter Wi-Fi", note the **IPv4 Address** (for example `192.168.1.20`). Create the app's settings file and open it in Notepad:

```powershell
Copy-Item apps\mobile\.env.example apps\mobile\.env
```

```powershell
notepad apps\mobile\.env
```

Change `http://localhost:8787` to `http://192.168.1.20:8787` (your address), save and close Notepad. Then:

```powershell
pnpm dev:mobile
```

A QR code appears. On **iPhone**, scan it with the Camera app; on **Android**, open Expo Go and tap **Scan QR code**. If Windows Firewall asks about Node.js again, allow it on Private networks.

To sign in on the phone, make a user token in **window 2** (press Ctrl+C there first, or open another window with the two `$env:` lines):

```powershell
pnpm --filter @mera/api dev-token 22222222-2222-4222-8222-222222222222 me@example.test
```

Send the `token` value to your phone (for example, email it to yourself), copy it there, paste it into **Development token** on the app's sign-in screen and tap **Use development token**. Use a different number (e.g. `33333333-3333-4333-8333-333333333333`) for a second phone if you want two separate users.

### Window 4: background worker (only for the schedule test)

```powershell
$env:DATABASE_URL = "postgres://postgres@localhost:54329/mera_dev"
```

```powershell
pnpm dev:worker
```

## Stopping and starting over

- Stop any window with **Ctrl+C**.
- To get new code after an update: `git pull`, then `pnpm install`, then the migrate command from "One-time setup" (it only applies what is new).
- To wipe all test data and start fresh:

  ```powershell
  docker rm -f mera-pg
  ```

  Then repeat "Create the database" and "Load the schema" above.

## If something goes wrong

| Problem | Fix |
|---|---|
| `pnpm` "cannot be loaded because running scripts is disabled" | Run the `Set-ExecutionPolicy` command above. |
| `docker` errors, or "cannot connect to the Docker daemon" | Start Docker Desktop and wait for "Engine running". |
| Phone shows "Could not reach Mera" or the app never loads | Same Wi-Fi? Network profile set to Private? Correct IPv4 address in `apps\mobile\.env`? Restart window 3 after changing `.env`. |
| Console says "Two-factor sign-in is required" | The token was made without `--aal2`. |
| Console or app says "Invalid or expired token" | Tokens last 12 hours; make a new one. Make sure window 1 and the token used the same `SUPABASE_JWT_SECRET`. |
| A console change does not appear in the app | Send the app to the background and reopen it (it checks for configuration changes each time it opens). |
| Port already in use | Another copy is still running; close the old PowerShell window. |
