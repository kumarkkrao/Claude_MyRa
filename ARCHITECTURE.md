# Recall & Expiry Tracker — Architecture Plan

Status: **approved by the owner on 2026-12-11** with the decisions in §13. Phase 1 (Foundations) is built.
Spec date: 2026-12-11. Companion docs: [DATA_MODEL.md](DATA_MODEL.md), [PROGRESS.md](PROGRESS.md), [SOURCES.md](SOURCES.md).

---

## 1. What we are building, restated

A global, multi-country system that tells a household **by the morning after an official notice** that a product they own has been recalled or is about to expire.

Three deliverables share one backend:

| Deliverable | Who uses it | Purpose |
|---|---|---|
| Mobile app (iOS + Android) | Consumers and household members | Add items (8 entry modes), see matches, receive alerts, report recalls, manage household and plan |
| Admin console (web) | Staff (super admin, config admin, moderator, support, read-only) | Configuration, sources, partners, moderation, catalogue, latency dashboard, test harness |
| Public API `/v1` | App, console, source adapters, bulk import, manufacturers, partners | The **only** write path into the system |

The core value is the **alert pipeline**: ingest → normalize → match (both directions) → notify, with measured latency at every hop. Everything else is built around it, and it is built first.

### Non-negotiables I am designing around

1. **Nothing domain-specific in code.** Categories, fields, picklists, validation, plans, limits, schedules, thresholds, credit amounts, templates, countries and feature flags are rows. Code knows *field types* and *rule types*, never specific fields.
2. **API-first.** Every write — including from our own workers' adapters and the admin console — goes through the versioned, validated, idempotent, audited `/v1` API surface (see §5.2 for how workers satisfy this without HTTP round-trips).
3. **Idempotent, queue-separated stages.** A slow source or a failing SMS provider never blocks anything else. Every recall, match and notification has a natural unique key.
4. **Never hard-delete** catalogue products, recalls, matches, notifications. Soft-delete user items per household. Account deletion anonymizes.
5. **Latency is observable.** Four timestamps per recall (published, fetched, matched, notified) plus per-channel delivery, with a trace id from fetch to delivery.

---

## 2. Stack (with justifications and deviations)

I am accepting the recommended stack with three specific choices called out.

| Layer | Choice | Notes |
|---|---|---|
| Monorepo | **pnpm workspaces + Turborepo** | One TypeScript codebase; shared packages for config schema, `can()`, matching, GS1 parsing, normalization |
| Mobile | **React Native + Expo** (managed, EAS Build, EAS Update, dev client) | `expo-camera` barcode scanning incl. DataMatrix/QR; label and receipt photos read on MERA's server with Tesseract (packages/ocr); on-device text recognition later (Q7) |
| Admin console | **Next.js (App Router)**, TypeScript, deployed on **Vercel** | Talks only to `/v1` (admin-scoped endpoints) |
| API | **Hono** + `@hono/zod-openapi` on **Google Cloud Run** | *Choice 1.* Zod schemas generate the OpenAPI 3.1 spec, request validation and typed clients from one source. Cloud Run is managed, autoscaling, no servers to run by hand |
| Database | **Supabase** (managed Postgres 16+, `pg_trgm`, `unaccent`, full-text, RLS, PITR) | Three projects: dev, staging, prod |
| Auth | **Supabase Auth**: email (magic link + password), phone OTP, Sign in with Apple, Google | API verifies Supabase JWTs; partner auth is separate (§5.4) |
| Queues & schedules | Postgres tables claimed with `SKIP LOCKED` (pg-boss until Phase 2, see §4.5), workers on Cloud Run | *Choice 2.* See §4.1 for why not Inngest/Cloud Tasks |
| Search | Postgres trigram + full-text (with `unaccent`) first; Typesense when catalogue > ~20M rows or p95 > 300 ms | Search behind an interface so the swap is local |
| Push | **Expo Push Service** → APNs / FCM | Receipts polled to get `delivered` / errors |
| Email | **Postmark** (transactional + inbound for email import) | *Choice 3.* Postmark inbound parsing gives us the per-user import address without running MX ourselves. SES as fallback adapter |
| SMS | **Twilio** Programmable Messaging + Verify (phone OTP) | Messaging Services for sender pools, STOP handling, per-country compliance |
| Payments | **RevenueCat** (App Store, Play, and RevenueCat Web Billing / Stripe) | Webhooks → `subscription` table; backend computes entitlements |
| LLM | Anthropic Claude via API for receipt/email/page extraction; **model id is an `app_setting`**, not code | Structured output (JSON schema) only; never trusted without user confirmation or official confirmation |
| Object storage | Supabase Storage (S3-compatible), private buckets, signed URLs | Retention per `app_setting` for receipts and emails |
| Observability | **Sentry** (app, console, API, workers), structured JSON logs (pino) → Cloud Logging, metrics via OpenTelemetry → Grafana Cloud | Trace id propagated through every queue job |
| CI/CD | GitHub Actions: lint, typecheck, unit, integration (Postgres in Docker), Maestro E2E on EAS; deploys per environment | Migrations via Supabase CLI, run in CI, never by hand |

