# Development guide

Everything runs on one machine with Node 22, pnpm 10 and Postgres 16. No Supabase account is needed locally: a small shim (`packages/db/sql/local-shim.sql`) stands in for the roles and `auth` schema that Supabase provides, and the API accepts locally minted tokens.

## 1. Install

```bash
corepack enable
```

```bash
pnpm install
```

Set `TURBO_TELEMETRY_DISABLED=1` in your shell profile if you do not want Turborepo telemetry.

## 2. Database

Any Postgres 16 works. With Docker:

```bash
docker run -d --name mera-pg -e POSTGRES_HOST_AUTH_METHOD=trust -p 54329:5432 postgres:16
```

```bash
psql -h localhost -p 54329 -U postgres -c "create database mera_dev"
```

Apply the migrations and the starting configuration (US categories, fields, plans, settings, templates):

```bash
DATABASE_URL=postgres://postgres@localhost:54329/mera_dev DB_LOCAL_SHIM=1 pnpm db:migrate -- --seed
```

The seed is idempotent, so you can run it again. To wipe and rebuild the local database:

```bash
DATABASE_URL=postgres://postgres@localhost:54329/mera_dev DB_LOCAL_SHIM=1 ALLOW_DB_RESET=1 pnpm db:reset
```

`DB_LOCAL_SHIM=1` is for plain Postgres only. Never set it against Supabase.

## 3. Run the API and worker

```bash
export DATABASE_URL=postgres://postgres@localhost:54329/mera_dev
export SUPABASE_JWT_SECRET=local-dev-secret-change-me-at-least-32-chars
```

```bash
pnpm dev:api
```

```bash
pnpm dev:worker
```

- API: http://localhost:8787/v1/health · OpenAPI: http://localhost:8787/v1/openapi.json
- Every write needs an `Idempotency-Key` header (8–128 characters).

### Local sign-in tokens

Mint a token for any user id (add `--aal2` for an admin session with two-factor):

```bash
pnpm --filter @mera/api dev-token 11111111-1111-4111-8111-111111111111 admin@example.test --aal2
```

Make that user a super admin (the change is audited like any other):

```bash
pnpm --filter @mera/api grant-staff 11111111-1111-4111-8111-111111111111 super_admin
```

## 4. Admin console

```bash
cp apps/admin/.env.example apps/admin/.env.local
```

```bash
pnpm dev:admin
```

Open http://localhost:3000 and paste the `--aal2` token from step 3.

## 5. Mobile app

```bash
cp apps/mobile/.env.example apps/mobile/.env
```

Set `EXPO_PUBLIC_API_URL` to an address your phone can reach (your computer's LAN IP, e.g. `http://192.168.1.20:8787`), and add that origin to the API's `CORS_ORIGINS` if you use the web preview.

```bash
pnpm dev:mobile
```

Scan the QR code with Expo Go (Android) or the Camera app (iOS). Phase 1 uses only modules that Expo Go includes. Later phases add native modules (camera scanning, push), which need a development build (`eas build --profile development`).

Paste a dev token on the sign-in screen (development builds only).

## 6. Tests

Integration tests create a throwaway database per test file, so they need a Postgres where the user may `CREATE DATABASE`:

```bash
export TEST_DATABASE_URL=postgres://postgres@localhost:54329/postgres
```

```bash
pnpm test
```

```bash
pnpm lint && pnpm format:check && pnpm typecheck
```

What the tests cover today:

| Package | Tests |
|---|---|
| `config-engine` | Form building and inheritance, every validation rule type, visibility and required-if, `can()` with flags, plans, limits, rollouts and the all-features trial |
| `domain` | Profile and household bootstrap, entitlements, admin adds a category with fields (acceptance criterion), picklist value and required-field changes, audit, immutable fields, no deletes, cron and time-zone validation, client write lockout |
| `api` | Auth, profile, idempotent retries, config bundle with ETag, admin roles and two-factor, create/update/audit through HTTP |
| `worker` | Scheduler: 4 AM Eastern in winter and summer, no back-fill, once per fire time, switching to every 2 minutes with no deploy |

## Conventions

- **No domain values in code.** Fields, picklists, plan limits, schedules, thresholds and texts are configuration rows. Code knows field *types* and rule *types* only.
- **Writes go through `packages/domain`**, which tags each transaction with the actor so database triggers write the audit log. ESLint blocks the app, console and shared packages from importing the database driver.
- **Never delete** configuration, catalogue, recall, match or notification rows: deactivate them instead. The database refuses deletes on those tables.
- **Strict TypeScript**, Prettier, ESLint. CI runs all of them plus the tests, the console build and the mobile bundles.
- **Keep the docs current with every push.** In the same commit as the change:
  - [STATUS.md](STATUS.md): move finished items to Built, add anything new to To do, and update the acceptance table and its date.
  - [PROGRESS.md](../PROGRESS.md): a dated entry saying what changed and why, and the owner's test result.
  - [CHEATSHEET.md](CHEATSHEET.md): a step for any new feature the owner should check daily.
  - DATA_MODEL.md, SOURCES.md and the OpenAPI copy when tables, sources or endpoints change.
