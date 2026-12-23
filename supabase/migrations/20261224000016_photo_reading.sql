-- Phase 3.4: label and receipt photos, read on MERA's own server.
-- Photos are never stored. A receipt becomes an import_job holding the lines read from it; the raw
-- text is cleared after retention.receipt_days by the hourly imports.purge task.

insert into public.app_setting (key, value, description, is_public) values
  ('ocr', '{"enabled": true, "languages": ["eng"], "workers": 1, "max_side_px": 2400, "timeout_seconds": 30, "max_image_kb": 8000}', 'Reading text from photos on MERA''s own server (Tesseract, free). languages: Tesseract codes, each needs its @tesseract.js-data package; workers: photos read at once; max_image_kb: largest photo accepted. enabled false turns label and receipt photos off.', false),
  ('ocr.label_keywords', '{"en": {"LOT": ["lot", "lot no", "lot code", "batch", "batch no", "batch code", "lot/batch"], "EXPIRY": ["exp", "exp date", "expiry", "expires", "expiration", "expiration date", "use by", "use before"], "BEST_BEFORE": ["best by", "best before", "best if used by", "best before end", "bb", "bbe", "bb date"], "MANUFACTURED": ["mfd", "mfg", "mfg date", "manufactured", "manufactured on", "date of manufacture", "made on", "packed on", "pack date", "prod date"], "SERIAL": ["s/n", "sn", "serial", "serial no", "ser no"], "MODEL": ["model", "model no", "mod no", "m/n", "mdl", "item model"], "NDC": ["ndc"]}}', 'Per language: the words printed before each code or date on a label (LOT, BEST BY, EXP, S/N...). The value after a word fills the field with that matching type. Case and spacing do not matter.', false),
  ('import.receipt', '{"skip_words": ["subtotal", "sub total", "total", "tax", "sales tax", "visa", "mastercard", "amex", "discover", "debit", "credit", "cash", "change", "balance", "balance due", "savings", "you saved", "coupon", "discount", "tender", "payment", "card", "approved", "auth", "points", "rewards", "refund", "bag fee", "tip"], "total_words": ["total", "balance due", "amount due"], "max_lines": 80, "match_min": 0.5, "fields": {"date": "purchase_date", "store": "store", "price": "price", "quantity": "quantity"}}', 'Receipt reading. skip_words: lines with these words are not products (totals, tax, payment). match_min: how similar a line must be to a catalogue product to suggest it (0-1). fields: which item fields the receipt date, store, price and quantity fill.', false)
on conflict (key) do nothing;

update public.app_setting
   set description = 'Days to keep the text read from a receipt photo; afterwards only the lines the person picked are kept. Photos themselves are never stored.'
 where key = 'retention.receipt_days';

alter table public.worker_task drop constraint worker_task_kind_check;
alter table public.worker_task add constraint worker_task_kind_check
  check (kind in ('recall.run', 'match.recall', 'expiry.run', 'source.watchdog', 'imports.purge'));

create index import_job_user_idx on public.import_job (user_id, created_at desc);
create index import_job_purge_idx on public.import_job (purge_after) where purge_after is not null;