### 2.1 Why these choices

- **Hono on Cloud Run vs Supabase Edge Functions.** The API needs long-lived connection pooling, rate limiting, idempotency middleware, OpenAPI generation, and shared Node packages (matching, GS1, normalization) — all easier in a normal Node runtime. Edge Functions (Deno) would fragment the codebase.
- **pg-boss vs Inngest vs Cloud Tasks.**
  - Transactional enqueue: a job is created **in the same transaction** as the row that caused it (item insert ⇒ `match-item` job). No outbox drift, no lost events. This is the property that most protects the "never miss, never duplicate" promise.
  - Singleton/dedupe keys, retries with backoff, expiry, and dead-letter queues are built in and are just tables — the admin console can show and replay the DLQ trivially.
  - Cron in pg-boss is code-declared. We need **database-driven** schedules (§4.3), so we would write our own scheduler tick regardless of queue choice.
  - Risk: queue traffic shares the primary database. Mitigation: dedicated schema, separate connection pool, and the queue can move to its own Supabase project with no code change (connection string). Inngest is my fallback if the owner prefers a fully hosted queue UI; it is listed as open question Q2.

---

## 3. Repository layout

```
/
├─ apps/
│  ├─ mobile/            Expo app (iOS/Android)
│  ├─ admin/             Next.js admin console
│  ├─ api/               Hono HTTP API (/v1, /internal, webhooks)
│  └─ worker/            pg-boss workers + scheduler tick (same image as api, different entrypoint)
├─ packages/
│  ├─ contracts/         Zod schemas = OpenAPI source of truth; generated typed API client
│  ├─ config-engine/     Config bundle types, form/validation builder, can() evaluator (shared app+backend)
│  ├─ domain/            Commands (createItem, ingestRecall, ...) — the single write layer (§5.2)
│  ├─ matching/          Normalization, identifier canonicalization, lot/date range parsing, scoring
│  ├─ gs1/               GS1 DataMatrix / Digital Link / AI parser, check digits
│  ├─ sources/           Recall source adapters (one folder per adapter) + adapter interface
│  ├─ channels/          Notification channel adapters (inapp, push, email, sms)
│  ├─ db/                Migrations (SQL), seed data, typed query layer (Kysely)
│  ├─ i18n/              Translation catalogues, locale formatting helpers
│  └─ test-kit/          Fixtures, recorded source payloads, factories, fake clock
├─ docs/                 Runbooks, demo scripts per phase
├─ ARCHITECTURE.md  DATA_MODEL.md  PROGRESS.md  SOURCES.md  README.md
```

---

## 4. The alert pipeline

```
           ┌───────────── scheduler-tick (every minute) ─────────────┐
           │ reads app_setting.recall_run_cron + recall_source.cron   │
           └──────────────┬──────────────────────────────────────────┘
                          ▼
  [source.fetch] ──► raw_recall_record (inbox, unchanged payload)
        │                 │  (push/webhook sources write here too)
        ▼                 ▼
  [source.normalize] ──► recall + recall_product + lot/date/model specs (upsert by source+ref+revision)
        │
        ▼
  [match.recall]  fan-out by candidate catalogue products → [match.batch] per product shard
        │                                                        │
        │      item created/edited ──► [match.item] (priority) ──┤
        ▼                                                        ▼
                         recall_match (unique recall_id+user_item_id, scored)
                                         │
                                         ▼
                [notify.plan] event → recipients (household members) × preferences × plan
                                         │
                       ┌───────────┬─────┴──────┬────────────┐
                       ▼           ▼            ▼            ▼
                  [ch.inapp]   [ch.push]    [ch.email]    [ch.sms]   (separate queues, own rate limits)
                       │           │            │            │
                       └──── notification rows: queued→sent→delivered/opened/failed ───┘
                                         │
                              [push.receipts] / provider webhooks
```

Each bracketed name is a pg-boss queue with its own concurrency, retry policy and DLQ. One source failing only fails its own `source.fetch` jobs.

### 4.1 Idempotency keys

