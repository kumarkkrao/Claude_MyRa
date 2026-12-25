# Deployment and accounts

Everything runs on managed services: nothing is run on servers by hand. Three environments: **development** (local), **staging** and **production**. Each has its own Supabase project, Cloud Run services, Vercel project and EAS update channel.

> **Current plan (2026-12-22):** everything runs locally and free first; cloud accounts are added one at a time later. See [COST-PLAN.md](COST-PLAN.md). The setup below is for when that time comes.

## Decisions (owner review, 2026-12-11)

| Question | Decision |
|---|---|
| Q1 How source adapters write | They call the same domain write layer the API uses, inside the worker. The write layer does the validation, audit and idempotency, so there is no second write path. ESLint and database grants enforce this. Switching to real HTTP calls later is a configuration change. |
| Q2 Queue | Postgres tables (`worker_task`, and `notification` rows for delivery), claimed with `FOR UPDATE SKIP LOCKED`: work is created in the same transaction as the change that causes it, any number of workers share it, and the console shows it. Replaced pg-boss in Phase 2. |
| Q3 Hosting | Supabase (Postgres, Auth, Storage) in a US East region · Google Cloud Run in `us-east4` for the API and worker · Vercel for the admin console · EAS for mobile builds and over-the-air updates. EU data residency is left open until the EU launch. |
| Q4 Name and domain | App name **MERA**, bundle id `app.mera.mobile` (changeable until the first store submission). No domain yet: every URL and email address comes from environment variables. Until a domain exists, use the default `*.run.app` and `*.vercel.app` hosts, and Postmark's inbound address for email import. |
| Q5 Prices and trial | Prices and trial length are rows in **Plans and prices** in the admin console (placeholders seeded at 0). The `trial.all_features` app setting is **on**, so every household gets Premium features during testing. Turn it off in the console when billing starts. |
| Q8 Email import | Forwarding to a personal import address first. Gmail and Outlook connections come after Google's and Microsoft's app verification. |
| Countries | US only is enabled. CA, GB, AU, NZ and IN exist in `country_config` but are disabled, and non-US recall sources are left for Phase 5. |

## Accounts the owner needs to create

| Service | Needed for | When |
|---|---|---|
| GitHub (this repo) | Code, CI | Now |
| Supabase (2 projects: `mera-staging`, `mera-prod`) | Database, sign-in, file storage | Phase 1 staging deploy |
| Google Cloud (1 project per environment, billing on) | Cloud Run API and worker, Secret Manager | Phase 1 staging deploy |
| Vercel | Admin console | Phase 1 staging deploy |
| Expo (EAS) | Mobile builds, updates, push | Phase 1 device builds |
| Apple Developer Program | iOS builds, Sign in with Apple, push (APNs) | Before the first iOS device build |
| Google Play Console + Firebase project | Android builds, push (FCM) | Before the first Android device build |
| Sentry | Error tracking | Phase 2 |
| Postmark | Alert emails, email import | Phase 2 |
| Twilio | SMS alerts, phone sign-in | Phase 4 |
| RevenueCat + Stripe | Subscriptions | Phase 4 |
| Anthropic API | Receipt, email and recall-page extraction | Phase 3 |

Secrets (database URLs, JWT secrets, provider keys) live in Google Secret Manager, Vercel and EAS secrets. They are never committed and never stored in `app_setting`.

## Staging and production (first-time setup)

