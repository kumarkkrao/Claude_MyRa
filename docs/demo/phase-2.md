# Phase 2 demo: alert pipeline and test harness

What this phase delivers:
- **In the app:** sign in; add an item from a form built from configuration (catalogue search, or brand, name and barcode); add an item from a recall link; the items list; item detail with the recall match score and why; a bell inbox; and a debug screen with **Send me a test alert**.
- **Behind it:** three US recall sources (openFDA food enforcement, CPSC, NHTSA), each turned into one recall format. Matching runs both ways with confidence scores (exact, likely, possible, not affected). The expiry reminder job and in-app, push and email alerts run through a worker that keeps its queue in Postgres.
- **Test tools in the console:** simulate a recall, replay a real one, move a test household's clock, fast schedules with **Run now**, a channel test, a latency report, and the deliveries list with the email outbox.

Everything runs free on one PC. Email is not sent: every email lands in the console's outbox, unless `SMTP_URL` is set. Push needs a free Expo project id (step 8). Real recall sources stay off until you enable them (step 6).

Setup on Windows: `.\scripts\windows\start.ps1`. It now opens four windows: server, **worker**, admin and phone app. The worker checks recall sources, sends push and email, and sends reminders. Without it, alerts for items you add still appear in the app, but simulated recalls, email and push wait until it runs.

Test accounts: any email ending in `@example.test` is a test account. Simulated and replayed recalls only ever reach test accounts. The phone's `me@example.test` is one.

## 1. Add an item and see it in the list

1. In the app: **Add** tab → **Food → Packaged food**.
2. Brand `Acme Foods`, product name `Creamy Peanut Butter`, barcode `036000291476`. Leave the expiry date empty and tap **Save**.
3. The item opens. Its expiry date is filled in and marked *estimated*, from the category's typical shelf life, and its reminders are listed.
4. Go back: **My items** shows it with its next reminder.

## 2. Simulate a recall and get the alert (the 2-minute exit test)

1. Console → **Test tools → Simulate a recall**. Brand `Acme Foods`, name `Creamy Peanut Butter`, barcode `036000291476`, lots `4123A, 4124A`. Tap **Publish simulated recall**.
2. Within a few seconds the bell 🔔 at the top right shows **1**. Pull down on My items to refresh: the item shows **Probably recalled**.
3. Open the item: the recall, **Match 94/100**, *Why: identifier matches; add the lot number to confirm*, the hazard, what to do and a link to the notice.
4. Console → **Deliveries**: the in-app alert is *sent*; the email is in the outbox (click it to read it); push is *suppressed (no registered device)* until step 8.
5. Console → **Latency**: *Run requested → push/in-app* shows the time taken (target: under 2 minutes; locally it is a few seconds).

## 3. Confirm with the lot number

