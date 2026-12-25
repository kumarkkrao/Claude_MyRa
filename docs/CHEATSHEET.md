# MERA daily test cheat sheet

A 15-minute run through the whole system on the Windows PC and the phone. Do the steps in order:
later steps use what earlier ones made. What is built and what is still to do: [STATUS.md](STATUS.md).

---

## 1. Accounts, tokens and keys

No secret is ever written in this repository. Each one lives on your PC (or in the console) only.

| What | Where it is | Lasts | Used for | Renew or reset |
|---|---|---|---|---|
| **Test accounts** (password `Mera-test-1` for all) | Made by the start script, which lists them at the end | Until you change the password | Sign in like a real person. App (phone or http://localhost:3001/app): `me@example.test` (your items), `shopper2@example.test`. Console (http://localhost:3000): `mera.admin@example.test` (MERA Admin), `admin@example.test` (MERA Super Admin), `maker@example.test` (manufacturer portal of "MERA Test Manufacturer"). Staff then type the **test code shown on screen** | **Forgot password?** on any sign-in page; the email is in Console → **Sign-in emails (test)**. Or press **Create an account** for more people |
| **Admin token** (`admin` in `local-tokens.json`), optional | Made by the start script | 30 days (the script makes a new one after 25) | Admin console, http://localhost:3000 → **▸ Developer** → paste → **Use development token**. Signs in as `admin@example.test`, role super_admin, counted as two-factor | Delete `local-tokens.json`, run the start script |
| **Phone token** (`phone` in `local-tokens.json`) | Same file | 30 days | Phone: **▸ Developer** on the sign-in screen. Signs in as `me@example.test` | Same as above, then paste it on the phone again |
| **PostgreSQL password** | `local-settings.ps1` (made on the first run) | Until you change it | The start script and the server | Delete `local-settings.ps1`, run the start script |
| **Manufacturer API key** | Shown once in the console (Manufacturers → Organisations → New … key); MERA keeps only a hash | Until revoked | `scripts\windows\post-recall.ps1` and `post-coupon.ps1` (saved as `$env:MERA_TEST_KEY` in `local-settings.ps1`) | Revoke and issue a new one on the same page |

- See both tokens: `Get-Content local-tokens.json`.
- **Test accounts:** any address ending `@example.test` is a test account. Simulated recalls, replayed recalls, sandbox manufacturer keys and the clock override reach **only** test accounts. Your phone account is one.
- **Sandbox or production manufacturer key?** For the daily test, use a **sandbox** key: its recalls reach only test accounts, are never held for review, and need no verified organisation. Use a production key only to test what a real manufacturer would see.
- **If a key or token appears in a chat, a screenshot or an email,** revoke or renew it afterwards.
- **Optional extras** go in `local-settings.ps1`, one line each, and are off until added:
  - `$env:MERA_EAS_PROJECT_ID = '…'`: push notifications. Free Expo project; see Phase 2 demo step 8.
  - `$env:SMTP_URL = 'smtp://…'`: real email. Otherwise emails wait in the console's outbox.
  - `$env:OPENFDA_API_KEY = '…'`: a higher openFDA daily limit.
  - `$env:INBOUND_EMAIL_SECRET = '…'` (24+ characters): turns on the hook for emailed manufacturer recalls. Needs an inbound mail service; not set up yet.
  - `$env:MEDIA_URL_SECRET = '…'` (16+ characters): keeps photo links working after the API restarts. Without it, the app simply asks for new links. Photos themselves are kept in the `.media` folder at the top of the repository (never committed); `$env:MEDIA_DIR` moves it.
- **Never commit** `local-settings.ps1`, `local-tokens.json`, `apps\admin\.env.local` or `apps\mobile\.env`. Git already ignores them.

## 2. Start (2 minutes)

```powershell
cd ~\claude_myra
```

```powershell
.\scripts\windows\start.ps1
```

1. Four windows open: **MERA server**, **MERA worker**, **MERA admin**, **MERA phone app**.
2. Console: open http://localhost:3000 → email `admin@example.test`, password `Mera-test-1`, **Sign in** → type the 6-digit **test code** shown in the yellow box → **Verify**.
3. Phone: fully close Expo Go, reopen it, and scan the QR code in the **MERA phone app** window. Sign in with `me@example.test` and `Mera-test-1` (the phone stays signed in).
4. **Check:** http://localhost:8787/v1/health shows `"ok":true`.

## 3. First day only: test fixtures (10 minutes)

These stay in the database and are reused every day.

1. **Test product.**
   1. Phone → **Add** tab → **Food → Packaged food**.
   2. Barcode `036000291483`, brand `TESTCO` (in capitals), name `granola bar 16oz`, then **Save**.
   3. It is saved as **Testco Granola Bar 16 oz**: names are tidied to one format.
2. **Test manufacturer.** Console → **Manufacturers**:
   1. **Add organisation** `Testco Foods`.
   2. On its page:
      - **Approve brand** `Testco`;
      - **Verify organisation**;
      - set **Hold the first** to `0`;
      - **Approve address** `recalls@testco.example`.
3. **Sandbox key.**
   1. On the same page, click **New sandbox key**. It is shown once and starts `mera_pk_sb`.
   2. Save it on the PC: add this line to `local-settings.ps1` (in the `claude_myra` folder; Notepad is fine). From then on, `post-recall.ps1` uses it without `-Key`.

```powershell
$env:MERA_TEST_KEY = 'mera_pk_sb...'
```

## 4. Every day (15 minutes)

`DDMM` below means today's date, for example `2412`. It gives each day's recalls their own number.

| # | Where | Do | Expect |
|---|---|---|---|
| 1 | Console → Overview, **Sources and runs**, **Admin alerts** | Look | Enabled sources' last runs succeeded; no new admin alerts |
| 2 | Phone → **Scan** (footer) | Scan `036000291483` (type it if there is nothing to scan), then **Save** | The form opens already filled in as **Testco Granola Bar 16 oz**. Today's item is saved |
| 3 | Phone → **Add** tab → Food → Packaged food, no barcode | Brand `Testco`, name `Granola Bars 16 oz`, **Save** | **"MERA already has … Is yours the same product?"** Tap **Yes, use this product** |
| 4 | Phone → Add → Scan a barcode | Scan any product at home twice | Known product: the form opens filled in. Unknown: filled in from Open Food Facts, or you type it |
| 5 | Phone → Vehicles → Cars and trucks | Type only a VIN, e.g. `5FNRL6H75KB012345` | Make, model and year fill in, and the name shows **Honda Odyssey 2019**. Save; pull down after a minute: NHTSA recalls, each with **Check my VIN** |
| 6 | Console → Test tools → **Simulate a recall** | Brand `Testco`, name `Granola Bar 16 oz`, barcode `036000291483`, lots `A1, A2`, **Publish simulated recall** | Within seconds the bell 🔔 at the top right shows a new alert, and today's item shows **Probably recalled** |
| 7 | Phone → today's item | Type lot `a1`, **Save and check again** | **Recalled 100/100** and a second alert |
| 8 | PowerShell (2nd window, `cd ~\claude_myra`) | `.\scripts\windows\post-recall.ps1 -Brand Testco -Name "Granola Bar 16 oz" -Upc 036000291483` | `published`, and a new alert on the phone within seconds |
| 9 | Console → Manufacturers → **Submissions → Process a recall email by hand** | From `recalls@testco.example`; paste the template below with today's recall number; **Process email** | "Published: matching users are being alerted now." A new alert on the phone |
| 10 | Console → Pipeline → **Import recalls (CSV)** | **Use an example** → **Check (dry run)** | 1 recall, 2 products, 0 errors; nothing saved |
| 11 | Console → Catalogue → **Import CSV** | **Use an example** → **Check (dry run)** | Rows listed as new or known; nothing saved |
| 12 | Console → Catalogue → **Duplicate queue** | Look | Pairs to decide with **Keep left / Keep right / Not duplicates** (empty is fine) |
| 13 | Phone → today's granola item | **Edit details**, change the quantity, **Save changes**. Then **Remove item** on it and on today's car | The change shows; removed items leave My items (the products stay in the catalogue) |
| 13a | Phone → **Add** tab → Food → Packaged food | **Fill in from photos → Take a photo** of the side of a real pack with the barcode; then turn it and photograph the side where the lot and dates are printed | The checklist ticks ✓ what was found (product, barcode, lot, dates) and says what is still missing. Leave **Keep these photos** on and Save: the item page shows the photos; swipe between them, tap one for full screen |
| 13b | Phone → **Add** tab → **Receipt photo** | Leave **Keep the receipt** on; photograph a real shop receipt, flat and in good light | The products listed with price and quantity (totals and tax left out). **Add** one: the form has the store, date and price; back on the list it shows **✓ Added**. Tap it: the item page shows the receipt under **Receipt** |
| 13c | Phone → any item | **Add a photo**; then tap the photo → **Remove this photo** | The photo appears in the carousel, "Only your household can see these photos"; removing it takes it away |
| 13d | Phone → **Add** tab → **Order email** | Open a real order confirmation in your email app, select all its text, copy it; paste it here → **Find the products** | The products listed with quantity and price. **Add** one; back on the list it is ticked; the order shows "1 of N products added". (Your import address is shown too; forwarding starts working once MERA has a mail service.) |
| 13e | Phone → the header and footer | Top: ☰ (menu), **MERA**, 🔔 (alerts). Footer: **My items**, **Expiring**, **Scan**, **Add**. On My items tap the filter button (next to the search box) → **To check**; type in **Search my items**. ☰ → **Profile**: type your name, **Save**. ☰ → **Notification settings**: turn **Possible recall → Email** on, leave and come back. Tap **Scan** in the footer | A yellow or red banner on My items when something needs checking. The filter shows as a chip with ×. The bell shows the unread count. My items says **Hello, <your name>**. The switch stays as you left it. **Expiring** lists dated items by Expired, This week, This month, Later. **Scan** opens the camera at once |
| 13f | Phone → any item you own → **Reviews** | **Write a review**: 4 stars, a title, a line of text and a photo of the product, **Post review**. Then **Edit my review** and type a rude word (for example `sh1t`) | The review shows with your photo and "4.0" in the tab. The rude word is refused with "Please reword: … is not allowed". (Console → Community → **Reviews** lists reported and held ones; the word list is the `moderation.blocked_words` app setting) |
| 13g | Console → Manufacturers → Organisations → Testco → **New sandbox key**; save it in `local-settings.ps1`. Then PowerShell: `.\scripts\windows\post-coupon.ps1 -Brand Testco -Upc 036000291483 -Promo SAVE1` | Phone → today's granola item → **Coupons** → tap the coupon | The coupon card ($1.00 off) shows. Full screen: a barcode to scan, the code, **SAVE1** with **Copy**, terms. **I used it** moves it to the end of ☰ → **My coupons**. Console → Manufacturers → **Coupons** shows it with "Marked used 1"; **Withdraw** removes it from the phone |
| 13h | Phone → ☰ → **Send feedback** | 2 stars, topic **Recall alerts**, a message, **Send**. Then Console → Community → **Feedback** → type a reply → **Reply** | "Thanks! We will reply here." The console shows it under "Waiting for us". After your reply the phone gets an alert; tapping it opens the conversation. Change the rating to 5: the console shows "was ★★" next to the new rating |
| 13i | Phone → ☰ → **Profile**: make sure the name is yours. Open any product → **Reviews** → **Write a review** | Read the yellow note: "Reviews are public … shown as "Kumar T."". Post a review | The review posts. (On your PC, `start.ps1` lets your test account's reviews show on the local website; on the live site only real users' reviews are public) |
| 13j | PC browser: **http://localhost:3001** | Click **Browse** → **Food** → the product you reviewed. Then **Sign in** → `me@example.test`, `Mera-test-1` | Public pages: categories, the product with its rating and your review as "Kumar T.", **no recall status**, and "Own this product? Sign up free". After sign-in you are in the full app in the browser (My items, Add, Expiring, ☰). Open **http://localhost:3001** again: it goes straight to My items. Open the product page again: **In your items** shows your item's status with **Open in MERA →**. ☰ → **Sign out**: http://localhost:3001 shows the public home again |
| 13k | Browser: http://localhost:3001/app/sign-in (use a private window) | **Create an account**: your name, a new address such as `nina@example.test`, a password twice. Then ☰ → **Sign out**; sign in again with **Remember me** off; close the private window and open http://localhost:3001 | You land in the app signed in as the new person (empty My items). With Remember me off, closing the browser signs you out. **Continue with Google / Microsoft** opens a yellow **Test sign-in on this PC** chooser: type any email to be that person |
| 13l | Browser: sign-in page → **Forgot password?** → `shopper2@example.test` → **Email me a link** | Click **Open the reset link**, choose a new password, sign in with it | "Your password is changed". The same email is in Console → **Sign-in emails (test)**. Wrong passwords 5 times lock the account for 15 minutes |
| 13m | Console: **Sign out**, then sign in as `maker@example.test` / `Mera-test-1` | **Recalls**: fill the form for brand Crunchwell (keep **Test only** on), **Check**, **Send test recall**. **Coupons**: save one. **Reviews**: look. Then type http://localhost:3000/audit in the address bar | No code step (not staff). Only Recalls, Coupons and Reviews; the recall shows with "Households alerted" (a count only). The audit address goes back to the portal. As Super Admin: Manufacturers → **Organisations and people** → an organisation → **People** → **Add person** gives someone portal access. `shopper2@example.test` in the console gets "no access" |
| 14 | Console → Test tools → **Clock override** (weekly is enough) | Add Food → Dairy `Milk` expiring in 10 days, then move your household `7` days | "Expiring in 3 days: Milk"; then press **Reset** and remove the milk |
| 15 | Console → **Deliveries** and **Latency** | Look | Today's alerts *sent*, emails in the outbox, times in seconds |
| 16 | Console → Configuration → **Categories** → `vehicles.tires` → `product_identity` (weekly) | Change a placeholder, save; switch away from Expo Go and back | The new text shows on the Tires form. Put it back afterwards |
| 17 | Console → **Audit log** | Look | Every console change you made today, with who and when |

**Email template for step 9.** Change `DDMM` to today's date.

```
Recall number: TESTCO-DDMM
Title: Testco granola recalled (test)
Severity: Class I

Product
Brand: Testco
Name: Granola Bar 16 oz
UPC: 036000291483
Lots: all
```

The full email and API formats are in [MANUFACTURERS.md](MANUFACTURERS.md).

## 5. Handy commands (PowerShell, from `~\claude_myra`)

```powershell
Get-Content local-tokens.json
```

```powershell
.\scripts\windows\start.ps1 -NoUpdate
```

```powershell
.\scripts\windows\post-recall.ps1 -Brand <brand> -Name "<name>" -Upc <barcode> -Lots "A1, A2"
```

```powershell
.\scripts\windows\post-recall.ps1 -Ref <recall number> -Withdraw
```

```powershell
git log --oneline -10
```

Start over with an empty database: close the MERA windows, then run this (use your PostgreSQL version number), then the start script again. Afterwards, paste the new phone token on the phone.

```powershell
& "C:\Program Files\PostgreSQL\19\bin\dropdb.exe" -U postgres mera_dev
```

## 6. When something is off

| Symptom | Likely cause | Fix |
|---|---|---|
| Console: "Two-factor sign-in is required" | Phone token pasted in the console | Use the `admin` token |
| "Invalid or expired token" | Token older than 30 days | Delete `local-tokens.json`, run the start script |
| A console change is not on the phone | The app checks when it comes to the front | Switch away from Expo Go and back; if still old, close and reopen Expo Go |
| A form still shows an old field | Expo Go kept the old app | Close Expo Go fully and scan the QR code again |
| No alert after a simulated recall | Worker window closed, or the item's brand/barcode differs | Check the **MERA worker** window is open; compare barcode and brand |
| Manufacturer post "rejected: Not approved to post for …" | Brand not approved for that organisation | Approve it on the organisation's page (the message lists approved brands) |
| Pasted email "Ignored" | Address not approved, or organisation not verified | Approve the address; verify the organisation |
| A car shows no recalls | Make, model or year empty, or the source `us.nhtsa` is off | Edit the car; console → Source settings |
| Anything else | | Paste the last 10 lines of the window with the error to Claude |

More on the Windows setup: [TESTING-WINDOWS.md](TESTING-WINDOWS.md).
