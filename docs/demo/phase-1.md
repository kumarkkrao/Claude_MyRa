# Phase 1 demo: Foundations

What this phase delivers: the database schema for the whole product, the configuration system the app is built from, the `can()` entitlement check, the public API, the database-driven scheduler, an admin console shell and a mobile app shell. There are no recalls, items or alerts yet; those come in Phase 2.

Setup: follow [DEVELOPMENT.md](../DEVELOPMENT.md) steps 1–5, or on Windows [TESTING-WINDOWS.md](../TESTING-WINDOWS.md).

## 1. Admin changes the app's forms without a release

1. Open the console at http://localhost:3000 and sign in with an `--aal2` dev token.
2. **Categories → New row**:
   ```json
   { "key": "outdoor", "name": { "en": "Outdoor gear" }, "expiry_date_types": ["expiry"], "default_reminder_offsets": { "expiry": [30, 7] } }
   ```
   Save, and note the new row's `id`.
3. **Picklists → New row**: `{ "key": "helmet_size", "name": { "en": "Helmet size" } }`. Then **Picklist values**: add `s`, `m` and `l` with that `picklist_id`.
4. **Fields → New row**, three times:
   - `{ "key": "safety_standard", "label": { "en": "Safety standard" }, "data_type": "text" }`
   - `{ "key": "helmet_size", "label": { "en": "Size" }, "data_type": "picklist", "picklist_id": "<id>" }`
   - `{ "key": "colour", "label": { "en": "Colour" }, "data_type": "text" }`
5. **Category fields → New row** for each field with the outdoor `category_id`. Set `"is_required": true` on `safety_standard`.
6. In the app, pull the app to the background and back (or restart it). **Preview the add-item form → Outdoor gear** now shows the three fields. Tap **Check details** with the form empty: "Safety standard" is required. Choosing a size shows only S, M and L.
7. Back in the console, add an `xl` picklist value, and edit the `colour` row in Category fields to `{ "is_required": true }`. In the app, XL appears and Colour is now required.
8. **Audit log** shows every change: who made it, when, and the old and new values.

![Category created in the console](../phase-1/2-category-created.png)
![Audit log](../phase-1/3-audit.png)

## 2. Validation the app and API share

Open **Food → Dairy** in the app. Enter an expiry date of 2026-12-01 and a purchase date of 2026-12-05, then tap **Check details**: "Expiry date must be on or after the purchase date". This rule is a row in **Validation rules**, and the API enforces the same rule with the same code.

![Mobile home](../phase-1/m1-home.png)

## 3. Plans, trial and `can()`

- The app's **Account** tab shows the plan (**Free**) and *All features are on during the test period*. **Account → Debug and test tools** lists every feature with yes/no and the reason.
- In **App settings**, edit `trial.all_features` to `{ "enabled": false, "plan_key": "premium" }`. Reopen Account → Debug and test tools: SMS, external lookup, sharing and alternatives switch to "not_in_plan", and products show a limit of 25. Set it back to `true`.
- **Plans and prices** holds prices and trial days per store and period (placeholders at 0 for now).

## 4. The recall schedule changes without a deploy

1. With the worker running, open **App settings → recall.run.cron** and set it to `"*/2 * * * *"`.
2. Within two minutes the worker log shows `schedules fired … recall:test.simulator` on every even minute, and a row is added to `recall_run` for each fire time. (The console's runs and latency screens and the real adapters arrive in Phase 2; Phase 1 runs record "adapter not implemented yet".)
3. Set it back to `"0 4 * * *"`: runs happen at 4:00 AM America/New_York.
4. Entering `"soon"` is rejected with "must be a valid cron expression".

## 5. API-first

- http://localhost:8787/v1/openapi.json lists every endpoint (also saved in `docs/openapi.json`).
- Writes without an `Idempotency-Key` are refused. Repeating a write with the same key returns the stored response with `idempotent-replay: true`.
- The database refuses writes from the `anon` and `authenticated` roles, and ESLint blocks the app and console from importing the database driver.

## Not yet verified on devices

This environment has no iOS simulator or Android emulator. The mobile app is typechecked, bundles for Android and iOS (`expo export`), and was exercised in a phone-sized browser (screenshots above). The owner's device check is: `pnpm dev:mobile`, then open it in Expo Go on an iPhone and an Android phone and repeat sections 1–3.
