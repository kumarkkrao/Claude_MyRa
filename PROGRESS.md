# PROGRESS

## Current phase: 1 — Foundations (built; running on the owner's Windows PC and phone)

Owner decision (2026-12-22): local and free first, then one paid service at a time ([docs/COST-PLAN.md](docs/COST-PLAN.md)). Every outside service must work as an optional adapter that is off until its keys are configured.

### Done
- **Planning** approved; owner decisions recorded in ARCHITECTURE.md §13 and docs/DEPLOYMENT.md.
- **Monorepo**: pnpm + Turborepo, strict TypeScript, ESLint (including a rule that blocks clients from importing the database driver), Prettier, Vitest.
- **Database schema** for the whole product (6 migrations): configuration tables with audit and version triggers, users/households/subscriptions, catalogue and identifiers, partitioned user items, recalls and matches, partitioned notifications, community and credits, partners, idempotency, audit log, scheduler state, row-level security and client write lockout.
- **Seed configuration (US)**: 21 categories, 23 fields, 113 category-field assignments, picklists, validation rules, Free/Premium plans and entitlements, feature flags, app settings (4 AM Eastern schedules, match thresholds, all-features trial on), English notification templates, US recall sources (disabled until Phase 2) and the test simulator source. Other countries are present but disabled.
- **Config engine** (shared by app and backend): bundle schema, form builder with inheritance, validation (all rule types, visibility, required-if), `can()` with feature flags, plans, limits, percentage rollouts and the all-features trial.
- **API** `/v1` (Hono, OpenAPI 3.1 at `/v1/openapi.json`, copy in `docs/openapi.json`): health, config version and bundle (ETag), me, profile update, entitlements, admin configuration CRUD for 13 entities (no deletes), audit log. Supabase JWT verification (JWKS or HS256), staff roles with two-factor requirement, idempotency keys on every write, per-principal rate limiting, structured logs with trace ids.
- **Worker**: pg-boss queues with retries and dead-letter queues; database-driven scheduler (verified live: a 1-minute schedule fired runs at 15:05 and 15:06).
- **Admin console** (Next.js): sign-in (Supabase + TOTP, or dev token locally), generic configuration editor for every entity, deactivate/activate, audit log. Verified in a browser end to end.
- **Mobile app** (Expo SDK 58, Expo Router): email-code sign-in (Supabase) and dev token, config bundle cache with version check on launch and foreground, category picker, form built entirely from configuration with on-device validation, plan/trial display, debug screen, i18n strings file. Bundles for Android and iOS; exercised in a phone-sized browser.
- **CI** (GitHub Actions): lint, format, typecheck, all tests against Postgres 16, console build, Android and iOS bundles.
- **Deployment files**: Dockerfile (API and worker on Cloud Run), `eas.json` build profiles, deployment guide.
- **Tests**: 48 passing (24 config-engine unit, 9 domain integration, 9 API integration, 6 scheduler).

### Acceptance criteria already covered (backend + app shell)
- Admin adds a category with three new fields (one required, one picklist) → shown in the app with no release (integration test + browser run).
- Admin adds a picklist value and makes an optional field required → enforced (integration test).
- Recall schedule defaults to 4:00 AM Eastern and can be switched to every 2 minutes with no deploy (scheduler test + live worker run).
- Clients cannot write to the database directly (database test + lint rule).

### Next
1. **Owner**: local setup on Windows is done (2026-12-22; start with `scripts\windows\start.ps1`). Checked on the phone: admin-added category and required field, audit log. Remaining Phase 1 checks (trial switch, schedule) as we go.
2. **Phase 2, all free and local**: verify openFDA food enforcement, CPSC and NHTSA (SOURCES.md); then items, normalization, two-way matching with scores, the expiry job, in-app inbox, email through a local Mailpit inbox, push on an Android development build, and the test-harness tools.
3. Cloud accounts and paid services later, one at a time, in the order in docs/COST-PLAN.md.

### Known gaps / risks
- Not yet run on a physical device or simulator (none available in the build environment).
- Not yet deployed: staging needs the owner's cloud accounts. The Docker image is written but not built here.
- Apple and Google sign-in, and phone OTP, need store app IDs and Twilio (Phase 4); email OTP and dev tokens work now.
- Admin console uses a JSON editor per row; structured forms per entity come later.
- No external source verified yet (SOURCES.md); network access to many source hosts is restricted in this environment, so verification may need the owner to allow those hosts.
- Rate limiting is per API instance until a shared store is added.
