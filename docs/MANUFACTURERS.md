# Posting recalls to MERA (for manufacturers)

Verified manufacturers can send their recalls straight to MERA. People who have the product get an
alert within seconds, and the recall is shown as coming from the manufacturer.

There are three ways to send a recall: in the **MERA console** (a form or a CSV file), by API, or by
email in a fixed template. All need an organisation account that MERA has verified.

## Getting an account

1. Contact MERA. Staff add your organisation and check who you are (for example, by calling a
   number on your own website).
2. Staff approve the **brands** you may post recalls for. A recall that names any other brand is
   refused.
3. For email: staff approve the **addresses** you will send from (for example
   `recalls@your-company.com`).
4. For the API: staff give you an **API key**. It is shown once; MERA keeps only a hash of it, so a
   lost key is replaced, not recovered. Ask staff to revoke a key at once if it may have leaked.
   A **sandbox key** works the same way, but its recalls reach only MERA's test accounts.

MERA may hold your first few recalls for a quick review before they go out. Updates to a recall that
is already published always go straight through.

## In the MERA console

Staff add the **email addresses of your people** (Organisations and people → People). Each of them
signs in on the console's sign-in page with that email: a password (use **Forgot password?** the first
time to set one), or **Continue with Google / Microsoft** with the same email. They see only your
company's pages:

- **Recalls**: one recall by form, or many by CSV (the columns below), with **Check** (nothing is
  saved) and **Send**. **Test only** sends a test recall that reaches MERA's test accounts, not the
  public. The list shows each recall's status and **how many households were alerted** (a count;
  MERA never tells you who).
- **Coupons**: create (reference, title, offer, brand, promo code or link, expiry, optionally the
  UPCs it is for), list and withdraw. The same rules as the coupon API.
- **Reviews**: ratings and the latest reviews of your brands' products, exactly as shown on the public
  website, with totals and the number of 1–2 star reviews.

Taking a person's access away (staff: **Remove**) works at once.

## By API

```
POST https://<MERA API>/v1/partner/recalls
Authorization: Bearer mera_pk_...
Idempotency-Key: <a new random value per recall you send; reuse it only when retrying the same request>
Content-Type: application/json
```

```json
{
  "sourceReference": "CW-2026-001",
  "title": "Crunchwell Honey Oat Granola recalled for undeclared peanuts",
  "hazard": "Contains peanuts not listed on the label",
  "remedy": "Do not eat. Return it to the store for a refund.",
  "severity": "class_i",
  "countries": ["US"],
  "officialUrl": "https://www.your-company.com/recalls/cw-2026-001",
  "products": [
    {
      "brand": "Crunchwell",
      "name": "Honey Oat Granola 16 oz",
      "identifiers": [{ "type": "UPC", "value": "036000291452" }],
      "lotSpecs": [
        { "kind": "list", "values": ["L2401", "L2402"] },
        { "kind": "numeric_range", "rangePrefix": "L", "rangeStart": 2405, "rangeEnd": 2410 }
      ],
      "dateSpecs": [{ "dateType": "best_before", "from": "2027-01-01", "to": "2027-03-31" }]
    }
  ]
}
```

- `sourceReference` is your own recall number. Sending the same number again updates that recall,
  and people who were alerted hear about material changes (new lots, a new status, and so on).
- Identifier types: `UPC`, `EAN`, `GTIN`, `MODEL`, `NDC`, `SKU`, `VIN`. Give barcodes where you can.
  MERA matches by barcode first, so alerts reach exactly the right people.
- Lots: `exact`, `list`, `prefix`, `numeric_range`, `pattern`, or `all`. Dates: `expiry`,
  `best_before`, `manufactured`, `sold`.
- Severity: `class_i`, `class_ii`, `class_iii`, `high`, `medium`, `low`.

Answers:

| Status | Meaning |
|---|---|
| 200 `published` | Saved. People with the product are being alerted. |
| 200 `held_for_review` | Saved for a MERA review; you will see it published or rejected in your submissions. |
| 422 `rejected` | Not saved. `errors` says why (for example a brand you are not approved for). |
| 401 | The key is wrong or revoked, or your organisation is suspended. |

Other calls:

- `POST /v1/partner/recalls/{sourceReference}/withdraw` withdraws a recall you posted.
- `GET /v1/partner/submissions` lists what you sent and what happened to each.
- `GET /v1/partner/me` shows your organisation, approved brands and the key's scopes.

The full reference is the OpenAPI file (`/v1/openapi.json`, section "Manufacturers").

## By email