| Stage | Natural key | Effect of a retry or duplicate |
|---|---|---|
| Fetch | `(source_id, source_record_id, content_hash)` | Same payload ⇒ no new raw row; changed payload ⇒ new revision |
| Normalize | `(source_id, source_reference)` on `recall`; `revision` increments on material change | Upsert; a material change emits `recall.updated` |
| Match | `UNIQUE (recall_id, user_item_id)` on `recall_match` | Re-scoring updates in place; status history in `recall_match_event` |
| Notify | `UNIQUE (dedupe_key, user_id, channel)` where `dedupe_key = 'recall:'||match_id||':r'||recall_revision||':'||match_level` | A second send of the same recall to the same item is impossible; an update is a different revision |
| Job | pg-boss `singletonKey` = the natural key above | Concurrent duplicates collapse |

### 4.2 Two-way matching

- **Recall → items.** Candidate generation is set-based and index-driven, never a full scan:
  1. Recall identifiers (normalized) → `product_identifier.normalized_value` → `catalog_product` ids (following `merged_into_id`).
  2. Brand+name similarity → trigram index on `catalog_product.normalized_brand`/`normalized_name`, restricted to recall's categories, threshold from `app_setting`.
  3. Matching-key attributes on items without catalogue identifiers (e.g. a car-seat model number typed manually) → `user_item_match_key` index.
  4. Candidate products are sharded (e.g. 500 per job) into `match.batch` jobs; each loads active items in the recall's countries for those products and scores them with `packages/matching`.
- **Item → recalls.** On create/edit (and when a lot/date is added), the API enqueues `match.item` **in the same transaction** with high priority. It runs the same scorer against recalls whose `recall_product` identifiers/brand-names match the item. Target: alert in < 60 s end to end; expected ~2–5 s.
- **Scoring** lives in `packages/matching` as a pure function `score(item, recallProduct, weights) → {level, score, matchedFields, reason}`; weights and thresholds are loaded from `app_setting` (`match.weights`, `match.thresholds`). Levels: `exact`, `likely`, `possible`, `community`, `not_affected`.
- **Not affected**: if the item's lot/serial/date is present and falls outside every recalled range, the match is stored with `level = not_affected` and a reason; no alert.
- **User feedback** (`confirmed` / `dismissed`) is stored on the match and in `recall_match_event`; it feeds a weekly scoring report in the console. Auto-tuning is out of scope until there is data (assumption A9).

### 4.3 Database-driven scheduling

