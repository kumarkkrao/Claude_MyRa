# Adding a recall source

Mera reads each agency through a **source** (a row in the console under Configuration → Recall sources) and a **reader** (the code that understands that agency's format). Most new sources need no code: they reuse a reader that already exists, and everything else is settings.

## 1. Decide whether it is safe to add

Before turning a source on, check and write down in `SOURCES.md`:

- **Who publishes it.** An official agency or the manufacturer itself (trust level `official` or `verified_manufacturer`). News sites, blogs and forums are never used for alerts.
- **Terms of use.** Is automated reading allowed? Is commercial use allowed? Is attribution needed?
- **Format.** An API (JSON), an RSS feed, or only a web page. Web pages need a custom reader and break when the site changes, so prefer an API or a feed.
- **Rate limits** and whether a key is needed (keys go in the server's environment, never in settings).
- **What it identifies.** Barcodes, model numbers, lots, dates, or only names. Names alone give *possible* matches only.

## 2. Add it in the console (no code)

If the agency publishes a standard **RSS feed** of recall announcements, the general RSS reader handles it:

1. Console → **Configuration → Recall sources → New**.
2. Fill in:
   - `key`: country, agency and feed, e.g. `ca.health.recalls`
   - `adapter_key`: `rss`
   - `name`: what admins will see
   - `countries`: e.g. `["CA"]`
   - `trust_level`: `official`
   - `is_enabled`: `false` for now
3. In `config`:
   ```json
   {
     "url": "https://…/recalls.rss",
     "countries": ["CA"],
     "category_keys": ["food"],
     "initial_days": 30
   }
   ```
   Optional settings (regular expressions on the headline; group 1 is the value read):
   - `company_pattern`
   - `product_pattern`
   - `hazard_pattern`
   - `include_pattern`: keep only matching items, e.g. `"(?i)recall"` to skip general safety notices
4. **Sources and runs → Run now** (this works while the source is off), then open **Recalls** and check what was read: company, product, hazard, dates. If names are wrong, adjust the patterns and run again. Runs only store new or changed records, so re-running is safe.
5. When the results look right, set `is_enabled: true`. Optionally set `schedule_cron` (default: the app setting `recall.run.cron`) and `expected_max_quiet_hours`; if a source stays quiet longer than that, the console raises an alert.

If the source should keep **history**:
- set `history_days` (rolling) or `history_from` (a date) in `config`;
- **Load history** then appears on Sources and runs.

## 3. When a new reader is needed (code)

For a JSON API or a feed that isn't RSS:
1. Add `apps/worker/src/adapters/<name>.ts`, implementing `SourceAdapter`:
   - `fetchRecords(ctx)`: records published or changed between `ctx.since` and `ctx.now`;
   - `normalize(record, ctx)`: one record to one recall, or `null` to skip it.

   The existing readers (`openfda.ts`, `cpsc.ts`, `fsis.ts`, `rss.ts`) show the patterns, including shared helpers for barcodes, lots and dates in free text.
2. Register it in `apps/worker/src/adapters/index.ts`.
3. Save a real response as a test fixture in `apps/worker/test/fixtures/` and add tests in `apps/worker/test/adapters.test.ts`, including the agency's awkward wording.
4. Run the reader against the live service once, and record the results in `SOURCES.md`.
5. Add the source row to `supabase/seed.sql` (seeded **off**), then continue with step 2 above.

## Rules every source follows

- Every raw record is kept unchanged, so recalls can be re-read when a reader improves.
- A failed run raises an admin alert, and after 3 failures in a row a critical one. Runs never retry by themselves; the next scheduled run tries again.
- Lots and dates are only taken where the text labels them. A wrong lot list tells someone their product is *not affected*, which is worse than reading no lot at all.
