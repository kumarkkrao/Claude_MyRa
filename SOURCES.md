# SOURCES — external data and provider verification

Rule: nothing below is used until verified (current endpoint, auth, rate limits, terms of use, commercial use allowed). Each entry is filled in, with the date checked and a link to the terms, before its adapter is built.

Status legend: UNVERIFIED · VERIFIED (date) · REJECTED (reason)

## Recall sources
| Region | Source | Phase | Status |
|---|---|---|---|
| US | openFDA food enforcement API | 2 | VERIFIED (2026-12-23), see below |
| US | openFDA drug / device enforcement APIs | 2–5 | UNVERIFIED |
| US | CPSC Recalls API | 2 | VERIFIED (2026-12-23), see below |
| US | NHTSA recalls API (vehicles, car seats, tires, equipment) | 2 | VERIFIED for vehicles (2026-12-23), see below |
| US | USDA FSIS recalls (meat, poultry, eggs) | 2 | BUILT, NOT YET CHECKED LIVE (blocked from the build environment), see below |
| US | FDA recall announcements (RSS, same day) | 2 | VERIFIED (2026-12-23), see below |
| CA | Health Canada Recalls and Safety Alerts, CFIA, Transport Canada | 5 | UNVERIFIED |
| EU | Safety Gate, RASFF | 5 | UNVERIFIED |
| UK | FSA alerts, OPSS, MHRA, DVSA | 5 | UNVERIFIED |
| AU/NZ | ACCC Product Safety, FSANZ, TGA, NZ MPI | 5 | UNVERIFIED |

## Product data sources
| Source | Use | Phase | Status |
|---|---|---|---|
| Open Food / Beauty / Pet Food / Products Facts | Catalogue lookup (note ODbL share-alike implications) | 3 | VERIFIED 2026-12-23 (see below) |
| openFDA NDC directory | Medicines | 3 | VERIFIED 2026-12-23 |
| NHTSA vPIC | VIN decoding | 3 | VERIFIED 2026-12-23 |
| GS1 registries, UPCitemdb, Barcode Lookup, Go-UPC | Paid external UPC lookup | 3 | UNVERIFIED |

## Delivery and platform providers
| Provider | Use | Phase | Status |
|---|---|---|---|
| Expo Push (APNs/FCM) | Push | 2 | UNVERIFIED |
| Postmark (outbound + inbound) | Email, email import | 2/3 | UNVERIFIED |
| Twilio Messaging + Verify | SMS, phone OTP | 4 | UNVERIFIED |
| RevenueCat, Stripe | Subscriptions | 4 | UNVERIFIED |
| Anthropic API | Receipt/email/page extraction | 3/5 | UNVERIFIED |
| Gmail API / Microsoft Graph (read-only) | Email order import | 3 | UNVERIFIED (verification requirements, see Q8) |

## Phase 2 verification (2026-12-23)

Checked by calling each API live and running each adapter through the whole pipeline (fetch → raw record → normalize → store) on a fresh database. Sample responses are kept as test fixtures with the shapes seen live (`apps/worker/test/fixtures`), and real wording found in them is covered by tests (`apps/worker/test/adapters.test.ts`).

### openFDA food enforcement — `https://api.fda.gov/food/enforcement.json`
- Auth: none needed. An optional free key (`OPENFDA_API_KEY`) raises the limits.
- Limits (openFDA documentation): without a key, 240 requests a minute and 1,000 a day per IP; with a key, 120,000 a day. MERA makes about 1 to 3 requests per run.
- Query: `search=report_date:[YYYYMMDD+TO+YYYYMMDD]&sort=report_date:desc&limit=100&skip=N`. No matches returns HTTP 404, which the adapter reads as "no records".
- Terms: https://open.fda.gov/terms/ and https://open.fda.gov/license/ (linked in every response's `meta`). Public-domain US government data; the response carries a disclaimer not to rely on it for medical decisions, so the app links to the official notice. Commercial use: allowed under the openFDA terms. **Owner to read the terms page once**; it could not be opened from the build environment.
- Live result: 83 records from 2026-11-23 to 2026-12-23; 82 recalls stored. 51 had a barcode, 48 lot codes and 31 date ranges.
- Quirks handled:
  - no notice URL per record (the app shows the recall number);
  - lots often listed with no "Lot" label (`MK6201, MK6238`);
  - "All dates prior to OCT 27 2026";
  - descriptions starting with "Item #";
  - dates without a year ("Best by 3/25") cannot be read and are ignored, so such recalls match by barcode or name only.

