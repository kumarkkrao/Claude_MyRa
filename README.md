# MERA

Recall and expiry alerts for everything a household owns. MERA tells people, by the morning after an official notice, that a product they own has been recalled or is about to expire.

This repository holds the whole system: the mobile app (iOS and Android), the admin console, the public API, the background worker and the database schema.

| Path | What it is |
|---|---|
| `apps/mobile` | Expo / React Native app (iOS, Android) |
| `apps/admin` | Next.js admin console |
| `apps/api` | Public API `/v1` (Hono, OpenAPI 3.1): the only write path into the system |
| `apps/worker` | Background worker: recall sources, matching, push and email delivery, expiry reminders; its queue and schedules live in Postgres |
| `packages/config-engine` | Shared by app and backend: config bundle types, form builder, validation, `can()` |
| `packages/domain` | All writes (commands), with validation, audit and idempotency |
| `packages/db` | Database connection and migration runner |
| `packages/ocr` | Reads text, barcodes and GS1 codes from photos on the server (Tesseract and zxing, free) |
| `packages/media` | Private photos: resize, remove location data, local store, signed links |
| `packages/test-kit` | Throwaway test databases for integration tests |
| `supabase/migrations` | Database schema (SQL) · `supabase/seed.sql`: starting configuration (US) |
| `docs/` | Guides, demo scripts, OpenAPI document |

Start here:

- [docs/STATUS.md](docs/STATUS.md): what is built, what is still to do, and the acceptance checks
- [docs/CHEATSHEET.md](docs/CHEATSHEET.md): the daily end-to-end test, tokens and keys
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): run everything locally and run the tests
- [docs/TESTING-WINDOWS.md](docs/TESTING-WINDOWS.md): step-by-step testing on a Windows PC and your phones
- [docs/COST-PLAN.md](docs/COST-PLAN.md): free and local first, then paid services one at a time
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): accounts to create and how staging and production are deployed
- [docs/demo/phase-1.md](docs/demo/phase-1.md), [phase-2.md](docs/demo/phase-2.md), [phase-3.md](docs/demo/phase-3.md): what each phase does and how to see it
- [ARCHITECTURE.md](ARCHITECTURE.md), [DATA_MODEL.md](DATA_MODEL.md): the design
- [PROGRESS.md](PROGRESS.md): dated history of the build and the reasons for each decision
- [SOURCES.md](SOURCES.md): external data sources and their verification status

Quick start (needs Node 22, pnpm 10 and a Postgres 16 you can create databases on):

```bash
pnpm install
```

```bash
export DATABASE_URL=postgres://postgres@localhost:54329/mera_dev DB_LOCAL_SHIM=1
```

```bash
pnpm db:migrate -- --seed
```

```bash
pnpm test
```
