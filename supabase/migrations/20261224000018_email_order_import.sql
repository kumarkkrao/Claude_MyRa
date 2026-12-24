-- Phase 3.5: order emails. Each person has a personal import address (<token>@<import.email.domain>);
-- order confirmations forwarded there, or pasted in the app, become imports to add from, like a
-- receipt. Only order messages are read; anything else is dropped without being stored.

create table public.email_import_address (
  user_id uuid primary key references public.app_user (id),
  token text not null unique check (token ~ '^[a-z0-9]{10,32}$'),
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);
alter table public.email_import_address enable row level security;
revoke all on public.email_import_address from anon, authenticated;

create index import_job_user_kind_idx on public.import_job (user_id, kind, created_at desc);

insert into public.app_setting (key, value, description, is_public) values
  ('import.email',
   '{"domain": "in.mera.test", "max_per_day": 50, "max_lines": 50, "match_min": 0.5, "order_words": ["your order", "order confirmation", "order confirmed", "order number", "order no", "order #", "order id", "thank you for your order", "thanks for your order", "order placed", "has shipped", "have shipped", "order summary", "receipt", "invoice", "purchase"], "skip_words": ["subtotal", "sub total", "total", "order total", "tax", "estimated tax", "sales tax", "shipping", "delivery", "delivery fee", "service fee", "handling", "discount", "promotion", "coupon", "savings", "you saved", "gift card", "paid with", "payment", "visa", "mastercard", "amex", "discover", "paypal", "refund", "tip", "deposit"], "fields": {"date": "purchase_date", "price": "price", "store": "store", "quantity": "quantity"}}',
   'Order emails (forwarded to a person''s import address, or pasted in the app). domain: the part after @ in import addresses (mail for it must reach POST /webhooks/inbound-email); max_per_day: forwarded emails kept per person per day; order_words: a message is read only when its subject or text has one; skip_words: lines that are not products; fields: which form fields the date, shop, price and quantity go to. Kept for retention.email_days.',
   true)
on conflict (key) do nothing;

update public.app_setting
   set value = value || '{"import.email": ["inapp", "push"]}'::jsonb
 where key = 'notify.default_channels' and not value ? 'import.email';

insert into public.notification_template (event_type, channel, language, subject, body, variables) values
  ('import.email', 'push',  'en', null, 'Your {{merchant}} order: {{count}} product(s) to add. Tap to pick them.', '{merchant,count,import_id}'),
  ('import.email', 'inapp', 'en', 'Order email received', '{{merchant}}: {{count}} product(s) to add', '{merchant,count,import_id}')
on conflict do nothing;
