# MERA status: built and to do

The one page that says where MERA stands. It is updated with every change that is pushed:
- what is finished moves from **To do** to **Built**;
- anything found along the way is added to **To do**.

The dated history, with the reasons for each decision, is in [PROGRESS.md](../PROGRESS.md). The daily test is in [CHEATSHEET.md](CHEATSHEET.md).

Last updated: 2026-12-26 (one address for the website and the app; fixed the browser-app build on Windows).

Legend: **Done** = built, tested and checked by the owner on the phone or console. **Built** = built and tested here, not yet checked by the owner. **Partly** = some of it works; the rest is listed in To do.

---

## Built

### Phase 1: Foundations (done)
| Area | State |
|---|---|
| Monorepo, strict TypeScript, lint, format, tests, CI (GitHub Actions) | Done |
| Database schema with row-level security; clients cannot write to the database directly | Done |
| Configuration tables (categories, fields, picklists, rules, plans, flags, settings), loaded by the app with no release | Done |
| `can()` entitlement check: plans, limits, flags, all-features trial | Done |
| API `/v1` with OpenAPI ([openapi.json](openapi.json)), idempotency keys, rate limits, staff roles with two-factor | Done |
| Admin console: every configuration table, audit log | Done |
| Sign-in: email code and development tokens | Done (Apple, Google and phone: To do) |
| Windows start script for local testing | Done |

### Phase 2: Alert pipeline and harness (done, except push on the phone)
| Area | State |
|---|---|
| Items: add, edit, remove, used, thrown away, snooze; form built from configuration | Done |
| Matching: barcodes, lots, dates, VIN, model numbers, NDC; exact / likely / possible / not affected, with a score and a reason | Done |
| US sources: openFDA food, CPSC, NHTSA (per vehicle), FDA same-day announcements (RSS) | Done |
| History: FDA food for 2 years, CPSC since 1990; old recalls alert only on an exact match | Done |
| Expiry job with reminders per date type, grouped per day, in each household's time zone | Done |
| Channels: in-app bell (done); email to the console outbox (done; real sending needs `SMTP_URL`); push (built, not yet tried on a phone) | Partly |
| Worker: schedules from the database, retries, admin alerts, quiet-source watchdog | Done |
| Test tools: simulate, replay, clock override, channel test, latency report, deliveries | Done |

### Phase 3: Entry modes and catalogue (in progress)
| Area | State |
|---|---|
| Catalogue search (ignores case, punctuation and typos) | Done |
| Barcode scanning: UPC, EAN, QR, GS1 DataMatrix and GS1-128 (lot and dates in one scan), VIN | Done |
| Add from a recall link or recall number | Done |
| Outside product databases: Open Food Facts family, openFDA NDC, NHTSA vPIC (VIN decoding free for everyone) | Done |
| Duplicates: one way of writing names, "Is yours the same product?", duplicate queue with merge | Done |
| Catalogue CSV import with dry run | Done |
| Forms fit each category: cars named from make, model and year; labels per category; Baby gear and Baby food; same rules at every intake | Done |
| Editing items (Edit details) | Done |
| Label photos: lot, dates, serial, model and barcode read into the add form (server OCR, free) | Built |
| Receipt photos: the products on a receipt to add one by one, with store, date, price and quantity | Built |
| Fill in from photos: one photo per side of the pack until everything is filled (barcodes and GS1 codes decoded from the photo; product from MERA, outside databases or the biggest print) | Built |
| Kept receipts: stored once, linked to each item added from the receipt | Built |
| Private product photos on items, in a carousel; only the item's household sees them; location data removed | Built |
| Order emails: paste one in the app, or forward to your own import address (forwarding needs a mail service); products listed to add one by one | Built (forwarding: Partly, no mail service yet) |

