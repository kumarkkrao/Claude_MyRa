# Phase 3 demo: entry modes and catalogue

What this phase delivers:
- **Ways to add an item:** catalogue search, barcode and GS1 DataMatrix scanning, photos of the pack (lot, dates, barcode and product read from one or more photos), receipt photos, order emails (pasted now, forwarded once MERA has a mail service), and recall links.
- **Product data:** free outside databases fill in products MERA does not know (Open Food Facts family, openFDA NDC, and NHTSA vPIC for VINs). What they find is saved to the shared catalogue, so the next person finds it without an outside lookup.
- **Catalogue care in the console:** one way of writing names, "Is yours the same product?" in the app, a duplicate queue with merge, product editing and verification, and CSV import with a dry run.
- **Forms that fit each category** (cars are named from make, model and year), editing items, and private photos and kept receipts on items, shared with the household only.
- **Started early from Phase 5:** the manufacturer recall API with sandbox keys, recall emails from approved senders, and recall CSV import.

Everything runs free on one PC. Photos are read on MERA's own server (Tesseract for text, zxing for barcodes); nothing is sent to an outside service except a code (barcode, drug code or VIN) when MERA asks a free product database, and never anything about the person.

Setup on Windows: `.\scripts\windows\start.ps1` (server, worker, admin and phone app). The first time, set up the test product and test manufacturer in the [cheat sheet](../CHEATSHEET.md), section 3. You need a few real products at home (a packaged food with a barcode and a printed lot and date is ideal), a shop receipt, and an order confirmation email.

## 1. Search the catalogue

1. Phone → **Add** tab → **Food → Packaged food**. In the product name, type `PEANUT butter`, then `peanut-butter`, then `penut buter`.
2. Each finds the same catalogue product (case, punctuation and typos are ignored). Verified products come first.

## 2. Scan a barcode, and a GS1 DataMatrix

1. Phone → **Add** tab → **Scan a barcode**. Scan a real product's barcode (or type it). A product MERA knows opens the form filled in; an unknown one is looked up in Open Food Facts and the form is filled from it, marked with where it came from. Check and **Save**.
2. Scan the same barcode as a second test account (or ask someone else): it is found in MERA's catalogue at once, without an outside lookup (console → **Catalogue → Products** shows its source).
3. A medicine box with a square DataMatrix: one scan fills the barcode, lot, expiry and serial number.

## 3. A car by its VIN

1. Phone → **Vehicles → Cars and trucks**. Type only a VIN, e.g. `5FNRL6H75KB012345`.
2. Make, model and year fill in from NHTSA, and the item is named **Honda Odyssey 2019** (no brand or name boxes for cars). Save. After a minute, the car shows NHTSA recalls, each with **Check my VIN** on NHTSA's site.
3. **Edit details** on the item: change the year; the item moves to the right product by itself.

## 4. Fill in from photos (one side of the pack at a time)

1. Phone → **Add** tab → **Food → Packaged food**. The **Fill in from photos** card lists what MERA needs: product, barcode, lot, expiry and best-before.
2. **Take a photo** of the side with the barcode. Product and barcode turn ✓, and the card says what is still missing.
3. Turn the pack and photograph where the lot and date are printed. The lot and dates turn ✓: "Everything MERA needs to watch for recalls is filled in."
4. With no barcode in the photo, the biggest print on the front is offered as brand and name ("only a guess": tap **Use this**).
5. Leave **Keep these photos with my item** on and **Save**. The item page shows the photos in a carousel; swipe between them, tap one for full screen. "Only your household can see these photos."

## 5. A receipt photo

1. Phone → **Add** tab → **Receipt photo**. Leave **Keep the receipt with the products I add** on, and photograph a receipt, flat and in good light.
2. The products are listed with quantity and price; totals, tax and payment lines are left out. A line MERA recognises says "MERA has: …".
3. **Add** a line: the form has the shop, date, unit price and quantity. Save: back on the list the line shows **✓ Added**. The item page shows the receipt under **Receipt**.