Send a plain-text email from an approved address to MERA's recall address (the console shows it). Use
these lines, one per field; field names are not case-sensitive. Start each affected product with a
line that says `Product`.

```
Recall number: ABC-2026-001
Title: Crunchwell Honey Oat Granola recalled for undeclared peanuts
Hazard: Contains peanuts not listed on the label
Remedy: Do not eat. Return it to the store for a refund.
Severity: Class I
Countries: US
Category: food.packaged
Published: 2026-12-23
Official URL: https://www.example.com/recalls/abc-2026-001

Product
Brand: Crunchwell
Name: Honey Oat Granola 16 oz
UPC: 036000291452
Lots: L2401, L2405-L2410
Best before: 2027-01-01 to 2027-03-31

Product
Brand: Crunchwell
Name: Honey Oat Granola 32 oz
UPC: 036000291469
Lots: all
```

- Required: `Recall number`, `Title`, and in each product a `Brand` plus a `Name` or barcode.
- Optional product lines: `UPC`, `EAN`, `GTIN`, `Model`, `NDC`, `SKU` (several separated by commas),
  `Lots`, `Serials`, `Best before`, `Expiry`, `Sold`, `Manufactured` (a date, or "from to to").
- If the email has no `Title:` line, the subject is used.
- Mail counts only when it comes from an approved address and passes your domain's DKIM or SPF check,
  so a forged sender is not enough. Mail from any other address is ignored.

## Coupons

Verified organisations can also post coupons for their approved brands: a general offer, a free
replacement after one of your recalls, or an offer for particular customers. People see them on the
product page (Coupons) and in **My coupons**, with the code drawn large enough to scan at the till.
Keys need the `coupons:write` scope (`coupons:read` to list); keys issued before 2026-12-24 have
only the recall scopes, so ask MERA for a new key.

```
POST https://<MERA API>/v1/partner/coupons
Authorization: Bearer mera_pk_...
Idempotency-Key: <new random value>
Content-Type: application/json
```

```json
{
  "sourceReference": "CW-REPLACE-001",
  "title": "Free replacement granola after the recall",
  "offer": "Free 16 oz bag",
  "brand": "Crunchwell",
  "products": [{ "type": "UPC", "value": "036000291452" }],
  "code": "5012345678900",
  "codeFormat": "ean13",
  "promoCode": "REPLACE1",
  "redeemUrl": "https://example.com/redeem",
  "expiresAt": "2027-06-30",
  "countries": ["US"],
  "audience": { "type": "recall", "recallReference": "CW-2026-001" },
  "terms": "One per household."
}
```

- `products`: the products it is for. Leave it out for every product of the brand.
- Give at least one of `code` (with `codeFormat`: `qr`, `code128`, `ean13`, `upca`, `datamatrix`,
  `gs1_128`, `databar`), `promoCode` or `redeemUrl`. EAN-13 codes are 12 or 13 digits, UPC-A 11 or 12.
- `audience`:
  - `{ "type": "all" }` (default): everyone who has one of the products.
  - `{ "type": "recall", "recallReference": "..." }`: the people one of **your** recalls affects; it shows
    on the recalled item too.
  - `{ "type": "emails", "emailSha256": ["..."] }`: your customers, each as the SHA-256 (hex) of the
    trimmed, lower-case email address. MERA compares hashes and never tells you who matched.
- People the `recall` and `emails` coupons are for get an alert (they can turn it off).
- Posting the same `sourceReference` again updates the coupon. `POST /v1/partner/coupons/{sourceReference}/withdraw`
  removes it at once. `GET /v1/partner/coupons` lists yours, with no information about people.
- Sandbox keys post test coupons that only test accounts see.
- Limits (active coupons per organisation, longest run, size of an email list) are MERA settings.

**By email**, from an approved address: start the email with a `Coupon:` line (or a subject starting
"Coupon"). Audience by email is `all` or `recall <your recall number>`; email lists need the API.

```
Coupon: CW-SPRING-01
Title: $2 off Crunchwell Granola
Offer: $2.00 off
Brand: Crunchwell
UPC: 036000291452
Code: 5012345678900
Code format: ean13
Promo code: SPRING2
Link: https://example.com/redeem
Expires: 2027-06-30
Countries: US
Audience: all
Terms: One per purchase.
```

## Recall CSV (MERA staff)

Staff can also import recalls from a spreadsheet: console → Pipeline → Import recalls (CSV). It uses
the same field names as the email, as columns, with one row per affected product (rows with the same
recall number make one recall). A dry run shows what would be saved; the import is refused while any
row has a problem.