1. **Supabase**: create the project in a US East region. Then the sign-in the app and console use (the same screens as on a test PC):
   - Authentication → Providers → **Email**: on, with "Confirm email" on. Password length at least the `auth.password_min_length` setting (8).
   - **Google**: in Google Cloud → APIs & Services → Credentials, create an OAuth client (Web application) with the redirect address Supabase shows (`https://<project>.supabase.co/auth/v1/callback`); paste its client id and secret into Supabase → Providers → Google.
   - **Microsoft**: in Microsoft Entra → App registrations, register an app for "Accounts in any organizational directory and personal Microsoft accounts", add the same Supabase callback as a Web redirect, create a client secret; paste the application id, the secret and the URL `https://login.microsoftonline.com/common` into Supabase → Providers → **Azure**. Ask for the `email` scope (the app already does).
   - Authentication → URL Configuration: Site URL = the website's address; add to the redirect list `https://<site>/app/**`, `https://<console>/**` and `mera://**` (the phone app).
   - Authentication → Multi-factor: turn on TOTP. Staff enrol an authenticator app; the console asks for its code (setting `admin.require_mfa`).
   - Authentication → Emails: put MERA's wording in the "Reset password" and "Confirm signup" templates; use the email service (Postmark) as custom SMTP so they come from MERA's domain.
   - Phone sign-in and Apple come later (Phase 4 and the first iOS build).
   - Never set `APP_ENV=development` on staging or production: the local sign-in for test PCs is refused everywhere else, and its tables stay empty.
2. **Schema**: from CI or a laptop, link the project and push the migrations (`supabase link`, then `supabase db push`), then run `supabase/seed.sql` once in the SQL editor. Do **not** use the local shim.
3. **API and worker** (Cloud Run, `us-east4`): build the root `Dockerfile` once and deploy two services from it.
   - `mera-api`: default command. Environment: `APP_ENV`, `DATABASE_URL` (Supabase pooled connection string), `SUPABASE_URL`, `CORS_ORIGINS`, `PUBLIC_API_URL`.
   - `mera-worker`: command `node --import tsx apps/worker/src/main.ts`, minimum 1 instance, CPU always allocated. Environment: `DATABASE_URL` (Supabase session pooler or direct connection); optional `SMTP_URL`, `EXPO_ACCESS_TOKEN`, `OPENFDA_API_KEY`.
4. **Admin console** (Vercel): root `apps/admin`. Environment: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_ALLOW_DEV_TOKEN=false`.
5. **First admin**: sign in to the console once with Supabase, enrol an authenticator app, then grant the role from a machine with database access (after that, manufacturer people are added in the console under Organisations and people → **People**):

   ```bash
   DATABASE_URL=... pnpm --filter @mera/api grant-staff <your-user-id> super_admin
   ```

6. **Mobile**: `eas init`, then `eas build --profile preview --platform all` (staging) with `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` set as EAS environment variables for that profile.

7. **Website and browser app** (Vercel, second project): root `apps/web`; build command `pnpm build:webapp:production && pnpm --filter @mera/web build` with `MERA_API_URL` (the API's public address), `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` set, so the app is built into the site at `/app`. Optional `MERA_PUBLIC_API_URL` if the site reaches the API at an internal address. Add the site's domain to the API's `CORS_ORIGINS`. Do **not** set `MERA_PUBLIC_SHOW_TEST` there. Point the domain at it. Then, in the console → Settings → `public_site`: `base_url` = the domain (`https://…`, no trailing slash). Check a product page and `/sitemap.xml` on the real domain.
8. **Launch day for the website**:
   - store links: set `app_store_url`, `play_store_url` and `ios_app_id` (the digits in the App Store link) in `public_site`;
   - app links: set `APPLE_APP_IDS` (team id + `.app.mera.mobile`) and `ANDROID_CERT_SHA256` (from Play Console → App signing) on the website; add `ios.associatedDomains: ["applinks:<domain>"]` and an Android `intentFilters` entry for `https://<domain>/products` (autoVerify) to `apps/mobile/app.json`, then build the app;
   - set `public_site.indexing` to **true** (pages switch from noindex within a minute);
   - add the domain to Google Search Console and Bing Webmaster Tools and submit `https://<domain>/sitemap.xml`; check one product page with Google's Rich Results Test.

Deploys after that are automatic from `master` once the CI deploy job is added (Phase 1 exit item, after the accounts above exist).