## 6. An order email

1. Open a real order confirmation in your email app, select all its text and copy it.
2. Phone → **Add** tab → **Order email** → paste it → **Find the products**.
3. The products are listed with the shop, order number, quantities and prices. **Add** one; the order shows "1 of N products added" under **Order emails**.
4. The same screen shows your own import address (`…@in.mera.test`). Forwarding to it starts working once MERA has a mail service on its own domain (To do). Its handling is covered by tests: an order gives an in-app notice that opens the order; anything that is not an order is dropped without being stored.

## 7. Add from a recall link

1. Console → **Recalls**: copy a recall's notice link (or a recall number such as `H-0289-2027`).
2. Phone → **Add** tab → **From a recall**, paste it, **Find recall**, tap the product you have, choose its category, **Save**. The item opens already flagged.

## 8. Duplicates and the catalogue

1. Phone → Packaged food, no barcode: brand `Testco`, name `Granola Bars 16 oz`, **Save**. The app asks: MERA already has "Testco Granola Bar 16 oz". Is yours the same product? **Yes, use this product**.
2. Console → **Catalogue → Duplicate queue**: likely pairs with **Keep left / Keep right / Not duplicates**. A merge keeps both records (the merged one points at the one kept) and moves barcodes and people's items, which are matched against recalls again.
3. Console → **Catalogue → Products**: search, edit, set **Data quality** to `verified`, **Deactivate**. Every change is in the audit log.
4. Console → **Catalogue → Import CSV → Use an example → Check (dry run)**: every row is listed as new or known, with errors (a barcode with a wrong check digit is refused). Nothing is saved until **Import**.

## 9. Manufacturer recalls (started early)

1. PowerShell: `.\scripts\windows\post-recall.ps1 -Brand Testco -Name "Granola Bar 16 oz" -Upc 036000291483`. It answers `published`, and the phone gets an alert within seconds.
2. Console → **Manufacturers → Submissions**: the posting is listed. A brand the organisation is not approved for is refused.
3. Console → **Pipeline → Import recalls (CSV) → Use an example → Check (dry run)**.

## Exit criteria and where they are checked

| Criterion | Automated test | Manual check |
|---|---|---|
| Catalogue search ignores case, punctuation and typos | `apps/api/test/items.test.ts` (finds catalogue products despite case, punctuation and typos) | step 1 |
| Barcode and GS1 DataMatrix scanning | `apps/api/test/items.test.ts` (scanned code: barcode to product, DataMatrix to lot, expiry and serial) | step 2 |
| Outside product databases; the product is saved and found by the next person without a lookup | `packages/domain/test/product-lookup.test.ts` | step 2 |
| Label OCR and pack photos: lot, dates and product from one or more photos | `packages/ocr/test/ocr.test.ts`, `apps/api/test/imports.test.ts`, `apps/api/test/photos.test.ts` | step 4 |
| Receipt scanning | `apps/api/test/imports.test.ts` | step 5 |
| Email order import, order messages only | `packages/domain/test/order-email.test.ts`, `apps/api/test/email-import.test.ts` | step 6 |
| Add from a recall link | `apps/api/test/items.test.ts` (adds an item from a recall link) | step 7 |
| Deduplication and merge | `packages/domain/test/catalog-admin.test.ts` | step 8 |
| Bulk import (catalogue and recalls, with a dry run) | `packages/domain/test/catalog-admin.test.ts`, `packages/domain/test/partners.test.ts` | steps 8, 9 |
| Photos and receipts visible only to the item's household | `apps/api/test/photos.test.ts` | step 4 |

Not in this phase: Gmail and Outlook connections (forwarding gives the same result for free), reading photos on the phone itself (needs a development build), and the inbound mail service. See [STATUS.md](../STATUS.md).
