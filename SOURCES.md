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
| US | USDA FSIS recalls | 5 | UNVERIFIED |
| US | FDA recall press releases (page/RSS) | 5 | UNVERIFIED |
| CA | Health Canada Recalls and Safety Alerts, CFIA, Transport Canada | 5 | UNVERIFIED |
| EU | Safety Gate, RASFF | 5 | UNVERIFIED |
| UK | FSA alerts, OPSS, MHRA, DVSA | 5 | UNVERIFIED |
| AU/NZ | ACCC Product Safety, FSANZ, TGA, NZ MPI | 5 | UNVERIFIED |

## Product data sources
| Source | Use | Phase | Status |
|---|---|---|---|
| Open Food / Beauty / Pet Food / Products Facts | Catalogue lookup (note ODbL share-alike implications) | 3 | UNVERIFIED |
| openFDA NDC directory | Medicines | 3 | UNVERIFIED |
| NHTSA vPIC | VIN decoding | 3 | UNVERIFIED |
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
- Limits (openFDA documentation): without a key, 240 requests a minute and 1,000 a day per IP; with a key, 120,000 a day. Mera makes about 1 to 3 requests per run.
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
- Auth: none. No published rate limit; Mera makes 1 request per run.
- Query: `LastPublishDateStart` / `LastPublishDateEnd` (YYYY-MM-DD), so changed recalls come back as well as new ones.
- Terms: US government public information (CPSC). **Owner to confirm** on cpsc.gov; the page could not be opened from the build environment.
- Live result: 52 recalls published from 2026-12-01 to 2026-12-23, all stored. 30 had identifiers: UPCs from `ProductUPCs`, and model numbers and SKUs read from the description. The `Model` field is usually empty; text like "model numbers P100, P160 and P200" is where the models are.
- Each record has a `URL` to the official notice.

### NHTSA recalls — `https://api.nhtsa.gov/recalls/recallsByVehicle?make=&model=&modelYear=`
- Auth: none. No published rate limit; Mera makes one request per distinct vehicle users have (capped by `max_vehicles`), and one at once when a vehicle is saved.
- There is no "recent recalls" feed in this API, so it is searched per vehicle. A later option for whole-fleet coverage is NHTSA's downloadable recall file.
- Dates are day/month/year (`25/03/2021`). Notice link: `https://www.nhtsa.gov/recalls?nhtsaId=<campaign>`.
- Terms: US government public data (NHTSA). **Owner to confirm.**
- Live result: Honda Accord 2020 and Toyota RAV4 2019 returned 12 campaigns, all stored with a make/model/year identifier.
- Car seats, tires and equipment are not covered by this endpoint (later phase).

### Note for this build environment only
Node's built-in `fetch` here must be run with `NODE_USE_ENV_PROXY=1` to use the environment's proxy. On the owner's PC and on servers it connects directly; no setting is needed.