1. On the item, type lot `4124 a` (spaces and case don't matter) and tap **Save and check again**.
2. The match becomes **Recalled, 100/100** and a second alert arrives (*Your product is recalled*).
3. Try another item with lot `9999`: the same recall shows as *Checked: not affected*, and no alert is sent.
4. **Not mine** on a match hides it, and that match never alerts again.

## 4. Same recall twice: one alert

Publish the same simulated recall again: keep the generated JSON and its `sourceReference`. In Sources and runs the run shows 1 fetched, 0 new, and no new alert arrives. Change the lot list and publish again with the same `sourceReference`: that is a new revision of the recall, and affected items get an "updated" alert.

## 5. Add from a recall page (the 60-second exit test)

1. Console → **Recalls**: open the simulated recall and copy its notice link (`https://example.test/recall`). Or use a real recall once step 6 has run.
2. App → **Add** tab → **From a recall**, paste the link (or type a recall number such as `H-0289-2027`), **Find recall**, tap the product you have, choose **Food → Packaged food**, **Save**. Record first, show second: the app shows nothing about the recall until the product is in My items.
3. The item opens already flagged, and each label explains itself (for example, *Probably recalled* says MERA doesn't know the lot number yet). A dialog says it matches a recall, and the bell has the alert. Console → **Latency**, *Item saved → in-app alert*: well under 60 seconds (it happens while saving).

## 6. Real US recalls

1. Console → **Configuration → Source settings** (recall sources). Edit `us.openfda.food`, then `us.cpsc`, and set `"is_enabled": true`.
2. **Sources and runs → Run now** on each. The run shows how many records were fetched and how many recalls are new. The first run looks back 30 days (`initial_days` in the source's `config`).
3. **Recalls** lists them, with products, barcodes and lot ranges as read from the notices.
4. Vehicles: enable `us.nhtsa`. Add a car in the app (**Vehicles → Cars**, make `Honda`, model `Accord`, year `2020`). Saving looks that vehicle up at once; any open NHTSA recall for it appears on the car within seconds.
5. **Replay**: Test tools → **Replay a real recall** lists the records received. Add one of the products to your test account first, then **Replay**: the real recall goes through the pipeline as a test recall and alerts only test accounts.

## 7. Schedules, failures and health

1. **Configuration → App settings → `recall.run.cron`**: set `"* * * * *"` (every minute). Every enabled source then runs every minute (watch Sources and runs). Set it back to `"0 4 * * *"` when done.
2. A failing source (for example, no internet) marks its run *failed*, counts errors in a row, and raises an **Admin alert**. The next good run records recovery. A source with no successful run for longer than `expected_max_quiet_hours` also raises an alert.

## 8. Push on the phone (free)

1. Create a free account at expo.dev and run `npx eas init` in `apps/mobile` once (it prints a project id), or create a project on the website and copy its id.
2. Add `$env:MERA_EAS_PROJECT_ID = '<id>'` to `local-settings.ps1`, then restart with the start script.
3. App → **☰ → Notification settings → Turn on push**, and allow notifications. It then shows *This device gets push notifications*.
4. **Send me a test alert**: push, in-app and email arrive. Tapping a recall push opens the item.
   - iPhone: works in Expo Go.
   - Android: Expo Go cannot receive push since SDK 53. The app says so, and in-app and email still work. Push on Android needs a free development build (Phase 2 device build, see DEPLOYMENT.md).
5. Console → **Deliveries**: push turns *delivered* a minute or so later, when Expo's receipt arrives. **Latency** shows *push sent → delivered*.

## 9. Expiry reminders with the clock override

1. Add **Food → Dairy**, `Milk`, with an expiry date 10 days from today. Dairy reminds 3 days and 1 day before.
2. Console → **Test tools → Clock override**: your test household shows *Its today*. Enter `7` and tap **Move**.
3. Within seconds the bell 🔔 at the top right shows *Expiring in 3 days: Milk*. Several items expiring on the same day arrive as one grouped message. **Reset** puts the clock back.
4. Clocks move only for test households; real households always use the real date in their own time zone.

## 10. Channel test

Test tools → **Channel test**: enter a test account and choose channels. Each channel's result is shown. SMS reports *not available yet* (Phase 4).

## Exit criteria and where they are checked

| Criterion | Automated test | Manual check |
|---|---|---|
| Item added from a real recall alerts in under 60 s | `apps/api/test/items.test.ts` (add from a recall link → exact match before the response) | step 5 |
| With a 1-minute schedule, a simulated recall reaches push in under 2 minutes | `apps/worker/test/worker.test.ts` (run → push sent, checked by the latency report) | steps 2, 7, 8 |
| Same recall twice → one alert | `packages/domain/test/pipeline.test.ts` | step 4 |
| Lot outside the range → not affected, no alert | `packages/domain/test/pipeline.test.ts` | step 3 |
| Test recalls never reach real users | `packages/domain/test/pipeline.test.ts`, `apps/worker/test/worker.test.ts` (replay) | step 6 |