### CPSC Recalls — `https://www.saferproducts.gov/RestWebServices/Recall?format=json`
- Auth: none. No published rate limit; MERA makes 1 request per run.
- Query: `LastPublishDateStart` / `LastPublishDateEnd` (YYYY-MM-DD), so changed recalls come back as well as new ones.
- Terms: US government public information (CPSC). **Owner to confirm** on cpsc.gov; the page could not be opened from the build environment.
- Live result: 52 recalls published from 2026-12-01 to 2026-12-23, all stored. 30 had identifiers: UPCs from `ProductUPCs`, and model numbers and SKUs read from the description. The `Model` field is usually empty; text like "model numbers P100, P160 and P200" is where the models are.
- Each record has a `URL` to the official notice.

### NHTSA recalls — `https://api.nhtsa.gov/recalls/recallsByVehicle?make=&model=&modelYear=`
- Auth: none. No published rate limit; MERA makes one request per distinct vehicle users have (capped by `max_vehicles`), and one at once when a vehicle is saved.
- There is no "recent recalls" feed in this API, so it is searched per vehicle. A later option for whole-fleet coverage is NHTSA's downloadable recall file.
- Dates are day/month/year (`25/03/2021`). Notice link: `https://www.nhtsa.gov/recalls?nhtsaId=<campaign>`.
- Terms: US government public data (NHTSA). **Owner to confirm.**
- Live result: Honda Accord 2020 and Toyota RAV4 2019 returned 12 campaigns, all stored with a make/model/year identifier.
- Car seats, tires and equipment are not covered by this endpoint (later phase).

### FDA recall announcements — `https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/recalls/rss.xml`
- Read by the general RSS reader (`adapter_key: rss`), configured in the console; no code specific to FDA.
- Auth: none. The feed holds the latest 20 announcements (food, drugs, devices, cosmetics, pet food), published the same day as the press release, often days before the weekly enforcement report.
- Live result: 20 announcements (2026-12-03 to 2026-12-22), all stored, with company, product and hazard read from the headline.
- Limits: headlines rarely carry barcodes, so most matches are *possible* (brand and name) until the full FDA record arrives. Lot numbers are read from the headline only; announcement bodies mention doses and sizes ("10 mg/mL") that must not be mistaken for lots. No history (the feed only holds recent items).
- Known overlap: the same recall later arrives as an openFDA enforcement record. They are stored as two recalls, so a user can get a *possible* alert from the announcement and then a *likely* or *recalled* alert from the record. Linking the two is a later improvement.
- Terms: FDA website content is public domain (fda.gov). **Owner to confirm.**

### USDA FSIS — `https://www.fsis.usda.gov/fsis/api/recall/v/1`
- Meat, poultry and processed egg products, which FDA does not cover.
- Auth: none. The API returns every recall and public health alert in one list (English and Spanish rows); MERA keeps English rows changed since its last run.
- **Not yet checked live.** USDA's site answers "Access Denied" to requests from MERA's build environment (a cloud data centre), even with a proper user-agent. The reader follows USDA's published field names (`field_title`, `field_recall_number`, `field_recall_date`, `field_product_items`, `field_establishment`, `field_risk_level`, `langcode` ...) and is tested against a sample in that shape. The source is seeded **off**.
- **Owner check on the PC** (home internet is usually allowed). In PowerShell:

  ```
  (Invoke-RestMethod https://www.fsis.usda.gov/fsis/api/recall/v/1)[0] | ConvertTo-Json
  ```

  If it prints a recall with those field names, turn the source on in the console and click **Run now**. If it fails, or the names differ, paste the output to Claude.
- 2026-12-23: the owner's home PC got the same "Access Denied" from PowerShell. USDA's site seems to refuse automated requests, not just cloud servers. MERA will not try to get around that (for example by pretending to be a browser). The API page does open in a normal browser, so the data is public but automated access is refused. Owner decision: no outreach to USDA for now; the source stays off. To enable later, FSIS would need to allow MERA's server.
- History: the source's `history_days` (730) sets how far back **Load history** goes.
- Terms: US government public information (USDA). **Owner to confirm.**

### Recall history (loaded 2026-12-23)
- **Load history** (console → Sources and runs) loads a source's past recalls, one time window per run, newest first. It can be started again safely: stored records are skipped.
- How far back is a source setting: `history_days` (a rolling window) or `history_from` (a fixed date).
  - Food: 2 years (`history_days: 730`). Food is eaten or expired by then.
  - CPSC: since 1990. Products like cribs, heaters and tools stay in homes for decades.
  - NHTSA: has no history setting, because each vehicle lookup already returns all its recalls.