- `scheduler-tick` runs every minute (pg-boss's own cron, the only code-level schedule). It reads:
  - `app_setting['recall.run.cron']` + `['recall.run.tz']` (default `0 4 * * *`, `America/New_York`),
  - per-source overrides in `recall_source.schedule_cron` / `processing_mode` (`scheduled` | `immediate`),
  - `app_setting['expiry.run.cron']`.
- For each schedule it computes, with `cron-parser` in the given time zone, whether a fire time fell in `(last_fired_at, now]`, and enqueues the run with `singletonKey = schedule_id + fire_time`. Changing a cron in the console takes effect on the next tick — no deploy. "Run now" enqueues the same job with a manual key.
- Push/webhook sources store arrivals in `raw_recall_record`; they are processed on the next run unless the source is `immediate`.
- The **30-minute** "all alerts from a run sent" target is enforced by sizing `match.batch` and channel worker concurrency, and is measured per run (`recall_run.completed_at`, `max(notification.sent_at)`). An admin alert fires if exceeded.

### 4.4 Expiry monitoring

- `expiry.run` (schedule from `app_setting`) selects items whose next reminder is due. To avoid scanning 500M rows daily, each item has precomputed `expiry_reminder` rows (`item_id, date_type, remind_on, offset_days`), recalculated whenever an item, its category defaults, or the user's offsets change. The job reads `remind_on <= local_today(household tz, clock override)` and not yet sent.
- Grouping: reminders are grouped by `(user, channel, local date)` into one message per channel.
- Actions (used, thrown away, extended, snooze) are API commands that update the item and delete/reschedule pending reminders.
- Estimated dates: category `typical_shelf_life_days` produces a suggested date flagged `estimated = true`.

### 4.5 Notifications

- `notify.plan` resolves the event to recipients (all household members except viewers who opted out), reads each member's `notification_preference` (falling back to household defaults, then template defaults), checks `can(user, 'channel.sms')` etc., applies quiet hours (exact recalls bypass unless the user opted in to quiet-hours-for-exact), per-user rate limits (never dropping exact recalls), then inserts `notification` rows and enqueues one job per channel.
- Channel adapters implement `send(notification, renderedMessage) → providerRef` and `status(providerRef)`. Adding WhatsApp = a new adapter + a row in `notification_channel` + templates.
- Retries with exponential backoff; after `app_setting['notify.fallback_after_failures']` failures, the dispatcher creates a fallback notification on the next enabled channel.
- Opt-outs: Twilio STOP webhook, email unsubscribe links (RFC 8058 one-click), and push token invalidation all update `notification_preference` / `push_token`.

### 4.6 Recall source adapters

```ts
interface RecallSourceAdapter {
  key: string;                                      // matches recall_source.adapter_key
  fetch(ctx: FetchContext): AsyncIterable<RawRecord>; // cursor/since-based, rate-limit aware
  normalize(raw: RawRecord, ctx: NormalizeContext): NormalizedRecall | Skip;
  health(ctx): Promise<HealthResult>;
}
```

- Registered in code by `adapter_key`; *enabled, scheduled, configured and assigned to countries/categories* in the `recall_source` table. A new country = new adapter folder + row(s).
- A generic **`llm_page` adapter** fetches a configured URL/RSS and extracts the normalized schema with the LLM; recalls from it get `trust_level = unverified` until linked to an official recall.
- The **manufacturer API** is modelled as a source (`adapter_key = 'partner_api'`, one `recall_source` row per verified organization), so partner recalls flow through identical normalize/match/notify stages.
- Source health (`last_success_at`, `consecutive_errors`, `records_fetched`, `expected_max_quiet_hours`) is updated by each run; a watchdog job raises admin alerts.

---

## 5. API

### 5.1 Surfaces

| Prefix | Auth | Callers |
|---|---|---|
| `/v1/...` (consumer) | Supabase user JWT | Mobile app |
| `/v1/admin/...` | Supabase JWT + staff role + 2FA (AAL2) | Admin console |
| `/v1/partner/...` | OAuth2 client credentials (JWT) or scoped API key | Manufacturers, retailers, sandbox |
| `/v1/ingest/...` | Service credentials | Source adapters when run out-of-process; bulk import |
| `/webhooks/...` | Provider signatures | RevenueCat, Twilio, Postmark, Expo receipts |
| `/internal/...` | Cloud Run IAM only | Health checks |

All `/v1` endpoints: zod validation, `Idempotency-Key` header required on POST/PATCH (stored 24 h+ with response hash), per-principal rate limits (token bucket in Postgres/Redis — Upstash Redis if Postgres becomes hot), audit logging for admin/partner writes, OpenAPI 3.1 published at `/v1/openapi.json`, typed client generated for app and console.

### 5.2 "Everything writes through the API" — how workers comply

All writes are implemented once, as **domain commands** in `packages/domain` (`createItem`, `upsertRecall`, `recordMatch`, ...). Each command does validation (same zod schemas as the API), authorization, idempotency, audit and job enqueueing. HTTP handlers are thin wrappers over commands.

Source adapters running inside the worker call the same commands that `/v1/ingest/recalls` calls, with a service principal; there is no other code path with `INSERT` rights on domain tables. A lint rule forbids importing the DB layer outside `packages/domain` and `packages/db`. The acceptance item "adapters write data only through the public API" is verified by (a) the lint rule, (b) a test that runs an adapter against `/v1/ingest` over HTTP in CI, and (c) DB grants: the app's runtime roles cannot write domain tables except via the domain role.

> If the owner wants *literal* HTTP calls from adapters, that is a config switch (`SOURCE_WRITE_MODE=http`); it costs latency but not design. Open question Q1.

### 5.3 Outbound webhooks
Partners register endpoints; events `recall.received`, `recall.published`, `recall.matched` (aggregate counts only, never user data), `report.status_changed`. Signed (HMAC-SHA256), retried with backoff, delivery log visible in the developer portal.

### 5.4 Partner auth
Organizations are created by application, verified by admins, and limited to approved brands (`partner_brand`). Credentials: OAuth2 client credentials issued by our API (short-lived JWT, scopes) or hashed API keys with scopes. Sandbox keys write only to `is_test` data.

---

## 6. Metadata-driven configuration

- Config tables (DATA_MODEL §2) are edited only via `/v1/admin/config/*`; every change writes `audit_log` and bumps `config_version` (a trigger on each config table increments one sequence).
- `GET /v1/config/bundle?country=US&lang=en` returns a compact, versioned bundle (categories, attributes, category_attributes, picklists, validation rules, feature flags evaluated for the caller, entitlements, templates needed client-side, country config). ETag = version. App caches it on disk, checks version on launch/foreground, refreshes on change.
- `packages/config-engine` builds from the bundle:
  - **forms** (field type → component registry; order/section/visibility from `category_attribute`),
  - **validators** (zod schema generated at runtime from attribute definitions + `validation_rule`; the API uses the identical builder, so app and backend validate identically and the backend is authoritative),
  - **filters and detail pages**.
- Field types supported by the component registry: text, long_text, number, decimal_with_unit, date, datetime, boolean, picklist, multi_picklist, barcode, photo, file, url, reference.
- Fields/values holding data are never deleted: `is_active = false`. Deactivated fields still render read-only on existing items.
- `can(subject, featureKey, ctx)` is in `config-engine`; evaluation order: feature flag (country, plan, app version, % rollout by stable hash of user id) → entitlement of the household plan → limits (e.g. `products.max`). Backend calls it on every gated command; the app calls it for UX only.

---

## 7. Mobile app

- Navigation: Expo Router. Data: TanStack Query over the generated API client.
- **Offline**: queries persisted to SQLite (`expo-sqlite`); mutations go to a local **outbox** with client-generated ids + idempotency keys, replayed in order when online. Conflict policy: last-writer-wins per field with server timestamps; server rejections surface in a "needs attention" list.
- Entry modes all converge on one **Confirm screen** built from config. Mode-specific capture:
  - Barcode: `expo-camera` (EAN/UPC/QR/DataMatrix) → `packages/gs1` parses AI 01/10/17/21 etc.
  - Label photo: photo → `/v1/imports/label` (server OCR, or text read on the phone) → keywords from `ocr.label_keywords` + date reading per country → empty fields filled, person confirms.
  - Receipt: photo → `/v1/imports/receipt` → line reader (skip words from `import.receipt`) + catalogue suggestion per line → line picker; each line opens the add form pre-filled. LLM structuring may be added later as an optional adapter (off until a key is configured).
  - Email: per-user forwarding address shown in app; Gmail/Outlook OAuth read-only connection (Phase 3, subject to Q8).
  - Recall URL: `/v1/imports/recall-url` resolves to a known recall (by URL/ref) or fetches + extracts it, then pre-fills the item and triggers immediate matching.
- Debug screen (test builds via EAS profile flag): config version, push token, last alerts, "send me a test alert".
- Performance budget: cold start < 2 s (Hermes, lazy routes, bundle from cache), search < 300 ms (debounced server search + local cache), scan-to-confirm < 3 s.
- Accessibility & i18n from day one: all strings via `i18next` catalogues, `Intl` formatting, RTL via `I18nManager`, accessibility labels lint-enforced.

---

## 8. Security & privacy

- RLS on every tenant table (household membership) as **defence in depth**; the API sets the user's JWT claims per request (`SET LOCAL request.jwt.claims`) so RLS still applies to user-scoped queries. Workers use a separate role.
- Secrets in Google Secret Manager / Vercel / EAS secrets; none in the repo.
- PII minimization; receipts and imported emails deleted after `app_setting['retention.receipt_days']` / `['retention.email_days']` (structured results kept).
- Data export (`/v1/me/export`, async job → signed URL) and account deletion (async job: delete PII, anonymize contributions to a tombstone user, keep catalogue products).
- Admin impersonation is read-only, time-boxed, and audited.
- OWASP MASVS review before Phase 7; certificate validation default, no sensitive data in logs.

---

## 9. Observability & latency

- `trace_id` created at fetch (or at item creation for item-driven matches) and carried in every job payload, row (`recall.trace_id`, `recall_match.trace_id`, `notification.trace_id`) and log line.
- Latency facts are derived from row timestamps, not logs: `recall.published_at`, `recall.fetched_at`, `recall_match.matched_at`, `notification.queued_at/sent_at/delivered_at/opened_at`. A materialized view `latency_fact` powers the console dashboard (avg, p50, p95, max per source and channel).
- Alerts (Grafana/Sentry): source failure or quiet too long, run > 30 min to last send, DLQ size > 0, push/email/SMS failure rate > threshold, API error rate.
- Provider costs: each notification row stores `cost_micros` when providers report it (Twilio price, Postmark estimate); LLM calls and external UPC lookups log to `usage_event` for the cost view.

---

## 10. Environments & test harness

- **dev** (local Supabase via CLI + local workers), **staging**, **production**; EAS build profiles `development`, `preview` (staging, debug screen on), `production`.
- Test harness (Phase 2, permanent), all behind `/v1/admin/test/*` and staff role:
  - simulate recall (choose target product/identifier/lot range/intended match level) → goes through the real normalize→match→notify path via a `simulator` source,
  - replay a real recall (re-ingest a stored raw payload under the `simulator` source in staging),
  - clock override per test household (`household.clock_offset_seconds`, honoured only when `is_test`),
  - fast polling + run now,
  - channel test with live status,
  - latency report on every recall,
  - test accounts: `is_test` on user/household; simulated recalls are `is_test` and match **only** test households; real recalls may match test households (so replays work) but test households can never cause notifications to non-test users.

---

## 11. Scale plan (10M users / 500M items)

- `user_item` hash-partitioned by `household_id` (64 partitions); indexes on `(catalog_product_id) WHERE deleted_at IS NULL AND status='active'` and on `user_item_match_key(key, normalized_value)`.
- `notification` and `audit_log` range-partitioned by month; `raw_recall_record` by month.
- Matching is product-first (a recall usually touches a handful of catalogue products), so per-recall work is proportional to affected items, not total items.
- Read replicas for search and dashboards once needed; Typesense for catalogue search at scale.
- Push in batches of 100 (Expo limit), email via Postmark batch API, SMS rate per sender pool.

---

## 12. Assumptions

- **A1** The owner provisions accounts (Apple Developer, Google Play, Supabase, GCP, Vercel, Expo, Sentry, Postmark, Twilio, RevenueCat, Stripe, Anthropic). I will list exactly what is needed per phase.
- **A2** First enabled country is **US**, language **English**; the schema and config are multi-country from day one.
- **A3** A user may belong to several households; alerts for an item go to members of that item's household only.
- **A4** An item's country defaults to its household's country; the user can override (bought abroad). Recalls match on item country ∈ recall countries.
- **A5** "By the morning" means the 04:00 America/New_York default run; per-country run times are a later config change (e.g. one schedule per country via `recall_source`).
- **A6** Exact-match alerts bypass quiet hours by default; the user may opt into quiet hours for them.
- **A7** Household viewers receive alerts but cannot add/edit items.
- **A8** Product limits count active (non-deleted, non-consumed) items per household.
- **A9** Match feedback is stored and reported now; automatic weight tuning is a later, admin-approved process (no silent self-modifying scoring).
- **A10** Simulated recalls never reach non-test users, enforced in the matcher, not just in UI.
- **A11** The LLM never creates an official recall by itself; LLM-extracted records are `unverified` and labelled as such.
- **A12** Web sign-up (Stripe) is a thin web page for purchase; there is no full consumer web app in scope.
- **A13** "Real device" verification for each phase uses EAS internal distribution builds the owner installs; I can run Android emulator / iOS simulator checks only where CI runners provide them.

## 13. Owner decisions (2026-12-11)

The owner asked for a US-first build that keeps global in mind, with non-US items left at defaults or open, the name **MERA**, a test domain, and prices and trial length configurable by admins with all features on during testing. Where the owner deferred to us (Q1–Q3) we chose:

| # | Decision |
|---|---|
| Q1 | Source adapters call the shared domain write layer (`packages/domain`) inside the worker: the same validation, audit and idempotency as `/v1`, with no second write path. Enforced by ESLint (`no-restricted-imports`) and database grants (clients cannot write). An HTTP mode for adapters remains possible later. |
| Q2 | pg-boss in Postgres (transactional enqueue, dead-letter queues as tables). |
| Q3 | Supabase in US East, Cloud Run `us-east4` (API and worker from one image), Vercel for the console. EU residency stays open until the EU launch. |
| Q4 | App name MERA, bundle id `app.mera.mobile`. No domain: all hosts and addresses come from environment variables, using `*.run.app` / `*.vercel.app` and Postmark's inbound address until a domain is bought. |
| Q5 | Prices and trial days live in `plan.prices` / `plan.trial_days`, edited in the console (seeded at 0). App setting `trial.all_features = {enabled: true, plan_key: "premium"}` gives every household Premium during testing; `can()` reports `viaTrial`. |
| Q6 | Default: the community score threshold alone triggers "community reported" alerts (spec behaviour); moderators can intervene. Revisit in Phase 6. |
| Q7 | Decided 2026-12-24 (Phase 3.4): photos are read on MERA's own server with Tesseract, and barcodes and GS1 codes in them decoded with zxing (both free, open source, work in Expo Go; a photo is dropped after reading unless the person keeps it with the item). Kept photos are visible only to the item's household (owner decision 2026-12-24), stored in a media store (local folder now, Supabase Storage or S3 later, `packages/media`) and served through expiring signed links. The endpoints also take text, so on-device recognition (ML Kit / Apple Vision in a development build) can be added later for speed and offline use. |
| Q8 | Decided 2026-12-24 (Phase 3.5): a personal forwarding address (and paste in the app) first, read on MERA's server, order messages only. Gmail/Outlook read-only connections wait for Google's restricted-scope verification (paid security assessment) and Microsoft's review. |
| Q9 | Open: choose external UPC providers after verification in Phase 3 (SOURCES.md). |
| Q10 | Open: legal entity, privacy policy and disclaimer review before launch. |
| Q11 | Yes: exact-match recall SMS is never dropped by rate limits. |
| Q12 | Staging fetches real US sources hourly once Phase 2 adapters exist (an admin setting). |

### Owner decisions (2026-12-23)

| # | Decision |
|---|---|
| Q13 | **Explain every match label.** Each label (Recalled, Probably recalled, Possible recall, Not affected, Community reported) carries a plain-language reason in the app: what matched and what the user can do to confirm. Strings live in the app's translations. |
| Q14 | **Record first, show second.** A product the user finds (catalogue search, recall link or recall number, later scan and receipt) is added to My items before anything about a recall is shown. `/v1/recalls/lookup` returns only the products to pick from; `/v1/recalls/{id}` serves only recalls matched to the user's own items. The item records how it was added (`entry_mode`). Unknown recalls can still be added as a product. |
| Q15 | **Usage analytics without personal data.** Aggregate questions ("how many households own product X, in which state, bought when, how many acted on its recall") are answered from catalogue products, items and match feedback, grouped by product and region, never by person. Rules: no names, emails, phone numbers, addresses or exact locations in analytics; household ids stay internal and are never exported; any reported group needs at least `analytics.min_group_size` households (an app setting, default 20); users can opt out in privacy settings, and the privacy policy says so. Built as read-only views for the console, then exports, in a later phase. |
| Q16 | **MERA as a recall database.** Every source's raw record is kept unchanged, and every recall is normalized into one format with revisions (§4). The long-term aim is a complete, searchable recall record across agencies and countries (like the agencies' own databases, but joined up), with a public search page and API in a later phase, subject to each source's terms (SOURCES.md). |