### Started early (from later phases)
| Area | Phase | State |
|---|---|---|
| Manufacturer recall API with sandbox and production keys, approved brands, review of the first N | 5 | Done |
| Manufacturer recalls by email (template, approved senders); pasted into the console for now | 5 | Partly: real inbound mail needs a mail service |
| Recall CSV import in the console | 5 | Done |
| Plan product limit with an upgrade prompt | 4 | Done (upgrade itself: To do) |
| Product page in sections: recall cards and photos on top, then **Details / Reviews ★ / Coupons (n)** | – | Built |
| Reviews: stars, title, text, up to 3 photos (`reviews.max_photos`); only people who have the product; one each, editable; reports hide a review at 3 (`reviews.auto_hide_reports`) | 6 | Built |
| Blocking rude text (word list `moderation.blocked_words`, catches disguises like `sh1t`) and explicit photos (open image model on MERA's server; refuse / hold for staff / show, thresholds in `moderation.photo_check`) | 6 | Built |
| Console → Community → **Reviews**: reports, hidden reviews, held photos (approve or reject) | 6 | Built |
| Manufacturer coupons by API (`coupons:write` key scope) and by email; for everyone with the product, for the people one of their recalls affects (replacement), or for a hashed email list; alerts for targeted ones | – | Built (email: pasted into the console until there is a mail service) |
| Coupons in the app: on the product page and ☰ → **My coupons**; full-screen coupon with the code to scan (screen brightened), promo code with Copy, the maker's link, terms, "I used it" | – | Built |
| Console → Manufacturers → **Coupons**: list with counts only, withdraw, email template | – | Built |
| Feedback: ☰ → **Send feedback** (stars, topic, message); conversations with replies; change the rating later | – | Built |
| Console → Community → **Feedback**: reply (the person is alerted), reply and resolve, average first rating vs rating now | – | Built |
| Public website `apps/web` (port 3001): home page with how it works and questions and answers; a page per reviewed product at `/products/<brand-name>-<id>` with rating, reviews, photos. **No recall status** (owner decision). Search-engine and AI-ready: built on the server, canonical address, structured data (Product, AggregateRating, Review, BreadcrumbList, FAQPage, Organization), sitemap, robots, `llms.txt` | 7 | Built |
| **One address for website and app**: public pages at `/`, the full app in the browser at `/app` (same screens as the phone, built from the same code). Signed-in people opening `/` go straight to My items; signing out returns to the public pages. Sign up / Sign in buttons on every public page | 7 | Built |
| Browse and search reviewed products: `/categories` and `/categories/<category>/<sub>` (best rated first), search by words or barcode (`/search`, never indexed); home shows categories and top rated | 7 | Built |
| Product pages for a signed-in owner (in their own browser only): **In your items** with their item's recall and expiry status and a link into the app, or **Add to My items**; visitors and search engines never get it | 7 | Built |
| Phones: "Get the app" bar (dismissible) once store links are set; Safari's own banner with `public_site.ios_app_id`; app links open product addresses in the installed app (switched on at launch) | 7 | Built (waits for the store apps) |
| Launch switch `public_site.indexing` (off now: every page says noindex and robots.txt blocks crawlers); takes effect within a minute | 7 | Built |
| Reviewer names on the web "Kumar T."; the review editor tells people reviews are public and how they are shown; privacy page says so | – | Built |
| App: **Share reviews** (the public link, once the site has the page); in-app screen for product links (`/products/...`) with "I have this: add it to My items", ready for app links at launch | – | Built |
| **Sign-in and sign-up** in the app (phone and browser): email and password, **Remember me** (browser; phones stay signed in), **Forgot password** with a one-time link, **Continue with Google / Microsoft**, show/hide password, lockout after 5 wrong passwords (all in the `auth` app setting). On a test PC a built-in local sign-in stands in for the real service, clearly marked, so many test users can be made; live servers use Supabase Auth with the same screens | 1 | Built (live: needs the Supabase project and the Google and Microsoft apps, see DEPLOYMENT) |
| **One console sign-in for staff and manufacturers**, menus by role: Super Admin and MERA Admin get the admin menus after a second step (authenticator code; a test code on screen on a test PC); manufacturers get a portal with **Recalls** (form or CSV, test or live, households alerted as a count), **Coupons** and **Reviews** of their brands; others are told they have no access | 5 | Built |
| Staff give manufacturer people portal access by email (Organisations and people → **People**); test accounts of every kind made by the start script (password `Mera-test-1`) | – | Built |

---

## To do

### App look (built 2026-12-24)
| Area | State |
|---|---|
| Header on every tab: ☰ menu (top left), MERA, 🔔 alerts with the unread count (top right) | Done |
| Footer: My items, Expiring, Scan (opens the camera at once), Add | Done |
| My items: greeting, a red or yellow banner when something is recalled or to check, search, one filter button (a panel with every filter and its count, and used items on or off), the active filter as a chip with ×; cards with category icons; two columns on a tablet or wide browser | Done |
| Expiring: dated items grouped Expired / This week / This month / Later, with "in N days" | Done |
| Add tab: Scan, Type it or take photos, Receipt photo, Order email, From a recall, then the category list | Done |
| ☰ menu (slides in from the left): profile card, Profile (name, country, time zone, language), household and plan (read only until Phase 4), notification settings, How MERA works, Privacy, About, Debug (test accounts and dev builds only), Sign out with a confirmation | Done |
| Notification settings: push and email per kind of alert, saved per person and used when alerts are sent; push status and a test alert for this phone | Done |
| A "browse all recalls" tab | Not built, by owner decision (2026-12-24): recalls show only for items in My items (decision Q14) |
| Account deletion and data export | To do (before launch; the spec requires both) |
| Dark mode | To do |

### Phase 3 (now)
1. **Owner check of 3.4, 3.5, the new look, reviews, coupons, feedback, the website and sign-in** on the phone, browser and console (Cheat sheet steps 13a–13m). Coupons need a new sandbox key: older keys lack the `coupons:write` scope.
1a. **Extend the blocked word list** (`moderation.blocked_words`) before launch: it is a short English starter list. Other languages need their own words.
2. **Phase 3 run-through** with [docs/demo/phase-3.md](demo/phase-3.md) once 1 is done.
3. **Development build for the phone.** Needed for push on Android: Expo Go cannot receive push there.
4. **Inbound mail service** on MERA's own domain, so forwarded order emails and manufacturer recall emails arrive by themselves (owner to choose; see COST-PLAN).

### Phase 4: Households, plans and SMS
1. Households with roles, invitations, each member's own channel choices.
2. Subscriptions: RevenueCat (app stores) and Stripe (web); upgrade takes effect at once.
3. SMS with phone verification (Twilio).
4. Notification preferences and quiet hours.
5. Sign-in with Apple, Google and phone.

### Phase 5: Global sources
1. Adapters for Canada, the EU, the UK, Australia and New Zealand.
2. Country settings.
3. App and templates translated.
4. LLM-assisted reading of manufacturer and news pages.
5. Developer portal for manufacturers.

### Phase 6: Community
1. Reports and votes.
2. Community score.
3. Moderation queue.
4. Credits.
5. Abuse controls.

### Phase 7: Premium extras and launch
1. Suggested alternatives.
2. Analytics without personal data.
3. Accessibility review (WCAG 2.2 AA).
4. Store listings and privacy labels.
5. Staged rollout.

### Improvements found along the way
| Item | Why |
|---|---|
| Tires: add the DOT code (moulded on the tire) as a field and match on it | Tire recalls are issued by DOT code, not barcode |
| Link an FDA same-day announcement to the later full FDA record | Today they are two recalls, so a user can get two alerts |
| Read FDA dates without a year ("Best by 3/25") | Those recalls match by barcode or name only |
| NHTSA: car seats, tires and equipment | Only vehicles users own are searched now |
| USDA FSIS source | Built, off: USDA refuses automated requests (owner decision: no outreach for now) |
| Inbound email service on MERA's own domain | For manufacturers' recall emails and forwarded order emails to arrive by themselves |
| Gmail and Outlook read-only connections for order emails | Need Google's restricted-scope verification with a paid security assessment, and Microsoft's review; forwarding does the same for free |
| Order emails: better names from shop abbreviations and links to product pages | The optional AI reading adapter would help here too |
| Shared rate-limit store | Limits are per server today; fine until there is more than one |
| Console: forms per table instead of JSON | Easier editing |
| Read photos on the phone (ML Kit / Apple Vision) in a development build | Faster and works offline; the server reading stays as the fallback |
| Optional AI reading of receipts (an adapter, off until a key is set) | Better names from shop abbreviations ("PNT BTR CRMY"); costs money per receipt |
| OCR languages for other countries | Each language is an npm package (`@tesseract.js-data/<code>`) plus its keywords in `ocr.label_keywords`; Phase 5 |
| Manufacturer API-key test failed once when every test ran in parallel (passes alone and on rerun) | Find the timing it depends on |
| Cloud photo storage (Supabase Storage or S3) | Photos are in a local folder today; needed before staging |
| Photos in data export and account deletion | Part of the launch tasks below |
| Read the barcode on the phone itself from the photo (development build) | Server decoding works today |

### Owner to-dos
- Before launch, for the website: buy the domain, then in the console set `public_site` (`base_url`, the store links, and `indexing` to true on launch day), and follow "Public website" in [DEPLOYMENT.md](DEPLOYMENT.md).
- **Revoke the manufacturer API key that was pasted in chat** (console → Manufacturers → the organisation → Keys → Revoke), then issue a new one.
- Read the terms pages of openFDA, CPSC and NHTSA once (links in [SOURCES.md](../SOURCES.md)).
- Free Expo account and project id, for push (Phase 2 demo step 8).
- Later, one at a time ([COST-PLAN.md](COST-PLAN.md)): cloud hosting for staging, a sending email service, Twilio, Apple and Google developer accounts.

### Not yet done for launch (non-functional)
- Staging deployment. Every acceptance check must pass there, on both iOS and Android.
- Offline use with sync.
- Data export and account deletion.
- Retention settings for receipts and emails.
- Error tracking.
- OWASP Mobile review.
- Load test at scale.

---

## Acceptance criteria (from the build spec)

| # | Check | State |
|---|---|---|
| 1 | Admin adds a category with 3 fields (one required, one picklist); app shows it with no release | Done |
| 2 | Admin adds a picklist value and makes a field required; app enforces both | Done |
| 3 | Product in a current FDA recall, by scan or recall link, alerts on push and in the bell within 60 s | Partly: bell done; push not yet on a phone |
| 4 | Recall run at 4:00 AM Eastern by default; every 2 minutes from the console with no deploy | Done |
| 5 | Simulated recall at a 1-minute schedule reaches push in under 2 minutes; latency report shows every timestamp | Partly: in-app and email done; push not yet on a phone |
| 6 | Test manufacturer posts a recall through the API sandbox; matched and alerted | Done (Step 16) |
| 7 | App, console and source adapters write only through the public API | Done |
| 8 | No lot → likely; lot in range → exact; lot outside → not affected | Done |
| 9 | "PEANUT butter", "peanut-butter" and a misspelling find the same product | Done |
| 10 | Product from the outside UPC database is saved; a second user finds it without a lookup | Done |
| 11 | Deleting an item hides it for that household only; the product remains | Done |
| 12 | Clock moved forward: reminders at each offset, grouped by date | Done |
| 13 | Free household hits the limit and sees an upgrade prompt; SMS and sharing blocked; sandbox upgrade works at once | Partly: limit and prompt done; upgrade, SMS and sharing in Phase 4 |
| 14 | Household members get alerts by their own channel choices | To do (Phase 4) |
| 15 | Community report passes the threshold, alerts owners as community reported, credits the reporter | To do (Phase 6) |
| 16 | A failing source raises an admin alert and does not delay others | Done |
| 17 | The same recall twice gives one alert per item | Done |
| — | All of the above in staging on iOS and Android | To do |
