# Posting recalls to MERA (for manufacturers)

Verified manufacturers can send their recalls straight to MERA. People who have the product get an
alert within seconds, and the recall is shown as coming from the manufacturer.

There are two ways to send a recall: by API, or by email in a fixed template. Both need an organisation
account that MERA has verified.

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

## Recall CSV (MERA staff)

Staff can also import recalls from a spreadsheet: console → Pipeline → Import recalls (CSV). It uses
the same field names as the email, as columns, with one row per affected product (rows with the same
recall number make one recall). A dry run shows what would be saved; the import is refused while any
row has a problem.