| Q17 | **Targeted alerts only.** Users are alerted only about recalls matched to items they hold, never a general recall feed. The label says how sure the match is (Possible recall = brand and name only). Push and email per level come from `notify.default_channels` (an app setting). The add-item form tells users when a missing barcode, model number or lot number would limit MERA to possible matches. My items can be filtered by label and is sorted most urgent first. |

| Q18 | **History by product type.** MERA loads past recalls per source: food for 2 years (`history_days`), durable products for decades (CPSC since 1990; NHTSA returns all recalls per vehicle). Recalls older than a category's limit (`notify.recall_max_age_days`: food 1 year, medicine 3 years, none for durable goods) appear on matching items but only alert on an exact lot or date match. The add-item form tells users how far back their category is checked. |
| Q19 | **Sources are configuration.** A source is a console row (reader, countries, categories, schedule, history, on/off). Agencies with a standard RSS feed need no code (general `rss` reader); APIs need a small reader. Checklist: [docs/ADDING-A-SOURCE.md](docs/ADDING-A-SOURCE.md). |

### Owner decisions and design notes (2026-12-24: reviews, coupons, feedback)

| # | Decision |
|---|---|
| Q20 | **Reviews only from owners.** Only people whose household has the product can review it (one review each, editable), which keeps reviews honest without a purchase check. Up to `reviews.max_photos` photos (3). |
| Q21 | **Blocking on MERA's own server, configurable.** Words: a word list in `moderation.blocked_words` (console), matched after undoing common disguises (`sh1t`, `s.h.i.t`, `shiiit`) but on whole words, so "Scunthorpe" and "class" pass. Photos: an open image model (NSFWJS, MobileNetV2, MIT) runs on the API's CPU; nothing is sent to an outside service. Thresholds in `moderation.photo_check`: refuse, hold for staff, or show. Reports hide a review at `reviews.auto_hide_reports`. |
| Q22 | **Coupons are targeted, and private.** A coupon reaches people who have the product, the people one of the maker's own recalls affects, or a list of customers sent only as SHA-256 hashes of their email address. MERA matches inside the database and never tells the maker who matched; staff see counts only. Codes are drawn as images by the API (bwip-js, MIT) behind short-lived signed links. |
| Q23 | **Feedback is a conversation.** Feedback carries a rating and a message; staff reply in the console (support, moderators and config admins), the person is alerted, can answer and change the rating; the first rating is kept. |
| Q24 | **Staff roles by task.** Moderators handle reviews and coupons, support handles feedback; neither needs configuration rights (`staffWithRole` in the API). |
| Q25 | **Public review pages, no recall status.** Each reviewed product gets one public page, `/products/<brand-name>-<id>` (the id keeps the address stable when the name is corrected; other names redirect). Pages show ratings and reviews only, never recall status, coupons or anything about households: recall status stays in the app, behind sign-in, so people add what they own. Reviewers show as "First L."; the editor says reviews are public. Test users' reviews and test products are never public. |
| Q27 | **One address, routed by who is asking.** The website serves public pages at `/` and the full app (the Expo app's web build, same code as the phone) at `/app`. A yes/no cookie set by the app sends signed-in people from `/` to their items; owners' own status on product pages is fetched in their browser with their sign-in, never put in the page. Phones: app links open the installed app; otherwise the page with a dismissible "Get the app" bar, never a forced store redirect or full-screen prompt. Browser alerts: email and the in-app inbox. |
| Q26 | **A separate server-rendered website for search engines and AI tools.** `apps/web` (Next.js) builds each page on the server from public API routes and refreshes it every `public_site.revalidate_seconds`. Structured data (schema.org JSON-LD), canonical addresses, sitemap, robots and `llms.txt`. One launch switch, `public_site.indexing`, opens the site to crawlers; until then every page is `noindex`. The phone app keeps its own screens and opens the same addresses once app links are set up. |
| Q28 | **Two sign-in doors, one identity, menus by role.** People sign in in the app (phone or `/app`); MERA staff and manufacturers sign in to the console, one page for both. Who sees what comes from the server, never the page: staff roles (`staff_role`, two-step aal2 required by `admin.require_mfa`) open the admin menus and `/v1/admin/*`; membership by email in `partner_member` opens the manufacturer portal and `/v1/maker/*` for that organisation only. Live servers use Supabase Auth (password, Google, Microsoft; authenticator codes for staff). A test PC without Supabase uses a local sign-in in the API with the same screens and token format, refused outside `APP_ENV=development`, so many test users can be made without outside accounts. |

### Phase 1 implementation notes

- **Field storage.** System fields (lot, expiry, purchase date, …) are `attribute_definition` rows with `storage_column` mapping to a `user_item` column. All other fields live in `user_item.attributes` (JSONB). So admins can order and require core fields like any other field.
- **Validation** is hand-written in `packages/config-engine` (not zod generated at runtime) to give per-field, translated messages. The app and API run the same function.
- **Scheduling.** The worker's only code-level schedule is a one-minute pg-boss tick. It resolves every real schedule from `app_setting` and `recall_source` and claims each fire time in `scheduler_state`, so concurrent workers never double-run and a new worker does not back-fill.
- **Partitioning.** `user_item` and `notification` are hash-partitioned (16 partitions; by household and by user). `audit_log` and `raw_recall_record` are unpartitioned for now; monthly partitioning is added when volume needs it.
- **Rate limiting** is an in-memory token bucket per API instance (limits from `app_setting`); it moves to a shared store when the API scales beyond a few instances.

## 4.5 Phase 2 changes to the pipeline (2026-12-22)

- **Queue: plain tables instead of pg-boss.** `worker_task` (recall runs, matching, expiry, watchdog) and the `notification` table itself (delivery: `next_attempt_at` is the lease and the backoff) are claimed with `FOR UPDATE SKIP LOCKED`. Same properties as before (work is enqueued in the transaction that causes it, any number of workers, retries with backoff, failures visible as rows) with one less dependency and nothing hidden from the console. The one-minute scheduler tick is a loop in the worker; fire times are still claimed in `scheduler_state`.
- **Item → recall matching runs inside the API call** that saves the item, so an item added from a recall page is flagged before the response returns (exit test: under 60 s) and in-app alerts work even when the worker is stopped. Recall → items matching runs in the worker after each new or changed recall.
- **Match scores** (`packages/matching`): identifiers (GTIN, NDC, VIN, model, vehicle make/model/year) decide exact or likely; a lot or date in the recalled range makes it exact, outside makes it "not affected"; brand and name similarity alone gives "possible". Thresholds and weights are app settings.
- **Alert dedupe key** `recall:{match}:r{revision}:{level}`: a recall seen twice alerts once; a material revision (products, lots, dates, status) or a higher level alerts again; "Not mine" stops it.
- **Test isolation**: accounts with an `@example.test` email are test accounts, with test households. Simulated and replayed recalls are `is_test` and match only test households; only test households can move their clock.
- **NHTSA is searched per vehicle** (the public API has no "recent recalls" feed): runs ask for every make/model/year users have, and saving a vehicle queues an immediate lookup.

