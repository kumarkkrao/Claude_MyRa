# PROGRESS

Dated history of the build. The current summary of built and to-do is [docs/STATUS.md](docs/STATUS.md); the daily test is [docs/CHEATSHEET.md](docs/CHEATSHEET.md).

## Current phase: 3 — Entry modes and catalogue (in progress)

### Phase 3 done so far
- **3.1 Scanning** (owner checked on the phone, Step 13): camera scan screen with a typed-code fallback; UPC, EAN, UPC-E, QR, GS1 DataMatrix and GS1-128, Code 39 (VIN). One GS1 scan fills GTIN, lot, expiry, best before, manufacture date, serial and the US drug code (NDC). A code is accepted only after two identical reads (a misread once stored a different valid barcode). `GET /v1/catalog/lookup`. Items added this way record entry mode `barcode`.
- **Add form**: shared product vs "Your details" (only the household sees them); dates type their own dashes; the missing required fields are named under Save.
- **3.2 Outside product databases**: Open Food Facts family, openFDA NDC and NHTSA vPIC, asked when MERA does not know a code (premium / trial). Cached per code, only the code is sent, the user confirms before saving. See SOURCES.md.

- **Owner feedback (2026-12-23)**: the product name is written MERA everywhere people see it (code identifiers such as `@mera/...` and `mera.test` stay lower case). Category pickers make the sub-category the choice (its fields, like a car's VIN, depend on it); a scanned VIN or drug code picks its category; the category path shows on My items and the item page; an (i) beside key fields explains where to find the value (`attribute_definition.find_guide`, editable in the console).

- **3.3 Catalogue clean-up** (console → Catalogue): every new product (user-added or imported) is checked for likely duplicates: similar brand and name in the same main category with no conflicting barcode, model number, drug code or VIN, or a shared identifier. Pairs go to the duplicate queue; nothing merges by itself. Merge keeps both records (the merged one points at the survivor), moves identifiers and users' items, and re-matches those items against recalls. Products page: search, edit, mark verified, deactivate (never delete); all changes audited. Verified products rank first in app search (`catalog.quality_rank`). CSV import with a dry run that shows exactly what would happen; barcodes must pass their check digit. Settings `catalog.dedupe`, `catalog.import.max_rows`. The unused `external_lookup_cache` table was dropped (`product_lookup` replaces it).

- **Fewer duplicates to review** (owner request 2026-12-23): one way of writing names (ALL CAPS or all lower case becomes Title Case, sizes as "16 oz"), applied to users' entries, imports and outside databases; the app asks "MERA already has X. Is yours the same product?" before saving a new product without a barcode that looks like an existing one; a queued pair closes itself once the two products get different barcodes or model numbers. Products are told apart by their codes; names only matter for products without one.

- **Manufacturer recall posting** (owner request 2026-12-23; owner test Step 16 passed: item on the phone, recall posted with an API key, alert received): console → Manufacturers. Staff add and verify an organisation, approve its brands and the email addresses it may send from, and issue API keys (shown once, stored as a hash; sandbox keys reach only test accounts). Recalls arrive by `POST /v1/partner/recalls` or by email in the template (docs/MANUFACTURERS.md); each organisation has its own source with trust `verified_manufacturer`, matched immediately. A brand the organisation is not approved for is refused; the first N recalls can be held for review; every submission is kept. Email needs an inbound mail service on MERA's own domain (not chosen yet); until then staff can paste an email in the console, with the same checks. `scripts/windows/post-recall.ps1` posts a test recall with a key.
- **Recall CSV import** (console → Pipeline → Import recalls): one row per affected product; dry run first; recalls are matched and alerted at once (source `admin.import`).

- **Forms fit each category** (owner review 2026-12-24; owner test Step 17 passed on the phone: Odyssey added by VIN only, recalls shown, edited, removed):
  - Cars are named from make, model and year (`category.product_identity`, editable in the console); no brand or name boxes. Two people with the same car share one product; the VIN stays on each person's own item.
  - A VIN typed in full fills make, model and year at once (NHTSA vPIC, free for every plan: `"free": true` on the provider in `catalog.lookup`); the server does the same when an item arrives with only a VIN. Make is now free text: the five-make list sent every other make to "Other", which could never be looked up. Make, model and year are required for cars (NHTSA looks recalls up by them); the VIN is optional.
  - A car's recall card says to check the VIN on NHTSA's site (`recall.vin_check_url`, per country) instead of asking for a lot number; the lot box shows only where the category has a lot field.
  - Items can be edited (item page → Edit details): the same form, with what changed sent; a typo in the product name moves the item to the right product; a car's new year does so by itself.
  - Labels and examples for brand and name per category (tires: "Tire line"; medicine: "as on the box"; and others).
  - New sub-categories Baby gear (model number required; no expiry, lot or opened dates) and Baby food.
  - Intake points follow the same rules: a barcode is refused for a category without one (app, API and catalogue CSV), a VIN never goes on the shared product, recall imports and manufacturer posts must name categories that exist.

- **3.4 Label and receipt photos** (2026-12-24; not yet checked by the owner):
  - **Where photos are read:** on MERA's own server with Tesseract (free and open source; `packages/ocr`). That works in Expo Go today; on-device reading needs a development build. The photo is dropped after reading and never stored. The endpoints also take text, so on-device reading can plug in later.
  - **Label photo:** add form → **Read the label** → take or choose a photo (cropping is offered). Fills the empty fields the category has: lot, expiry, best before, manufacture date, serial, model, NDC, VIN, and the barcode (which also picks the known product). The person checks them before saving. The words before each code ("LOT", "BEST BY", "EXP", "S/N"…) are the setting `ocr.label_keywords`, per language. Dates follow the country's date format, and "03/2027" means the end of the month for use-by dates.
  - **Receipt photo:** My items → **Add from a receipt photo** → a list of the products on it, each with quantity and price, and the catalogue product MERA thinks it is (by printed barcode, else by a similar name, `import.receipt.match_min`). Tapping a line opens the add form with the store, date, unit price and quantity filled in; added lines are ticked. Lines with total, tax, payment and similar words are left out (`import.receipt.skip_words`).
  - **Retention:** the receipt's text is kept for `retention.receipt_days` (30), then an hourly worker task clears it; the lines stay. Limits and the language are in the setting `ocr` (photo size, workers, timeout; `enabled: false` turns photos off). Plans: `import.label` and `import.receipt` (both on for Free and Premium).
  - **Checked:** tests read real images (a clean label, a tilted and blurred photo of it, a receipt) in under a second each; in a phone-sized browser, a receipt photo became four lines and its quantity, date, store and price landed on the item; a label photo filled the lot and best-before date.

- **Pack photos, kept receipts and private product photos** (owner request 2026-12-24; not yet checked by the owner):
  - **Fill in from photos** (top of the add form): a checklist of what MERA needs for this category (product, barcode, lot, dates, serial, model, VIN; required first), each ✓ with its value or ○. Each photo of another side of the pack fills what is still empty and says what is missing ("turn the pack and take another photo").
  - Each photo is now also searched for **barcodes and 2D codes** (zxing, open source, runs on MERA's server; no download at run time). A GS1 DataMatrix gives the barcode, lot and dates in one go. The barcode finds the product in MERA, else in the outside databases (Phase 3.2); a VIN gives make, model and year. With no code, the **biggest print** is offered as the brand and name ("only a guess", the person taps Use this).
  - **Keep these photos with my item** (on by default once a photo is taken): after saving, the photos are added to the item.
  - **Item page:** photos in a swipeable carousel with dots; tap for full screen; Add a photo, Add the receipt, Remove. A kept receipt shows under Receipt.
  - **Receipts:** "Keep the receipt with the products I add" (on by default, setting `media.keep_receipt_default`). The receipt is stored once and linked to every item added from it; it is deleted when the last item lets go of it, or after `retention.receipt_days` if nothing was added from it.
  - **Privacy:** photos and kept receipts are visible to the item's household and to no one else, not even in the console. Owner decision 2026-12-24: the whole household, not only the person who added them. Today each person has their own household; once Phase 4 sharing arrives, viewers can look but not add or remove. Files are served only through links signed by the API that work for `media.url_minutes` (60) and name one photo. Photos are stored as JPEG at most 2000 px with all EXIF data removed (including location), plus a small thumbnail.
  - **Storage:** local and free: a `.media` folder at the top of the repository (`MEDIA_DIR` to move it; never committed). A cloud store (Supabase Storage or S3) can replace it later behind the same interface (`packages/media`). Set `MEDIA_URL_SECRET` (16+ characters) so photo links survive an API restart.
  - Settings `media` (photos per item 12, size limits, link minutes); plan feature `item.photos` (Free and Premium). Tables `media_file`; `user_item_photo` and `import_job` link to it.
  - **Checked:** tests (pack photos with a barcode and a GS1 DataMatrix, straight and tilted; privacy, expired and altered links, limits, location data removed, a kept receipt on two items deleted only when both let go). In a phone-sized browser: two photos (front, then back) filled product, barcode, lot and both dates; the item page showed the photo; a kept receipt showed on the item added from it. Fixed on the way: an amount with a unit (price) showed as "[object Object]" on the item page; "Remove item" now asks on the web too.

- **Shared with the household** (owner decision 2026-12-24): item photos and kept receipts are visible to the item's household; viewers only look.

- **3.5 Order emails** (2026-12-24; not yet checked by the owner):
  - My items → **Add from an order email**. Each person has their own import address (`<12 characters>@in.mera.test`, setting `import.email.domain`), with **Copy or share** and **New address** (the old one stops working at once). Forwarding works once MERA has a mail service on its own domain: the service posts each email to the same hook as manufacturer recall emails (`/webhooks/inbound-email`), and mail for an import address goes to the order reader. Until then, **Paste an order email** works.
  - The reader takes the products from the schema.org order markup many shops include for mail apps (with barcodes when given), else from the text: "Qty: 2" lines, order tables and "2 x Name" lines. It also reads the shop (the original sender of a forwarded email, or "order from …"), the order number and the date. Totals, tax, shipping and payment lines are left out (`import.email.skip_words`).
  - **Only order messages are read** (`import.email.order_words`); anything else, mail to an unknown address and mail over `max_per_day` is dropped without being stored. A forwarded order gives an in-app notice and push ("Your Brightmart order: 2 products to add"), which opens the order.
  - Each order opens the same list as a receipt: each product with the catalogue match, shop, date, unit price and quantity filled into the add form; added lines are ticked; items record entry mode `email`. The email's text is cleared after `retention.email_days` (30); the lines stay. Order emails are visible to the household.
  - **Gmail / Outlook connections** are not built: reading Gmail needs Google's restricted-scope verification and a paid security assessment (and Microsoft has its own review). Forwarding gives the same result for free. Kept in To do.
  - **Checked:** tests with five sample emails (schema.org markup, a forwarded email with "Qty" lines, an HTML table, "2 x" lines, a newsletter that is not an order), the forwarding hook (notice sent, unknown and old addresses dropped, other mail still goes to the recall path), privacy and retention. In a phone-sized browser: a pasted email gave three products; one added; the order list showed "1 of 3 products added".

### App redesign: tab bar and Account menu (2026-12-24)

- The app now looks like a phone app: a **tab bar** along the bottom (My items, Add, Alerts with a red unread count, Account), a new colour scheme with white cards on a soft grey background, icons throughout (`@expo/vector-icons`, part of Expo, no native build needed), and layouts that centre on a tablet or browser and show two columns of items there.
- **My items**: greeting, three numbers (Recalled, To check, Expiring soon) that filter when tapped, search, filter chips, and cards with the category's icon (from the `category.icon` column).
- **Add** tab: every way to add an item as tiles, then the category list (also restyled with icons).
- **Alerts** tab: icon and colour by kind, unread marked with a coloured edge.
- **Account** tab: profile card with initials and plan; Profile (name, country, time zone, language); Household and Plan (read only until Phase 4); **Notification settings**; How MERA works; Privacy and your data; About; Debug (test accounts and dev builds); Sign out with a confirmation.
- **Notification settings** are real: `GET`/`PUT /v1/me/notification-preferences` keep push and email on or off per kind of alert (`recall.exact`, `recall.likely`, `recall.possible`, `expiry.reminder`, `import.email`), and the sender already honours them. The inbox is always on. Test: `apps/api/test/preferences.test.ts`.
- Item page: header card with icon, icon buttons, Remove item in red, details as label/value rows, reminders as a list, match cards with a coloured edge.
- Checked in a browser at phone (390 px) and tablet (1024 px) sizes: all tabs, item page, profile save, a notification switch kept after reload, sign-out confirmation.

### Owner feedback on the new look (2026-12-24)

- **MERA** now shows in the header of every tab. The account menu moved to **☰ at the top left** (it slides in), and Alerts to **🔔 at the top right**, with the unread count.
- My items: the three number boxes and the row of filter chips were replaced by **one filter button** next to the search box. It opens a panel with every filter and its count, plus "Show used and thrown away". The active filter shows as a chip with ×. A one-line banner appears only when something is recalled or needs checking.
- The freed footer places went to **Expiring** (what runs out when) and **Scan** (opens the camera at once). The footer is now My items, Expiring, Scan, Add. A "browse all recalls" tab was not added, because decision Q14 shows recalls only for items already in My items.

### Reviews, coupons and feedback (2026-12-24)

- **Product page** now has recall cards and photos on top, then a switch: **Details | Reviews ★4.0 | Coupons 2**. The badges show before a section is opened.
- **Reviews**: only people whose household has the product can review it (one review each, editable, removable). Stars, optional title and text, up to `reviews.max_photos` (3) photos. A summary shows the average and a bar per star. Names show as "Kumar T." (`reviews.names`). Others can **Report**; at `reviews.auto_hide_reports` (3) reports the review is hidden until staff look.
- **Blocking** (all on MERA's server, all configurable):
  - text: `moderation.blocked_words`, matched after undoing disguises (`sh1t`, `s.h.i.t`, `shiiit`) but only on whole words, so "Scunthorpe", "class", "cocktail", "shiitake" pass. The person sees which word to change.
  - photos: NSFWJS (open model, MIT, bundled; no outside service) scores each photo. Above the `block` thresholds the photo is refused; above `hold` it waits for staff (only the author sees it, marked "Waiting for a check"); otherwise it shows. About 1 s a photo.
  - Console → Community → **Reviews**: needs-a-look queue (reported, hidden, held photos, blurred until opened), approve / reject photos, hide / show reviews. Moderators and config admins act; support and read-only staff look.
- **Coupons**: manufacturers post by API (`POST /v1/partner/coupons`, new key scopes `coupons:write`/`coupons:read`) or by email (a `Coupon:` line; same approved senders as recalls). Audience: everyone with the products (or the whole brand), the people one of the maker's own recalls affects (replacement), or a customer list sent as SHA-256 hashes of email addresses. MERA matches in the database (`coupon_recipients`) and never reports who matched. Targeted people get a `coupon.offer` alert.
  - App: coupons on the product page and in ☰ → **My coupons**; the full-screen view shows the code as a barcode or QR drawn by the API (bwip-js) behind a short-lived link, raises the screen brightness on phones, and has the promo code with **Copy**, the maker's link, terms and **I used it**.
  - Console → Manufacturers → **Coupons**: all coupons with counts (targets, marked used), withdraw, the email template. `scripts/windows/post-coupon.ps1` posts a test coupon.
- **Feedback**: ☰ → **Send feedback** with stars, a topic (`feedback.categories`) and a message. Console → Community → **Feedback** shows conversations, the average first rating and the rating now; staff reply (the person gets a `feedback.reply` alert in the app, by push and email), or reply and resolve. The person can answer and change the rating; the first one is kept.
- Both new alert kinds are in Notification settings. Staff checks use roles (moderator for reviews and coupons, support for feedback).
- Fixed on the way: photo links and coupon-code links now share one signing key across the API (two route files each made their own key when no secret was set, so links from one did not open in the other).
- Checked: 8 new API tests (owners-only reviews, blocked word, explicit / borderline photos with a stand-in screener, too many photos, approval, reports hiding a review, coupon scopes and validation, "all" coupon with a scannable code and a forged link refused, used / updated / withdrawn, hashed email list, recall replacement coupon, email coupon, feedback round trip and ratings). Full suite 239 tests pass; lint, typecheck and formatting clean. In a browser (phone 390 px and tablet 1024 px): the product page sections, a review with a real photo screened by the real model, a blocked word with its message, two coupons, the full-screen coupon, "I used it", My coupons, the menu and sending feedback.

### Public review pages, ready for search engines (2026-12-25)

Owner decisions: no recall status on public pages (people sign in to the app for that, which is how MERA learns what they own); reviewer names show as "Kumar T." and people are told reviews are public; the website itself goes live later, but everything must be ready so nothing is redone at launch.

- **Website** `apps/web` (Next.js, port 3001, `pnpm dev:web`, opened by `start.ps1`). Pages are built on the server from the API (visitors never call the API), which is what search engines and AI answer tools read best.
  - `/`: what MERA is, how it works, questions and answers.
  - `/products/<brand-name>-<id>`: average, bars per star, a plain answer "What do owners think of …?" that AI tools can quote, the reviews with photos, newest first, 50 a page (`public_site.review_page_size`), and "Own this product? Add it to MERA …" with store buttons once the store links are set. A wrong or old name in the address moves (308) to the right one; a merged product moves to the product it was merged into.
  - A product gets a page only when it has at least `public_site.min_reviews` (1) visible review by a real user. Test accounts' reviews and test products never appear. Hidden reviews and held photos never appear. Nothing about the reviewer but "First L." is shown; nothing about recalls, coupons or households.
  - Structured data: Product (brand, barcode, category), AggregateRating, Review with author, BreadcrumbList, FAQPage, Organization, WebSite. Title, description, canonical address and social-sharing tags per page.
  - `robots.txt`, `sitemap.xml` (every product page), `llms.txt` (a plain-text summary for AI tools), app-link files under `/.well-known/` (empty until the app ids are set at launch). Product data from Open Food Facts carries its credit line.
  - **Launch switch** `public_site.indexing` (console → Settings): off now, so every page says `noindex` and robots.txt blocks all crawlers. Checked: turning it on shows `index, follow` and opens robots.txt within a minute; turning it off closes them again.
- **API** (no sign-in, cacheable): `GET /v1/public/site`, `/v1/public/products/{id}`, `/v1/public/products` (sitemap list), `/v1/public/review-photos/{id}`. `GET /v1/products/{id}/reviews` now also returns `public_url` (null until the page exists), `shown_as` and the product's name.
- **App**: the review editor says "Reviews are public … shown as "Kumar T."" (the person's own name); **Share reviews** on the product's reviews once the public page exists; a screen for product links (`/products/...`) so the same address opens the app once app links are switched on; privacy page updated.
- Checked: 4 new API tests (address names, page only after a real review, test reviews never count, contents and nothing private, hidden photos and reviews, merged products, sitemap list). Full suite 243 tests pass; lint, typecheck, formatting clean. The built website checked as a crawler sees it (title, description, canonical, robots, valid structured data, review text escaped, sitemap, robots, llms.txt, photos) and in a browser at phone and desktop sizes; the app's editor notice, Share and link screen in a browser.

### One address for the website and the app (2026-12-26)

Owner request: the website should work like the app (sign in for the core features) while reviews stay public, to bring in sign-ups; one product, in a browser and as a native phone app. Owner chose the common consumer practice (as Amazon, Airbnb, Yelp do): **one address**, routed by who is asking. Decisions, all on the owner's go-ahead: signed-in owners see their own status on product pages; browser users get alerts by email and the in-app inbox (browser notifications later); visitors can browse and search reviewed products.

- **The full app in the browser at `/app`**: the Expo app's web version (same code and screens as the phone), built into the website by `pnpm build:webapp` (`apps/mobile/scripts/export-web.mjs` → `apps/web/public/app`, not committed). `start.ps1` builds it (1–2 minutes; `-NoWebApp` skips). `/app` is set only for this build (`apps/mobile/app.config.js`), so phone builds are unchanged. App addresses are never indexed.
- **Routing**: the app sets a yes/no cookie `mera_signed_in` in the browser (no sign-in data in it). With it, `/` goes to `/app` (My items); `/about` keeps the public home page reachable. Public pages show **Sign in** / **Sign up free**, or **My items** when signed in. Signing out clears it. On the sign-in screen in a browser: "← Browse product reviews on the MERA website".
- **Owners on product pages**: after the page loads, the owner's browser asks the API with their own sign-in for their items of that product (`GET /v1/items?product_id=`) and shows **In your items** (recall match, expiry date, link into the app) or **Add to My items**. The "Own this product? Sign up free" box is for visitors only. Nothing private is in the page itself, so search engines and visitors never see it.
- **Browse and search**: `/categories` (all), `/categories/food/packaged` (best rated first, 24 a page, structured data CollectionPage + ItemList + BreadcrumbList), `/search?q=` (words of the brand or name, or a barcode; noindex). Home page: search box, categories, top rated. Sitemap and `llms.txt` list the categories. API: `GET /v1/public/categories`, `GET /v1/public/browse?category=&q=&page=`.
- **Phones**: a slim, dismissible "Get the app" bar on phone browsers once store links are set; Safari's own banner once `public_site.ios_app_id` is set (migration 20261226000021). App links (already prepared) make the same address open the installed app.
- **Testing on a PC with test accounts**: test accounts' reviews never go public. `start.ps1` sets `MERA_PUBLIC_SHOW_TEST=true`, which the API honours only with `APP_ENV=development`, so your own reviews show on your local website. Staging and production ignore it (tested).
- Checked: 2 new API tests (browse, categories, search by words and barcode, owner's items of a product; the local-only switch is ignored outside development). Full suite 244 tests pass; lint, typecheck, formatting clean. In a browser, end to end: visitor home → Sign up free → app sign-in → signed in → `/` opens My items → product page shows "In your items" → into the item → reload of the deep link works → sign out → `/` is public again; a visitor sees no owner box. The phone dev server still serves the app at its usual address.
- Fixed after the owner's first try on Windows: building the browser app failed with "Cannot find module …\\apps\\expo\\bin\\cli" because `npx` picked the wrong folder in the workspace on Windows. The build script now runs Expo's own command file with Node directly.

### Sign-in, sign-up and the manufacturer portal (2026-12-25)

Owner request: real sign-in and sign-up screens (remember me, forgot password, Google, Microsoft) so the system can be tested as many people: end users, MERA Admin, MERA Super Admin and manufacturers. Owner choices: **local first** (a built-in sign-in on the PC now, the same screens on Supabase Auth later); **two doors** (people use the app, on the phone or at `/app`; staff and manufacturers use the console, one sign-in page there, menus by role); the manufacturer portal has **Recalls, Coupons and Reviews** (staff add manufacturer people); staff need an **authenticator code**.

- **App screens** (phone and browser, same code): **Sign in** (email, password with show/hide, Remember me in a browser, Forgot password, Continue with Google / Microsoft, Create an account), **Create your account** (name, email, password twice), **Reset your password** (email a link) and **Choose a new password** (from the link). The development token moved under **▸ Developer**. With Remember me off, a browser sign-in lasts until the browser closes (sessionStorage, and the website's marker cookie ends with it).
- **Local sign-in** (only with `APP_ENV=development` and no `SUPABASE_URL`, refused elsewhere): `GET /v1/auth/config` tells the screens which sign-in to use; `POST /v1/auth/local/sign-up | sign-in | social | two-step | forgot | reset`, `GET /v1/auth/local/emails`. Passwords kept as scrypt hashes; reset links and codes as SHA-256 hashes, one use, expiring. Same answer for an unknown email and a wrong password; 5 wrong passwords lock the account for 15 minutes. Tokens look like Supabase's (signed with the same local secret): 12 hours, or 30 days with Remember me (setting `auth`). An email that already used MERA keeps its account and items. Sign-in answers are never stored by the idempotency layer. Google / Microsoft show a marked **test chooser** (type any email to be that person).
- **Live servers** use the same screens on Supabase Auth: password sign-in and sign-up, `resetPasswordForEmail` and `updateUser`, Google and Microsoft (`azure`) by OAuth with the code flow (phones through the system browser, `expo-web-browser`). Setup in DEPLOYMENT.
- **Console**: one sign-in page for staff and manufacturers (Google / Microsoft, Remember me, Forgot password, a page to choose a new password). Staff then pass the **two-step** code: an authenticator app on live servers; on a test PC the code is shown in a yellow box. Menus by role: staff roles get the admin menus; members of a manufacturer get **MERA for manufacturers** with only Recalls, Coupons and Reviews (staff addresses typed by hand go back to the portal; the API refuses them anyway); anyone else is told they have no access. **Sign-in emails (test)** under Test tools shows the reset emails on a test PC.
- **Manufacturer portal** (`/v1/maker/*`, people matched by sign-in email through the new `partner_member` table): Recalls by form or CSV with **Check** and **Send** (test or live), the same checks as the API (approved brands, first ones held for review), and how many households were alerted (a count only); Coupons (create, list, withdraw); Reviews of their brands' products as shown publicly, with totals. Staff add and remove people under Organisations and people → **People**.
- **Test accounts**: `pnpm --filter @mera/api seed-test-accounts` (run by `start.ps1`, which lists them): `me@example.test` and `shopper2@example.test` (app), `mera.admin@example.test` (config_admin), `admin@example.test` (super_admin), `maker@example.test` (MERA Test Manufacturer, brands Pepsi and Crunchwell); password `Mera-test-1`. It never changes a password already set.
- Migration 20261226000022: `local_auth_user`, `local_auth_token`, `local_auth_email` (PC-only sign-in), `partner_member`, the `portal` channel for recalls and coupons, and the `auth` setting.
- Checked: 9 new API tests (sign-up, duplicates and weak passwords, Remember me lifetimes, wrong passwords, lockout, reset link once only, Google/Microsoft reuse one account, an existing MERA account keeps its id, staff code step and aal2, the console refusing an app session, offered only in development; the portal for members only, recalls by CSV with brand checks, coupons, reviews, removal). Full suite 254 tests pass; lint, typecheck, formatting clean. In a browser, end to end: app sign-up, wrong password, Remember me off and on (where the sign-in is kept), Google chooser, forgot → test email → reset → sign in; console Super Admin with code, People section, Sign-in emails, MERA Admin, manufacturer recall (form, check, send) and coupon and reviews, a staff address sending the manufacturer back to the portal, a shopper refused, Microsoft chooser, console reset.

### Phase 3 next

- Optional: email posting and order forwarding end to end once MERA has its own domain and an inbound mail service (the pasted-email paths work now).
- Owner run-through of the Phase 3 demo script ([docs/demo/phase-3.md](docs/demo/phase-3.md), written 2026-12-24); a development build for the phone (needed for push on Android).

## Phase 2 — Alert pipeline and harness (done; owner run-through passed 2026-12-23 except push on the phone)

Owner decision (2026-12-22): local and free first, then one paid service at a time ([docs/COST-PLAN.md](docs/COST-PLAN.md)). Every outside service must work as an optional adapter that is off until its keys are configured.

### Phase 2 done (2026-12-23)
- **Matching package** (`packages/matching`): text and identifier normalization (GTIN check digits, UPC/EAN to GTIN-14, NDC 10/11-digit forms, VIN, model numbers, vehicle make/model/year), lot parsing (lists, ranges, prefixes, "all lots"), date ranges, and a scorer with configurable thresholds and weights. Results: exact, likely, possible or not affected, with a plain-language reason.
- **Items**:
  - create, edit (optimistic concurrency), remove, used, thrown away, extend and snooze;
  - validated by the category configuration;
  - catalogue find-or-create by barcode, and search that ignores case, punctuation and typos;
  - matching keys; expiry estimated from shelf life;
  - reminders per date type and offset;
  - the plan's product limit (`limit_reached`).
- **Recalls**:
  - one normalized format for every source, with every raw record kept;
  - revisions on material change.
- **Two-way matching**:
  - item → recalls runs inside the save (instant);
  - recall → items runs in the worker;
  - an alert dedupe key per match, revision and level;
  - "Not mine" is respected;
  - test recalls reach test accounts only.
- **Notifications**:
  - planned per household member and channel from admin-editable templates and the plan;
  - in-app is delivered at once;
  - push through Expo, with receipts and retired devices;
  - email through SMTP when `SMTP_URL` is set, otherwise kept in the console's outbox;
  - retries with backoff, then fallback to another channel;
  - bell inbox with an unread count.
- **Worker** (queue in Postgres, replacing pg-boss; ARCHITECTURE §4.5):
  - the database-driven schedule tick;
  - recall runs with source health, admin alerts and an hourly quiet-source watchdog;
  - the expiry job, grouped per date in each household's own time zone.
- **US sources, verified live** (SOURCES.md):
  - openFDA food enforcement and CPSC;
  - NHTSA, searched per vehicle users own, with instant lookup when a vehicle is saved.
- **Console**:
  - Recalls (matches with score, reason and history; Match again);
  - Sources and runs (Run now, worker queue status);
  - Deliveries and email outbox; Latency report; Admin alerts;
  - Test tools: simulate a recall, replay a real one, move a test household's clock, channel test, run the expiry job now.
- **App**:
  - My items, with the strongest match and next reminder;
  - add item (catalogue search or brand, name and barcode, then the configured fields);
  - add from a recall link;
  - item detail (level, score, why, hazard, remedy, official notice, I have this one / Not mine, add the lot to confirm);
  - bell inbox;
  - push registration (needs a free Expo project id);
  - debug: Send me a test alert.
  - Fixed: a screen opened directly (a push tap) used to call the API before the saved sign-in had loaded.
- **Start script**: opens the worker window by default.
- **Demo script**: [docs/demo/phase-2.md](docs/demo/phase-2.md).
- **Tests**: 120 passing (20 matching, 24 config engine, 32 domain, 19 API, 25 worker).

### Owner feedback during the run-through (2026-12-23)
- Each match label now explains itself on the item page ("Probably recalled: the barcode matches, but MERA does not know your lot number yet..."), and the list shows a short hint ("Add the lot number to confirm").
- Record first, show second: adding from a recall link only asks which product you have; the recall is shown on the item's page once it is in My items. Recalls MERA doesn't know yet can still be added as a product.
- Usage analytics without personal data, and MERA as a joined-up recall database: recorded as product decisions (ARCHITECTURE §13, Q13–Q16), built in later phases.
- My items: filter by Recalled, Probably recalled, Possible recall, Not affected and Expiring soon (with counts; empty filters hidden), sorted most urgent first.
- Add item: a note when the barcode or model number is missing (only possible matches by brand and name), or when the lot number or date is missing (can't tell whether yours is in the recall). Targeted alerts only (ARCHITECTURE Q17).
- Fixed: an expired sign-in on the phone now goes back to the sign-in screen.
- **History and new sources**:
  - Load history from the console: FDA food for 2 years, and CPSC since 1990. Loading took about 2 minutes live.
  - Old recalls show on items but only alert on an exact match, with limits per category.
  - The add-item form says how far back the item's category is checked, and the item page shows when each recall was announced.
  - New sources:
    - FDA same-day announcements, through a general RSS reader that any agency feed can use from the console.
    - USDA FSIS for meat, poultry and eggs. It is built but off until the owner checks it from the PC, because USDA blocks the build environment.
  - How to add a source: docs/ADDING-A-SOURCE.md.
- Fixed: saving a recall source or notification template in the console was refused ("Unrecognized keys").

### Phase 2 exit tests
- Item added from a recall link alerts in under 60 s: it is flagged before the save returns (API test). Locally the alert was in the inbox within the request.
- Simulated recall to push in under 2 minutes:
  - the worker test checks it with the latency report;
  - a local run with the real API and worker put the alert in the inbox in 1.1 s;
  - the email reached the outbox about 2 s later.
- Checked in a phone-sized browser against the real API and worker: list, item detail (Probably recalled 94 → Recalled 100 after entering the lot), inbox, debug test alert, add item.

### Phase 2 open items
- **Owner run-through (2026-12-23), on the Windows PC and phone (Expo Go)**: passed every step except push.
  - Steps covered: add an item; simulated recall; confirm with the lot; deliveries and latency; expiry reminder with the clock override; real FDA and CPSC recalls; add from a recall link; filters; history; every-minute schedule; channel test.
  - Push on the phone is not yet tested: it needs a free Expo account (demo step 8).
- **Push**: needs a free Expo project id (demo step 8). Android push needs a development build, because Expo Go on Android cannot receive push; iPhone works in Expo Go.
- **Source terms**: owner to read the openFDA, CPSC and NHTSA terms pages once (links in SOURCES.md).
- **FDA dates without a year** ("Best by 3/25") are not read; those recalls match by barcode or name only.
- **USDA FSIS**: USDA refuses automated requests (from the build environment and from the owner's PC alike). The API opens in a browser. Owner decision (2026-12-23): no outreach to USDA for now; the source stays off.
- **Duplicate recalls**: an FDA announcement and the later full FDA record are stored as two recalls, so a user can get two alerts for the same recall (possible, then likely or recalled). Linking them is a later improvement.
- **NHTSA** covers vehicles users have, not car seats, tires or equipment yet.

## Phase 1 — Foundations (done)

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

### Next (as of Phase 1)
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