- Live result in the build environment:
  - FDA food: 2,899 recalls (Dec 2024 to Dec 2026) in 25 windows.
  - CPSC: 9,566 recalls (1990 to 2026) in 38 windows.
  - Together they took about 2 minutes and sent no alerts.
- Old recalls do not flood users: `notify.recall_max_age_days` (per category) keeps recalls older than the limit off push and email unless the user's lot or date matches exactly. They are still shown on the matching item, with the date announced.

## Recalls sent to MERA (Phase 3)

Not fetched from a website, so nothing to verify upstream; each is a `push` source.

| Source | How recalls arrive | Trust | Checks |
|---|---|---|---|
| `partner.<slug>` (one per manufacturer) | `POST /v1/partner/recalls` with the organisation's API key, or email to the recall address in the template | `verified_manufacturer` (counts as official) | Organisation verified by staff; every product's brand approved for it; email only from an approved address and passing DKIM or SPF; first `require_review_first_n` recalls held for review. See docs/MANUFACTURERS.md. |
| `admin.import` | Console → Import recalls (CSV), by staff | `official` | Dry run first; import refused while any row has a problem. |

The inbound mail service is not chosen yet (it needs MERA's own domain). It will also carry order emails forwarded to people's import addresses (`<token>@in.mera.test` for now, setting `import.email.domain`); the hook sends those to the order reader. Until then, staff paste an email under Manufacturers → Submissions, which runs the same checks.

## Phase 3 product lookups (verified 2026-12-23)

Asked only when a scanned or typed code is not in MERA's catalogue, and only for households whose plan
includes `catalog.external_lookup` (premium; everyone during the trial). Only the code is sent, with a
generic user agent; nothing about the user. Answers, found or not, are kept in `product_lookup` (90 days,
misses 14) so each code is asked about once. Providers, URLs, order and on/off are the `catalog.lookup`
setting in the console; the code lives in `packages/domain/src/product-lookup.ts`. The user checks the
suggestion before saving; a product saved from one gets `data_quality = external_source`, `source` = the
provider and `source_ref` = the code, but only if that provider really answered for the code.

| Provider | Asked with | Live check | Notes |
|---|---|---|---|
| Open Food Facts `world.openfoodfacts.org/api/v2/product/{code}.json` | UPC/EAN | 3017624010701 → Ferrero Nutella 400 g; 012000161155 → LFE Water Life Wtr; unknown code → `status: 0` | Free, no key, about 100 product reads a minute. ODbL: show "Filled in from Open Food Facts" (done; public product pages show "Product details from Open Food Facts (ODbL)" with a link) and owner to decide on share-alike before exporting catalogue data. |
| Open Beauty / Pet Food / Products Facts | UPC/EAN | Same API; asked in parallel with Open Food Facts | Mostly European coverage; few US hits so far. |
| openFDA NDC `api.fda.gov/drug/ndc.json?search=packaging.package_ndc:(...)` | 10-digit NDC from a 03 GTIN | 0573-0175-11 → Junior Strength Advil (ibuprofen), OTC | The barcode NDC has no dashes, so all three FDA layouts (4-4-2, 5-3-2, 5-4-1) are asked in one search. "No match" is HTTP 404. Rx products go to Prescription. |
| NHTSA vPIC `vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{vin}` | VIN | 1HGCM82633A004352 → Honda Accord 2003 EX-V6 | Free, no key. Make, model and year fill in the car form; the VIN stays on the user's own item. |

Recorded answers for tests: `packages/domain/test/fixtures/lookup/`.

### Note for this build environment only
Node's built-in `fetch` here must be run with `NODE_USE_ENV_PROXY=1` to use the environment's proxy. On the owner's PC and on servers it connects directly; no setting is needed.


## Libraries that hold data or models (2026-12-24)

| Library | Use | Licence | Network |
|---|---|---|---|
| NSFWJS 4.4.0 with TensorFlow.js 4.22.0 | Screens review photos (Neutral, Drawing, Sexy, Porn, Hentai scores). The MobileNetV2 model ships inside the npm package. | MIT (NSFWJS), Apache-2.0 (TensorFlow.js) | None: runs on the API's CPU, about 1 s a photo after a 1 s first load |
| bwip-js 4.11 | Draws coupon codes (EAN-13, UPC-A, Code 128, GS1-128, GS1 DataBar, QR, DataMatrix) as PNG | MIT | None |

The blocked word list in `moderation.blocked_words` is MERA's own short starter list (English). It should be extended (and other languages added) in the console before launch.
