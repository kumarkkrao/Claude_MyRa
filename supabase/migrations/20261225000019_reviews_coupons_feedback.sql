-- Reviews, manufacturer coupons and feedback.
--
-- Reviews belong to a catalogue product and are visible to everyone who has that product. Only
-- people whose household has the product may review it, once each (editable). Text is checked
-- against moderation.blocked_words; photos are screened (moderation.photo_check): blocked, held
-- for staff, or shown. Reports from other users hide a review after reviews.auto_hide_reports.
--
-- Coupons come from verified manufacturers (API or email) for their approved brands. A coupon
-- applies to products (by identifier) or to a whole brand, and reaches everyone who has one, the
-- people affected by one of the organisation's recalls, or people whose email address the
-- manufacturer sent as a SHA-256 hash. Who matched is never reported back.
--
-- Feedback is a conversation between a person and staff, with a rating the person can change.

alter table public.media_file drop constraint media_file_kind_check;
alter table public.media_file add constraint media_file_kind_check check (kind in ('product', 'receipt', 'review'));

create table public.product_review (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.catalog_product (id),
  user_id uuid not null references public.app_user (id),
  household_id uuid not null references public.household (id),
  rating smallint not null check (rating between 1 and 5),
  title text check (char_length(title) <= 120),
  body text check (char_length(body) <= 8000),
  status text not null default 'published' check (status in ('published', 'hidden', 'removed')),
  hidden_reason text,
  hidden_by uuid references public.app_user (id),
  report_count integer not null default 0,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, user_id)
);
create index product_review_product_idx on public.product_review (product_id, status, updated_at desc);
create index product_review_status_idx on public.product_review (status, updated_at desc);

create table public.product_review_photo (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.product_review (id) on delete cascade,
  media_id uuid not null references public.media_file (id),
  sort_order integer not null default 0,
  status text not null default 'visible' check (status in ('visible', 'held', 'rejected')),
  screen jsonb,
  reviewed_by uuid references public.app_user (id),
  created_at timestamptz not null default now()
);
create index product_review_photo_review_idx on public.product_review_photo (review_id, sort_order);
create index product_review_photo_held_idx on public.product_review_photo (status) where status = 'held';

create table public.product_review_report (
  review_id uuid not null references public.product_review (id) on delete cascade,
  user_id uuid not null references public.app_user (id),
  reason text not null check (reason in ('offensive', 'spam', 'not_this_product', 'other')),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  primary key (review_id, user_id)
);

create table public.coupon (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.partner_org (id),
  source_reference text not null,
  channel text not null check (channel in ('api', 'email', 'console')),
  title text not null check (char_length(title) <= 200),
  offer text not null check (char_length(offer) <= 120),
  description text check (char_length(description) <= 2000),
  terms text check (char_length(terms) <= 4000),
  brand text not null,
  normalized_brand text not null,
  -- [{type, value, normalized}] ; empty means every product of the brand.
  identifiers jsonb not null default '[]',
  code text check (char_length(code) <= 200),
  code_format text check (code_format in ('qr', 'code128', 'ean13', 'upca', 'datamatrix', 'gs1_128', 'databar')),
  promo_code text check (char_length(promo_code) <= 100),
  redeem_url text check (char_length(redeem_url) <= 1000),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  countries text[] not null default '{US}',
  audience text not null check (audience in ('all', 'recall', 'emails')),
  recall_id uuid references public.recall (id),
  status text not null default 'active' check (status in ('active', 'withdrawn')),
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, source_reference),
  check (code is not null or promo_code is not null or redeem_url is not null),
  check (audience <> 'recall' or recall_id is not null)
);
create index coupon_brand_idx on public.coupon (normalized_brand) where status = 'active';
create index coupon_recall_idx on public.coupon (recall_id) where recall_id is not null;

create table public.coupon_target (
  coupon_id uuid not null references public.coupon (id) on delete cascade,
  email_sha256 text not null check (email_sha256 ~ '^[0-9a-f]{64}$'),
  primary key (coupon_id, email_sha256)
);
create index coupon_target_hash_idx on public.coupon_target (email_sha256);

create table public.coupon_use (
  coupon_id uuid not null references public.coupon (id) on delete cascade,
  user_id uuid not null references public.app_user (id),
  used_at timestamptz not null default now(),
  primary key (coupon_id, user_id)
);

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_user (id),
  category text not null,
  first_rating smallint not null check (first_rating between 1 and 5),
  rating smallint not null check (rating between 1 and 5),
  status text not null default 'open' check (status in ('open', 'answered', 'resolved')),
  app_version text,
  last_message_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.app_user (id),
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index feedback_user_idx on public.feedback (user_id, last_message_at desc);
create index feedback_status_idx on public.feedback (status, last_message_at desc);

create table public.feedback_message (
  id uuid primary key default gen_random_uuid(),
  feedback_id uuid not null references public.feedback (id) on delete cascade,
  author text not null check (author in ('user', 'staff')),
  author_id uuid not null references public.app_user (id),
  body text not null check (char_length(body) between 1 and 8000),
  created_at timestamptz not null default now()
);
create index feedback_message_idx on public.feedback_message (feedback_id, created_at);

do $$
declare t text;
begin
  foreach t in array array['product_review', 'product_review_photo', 'product_review_report', 'coupon',
                           'coupon_target', 'coupon_use', 'feedback', 'feedback_message'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

insert into public.app_setting (key, value, description, is_public) values
  ('reviews',
   '{"enabled": true, "max_photos": 3, "max_length": 2000, "auto_hide_reports": 3, "names": "first_name_initial"}',
   'Product reviews. max_photos: pictures per review; max_length: characters of text; auto_hide_reports: reports from different people that hide a review until staff look; names: how reviewers are shown (first_name_initial or anonymous).',
   true),
  ('moderation.blocked_words',
   '{"words": ["fuck*", "motherfuck*", "shit*", "bullshit", "bitch*", "bastard*", "asshole*", "dickhead*", "cunt*", "cock", "cocks", "cocksuck*", "pussy", "pussies", "dick", "dicks", "twat*", "wank*", "whore*", "slut*", "porn*", "nude*", "nudes", "blowjob*", "handjob*", "dildo*", "jizz*", "cum", "cumshot*", "boob", "boobs", "tits", "titties", "nigger*", "nigga*", "faggot*", "fag", "fags", "retard", "retards", "kike*", "spic", "spics", "chink*", "tranny", "kill yourself", "kys"]}',
   'Words and phrases a review may not contain. Matching ignores case, accents, look-alike characters (sh1t, $hit), repeated letters (shiiit) and spaced-out letters (s h i t), but only whole words: "Scunthorpe" and "class" are fine. A word ending in * also blocks longer words that start with it (fuck* blocks fucking). Add a word to block it from the next review on.',
   false),
  ('moderation.photo_check',
   '{"enabled": true, "block": {"Porn": 0.7, "Hentai": 0.7, "Sexy": 0.9}, "hold": {"Porn": 0.25, "Hentai": 0.25, "Sexy": 0.6}}',
   'Screening of review photos on MERA''s own server (an open image model, nothing leaves MERA). Each photo gets a probability per class; reaching a block score refuses the photo, reaching a hold score keeps it hidden until staff approve it (console: Reviews). enabled false shows photos without screening.',
   false),
  ('coupons',
   '{"enabled": true, "max_active_per_org": 200, "max_email_hashes": 100000, "max_valid_days": 366, "notify_targeted": true}',
   'Manufacturer coupons. max_active_per_org: active coupons an organisation may have; max_email_hashes: hashed email addresses per coupon; max_valid_days: longest a coupon may run; notify_targeted: alert the people a recall or email-list coupon is for (they can turn coupon alerts off).',
   false),
  ('feedback',
   '{"categories": ["app", "recalls", "reminders", "products", "coupons", "other"], "max_length": 4000}',
   'Feedback from people to MERA. categories: the topics they choose from (labels are in the app''s text files); max_length: characters per message.',
   true)
on conflict (key) do nothing;

update public.app_setting
   set value = value || '{"coupon.offer": ["inapp", "push"], "feedback.reply": ["inapp", "push", "email"]}'::jsonb
 where key = 'notify.default_channels' and not value ? 'coupon.offer';

insert into public.notification_template (event_type, channel, language, subject, body, variables) values
  ('coupon.offer', 'push',  'en', null, '{{brand}}: {{offer}}. {{title}}', '{brand,offer,title,coupon_id,item_id}'),
  ('coupon.offer', 'inapp', 'en', 'Coupon from {{brand}}', '{{offer}}: {{title}}', '{brand,offer,title,coupon_id,item_id}'),
  ('feedback.reply', 'push',  'en', null, 'MERA replied to your feedback', '{feedback_id,preview}'),
  ('feedback.reply', 'inapp', 'en', 'MERA replied to your feedback', '{{preview}}', '{feedback_id,preview}'),
  ('feedback.reply', 'email', 'en', 'MERA replied to your feedback', 'Hello,

We replied to your feedback:

{{preview}}

Open MERA and tap ☰ → Feedback to read it all and answer.', '{feedback_id,preview}')
on conflict do nothing;

insert into public.entitlement (plan_id, feature_key, value)
select p.id, f.key, 'true'::jsonb
  from public.plan p cross join (values ('reviews.post'), ('coupons.view')) as f(key)
 where p.key in ('free', 'premium')
on conflict do nothing;

-- Staff decisions (hiding a review, approving a photo, withdrawing a coupon, resolving feedback) go to the audit log.
create trigger audit_product_review after update or delete on public.product_review
  for each row execute function public.audit_row_change();
create trigger audit_product_review_photo after update or delete on public.product_review_photo
  for each row execute function public.audit_row_change();
create trigger audit_coupon after insert or update or delete on public.coupon
  for each row execute function public.audit_row_change();
create trigger audit_feedback after update on public.feedback
  for each row execute function public.audit_row_change();

-- The SHA-256 of each person's address, for matching a manufacturer's hashed email list without
-- ever storing or sending the list's addresses in the clear.
create function public.email_sha256(email text) returns text
  language sql immutable parallel safe
  as $$ select encode(sha256(convert_to(lower(trim(email)), 'UTF8')), 'hex') $$;
create index app_user_email_sha256_idx on public.app_user (public.email_sha256(email)) where email is not null;

-- Who a coupon reaches, and on which of their items it shows (null: no item, only in My coupons).
--   all:    everyone whose household has one of the coupon's products (by identifier, or any product
--           of the brand when the coupon names none), in one of the coupon's countries;
--   recall: households affected by the coupon's recall: on the recalled item, and on any of the
--           coupon's products they have;
--   emails: the listed people: on each of the coupon's products they have, or with no item.
-- Sandbox (test) coupons reach test accounts only.
create function public.coupon_recipients(p_coupon uuid)
  returns table (household_id uuid, user_id uuid, item_id uuid)
  language sql stable
as $$
  with c as (select * from public.coupon where id = p_coupon),
  members as (select m.household_id, m.user_id from public.household_member m where m.invite_status = 'active'),
  product_items as (
    select i.id as item_id, i.household_id
      from c, public.user_item i
      join public.catalog_product p on p.id = i.catalog_product_id
      join public.household h on h.id = i.household_id
     where i.deleted_at is null and i.status = 'active' and h.deleted_at is null
       and coalesce(i.country, h.country) = any (c.countries)
       and ((jsonb_array_length(c.identifiers) = 0 and p.normalized_brand = c.normalized_brand)
            or exists (select 1 from public.product_identifier pi
                        where pi.product_id = p.id and pi.is_current
                          and pi.normalized_value in (select x ->> 'normalized' from jsonb_array_elements(c.identifiers) x)))
  ),
  recall_items as (
    select m.user_item_id as item_id, m.household_id
      from c, public.recall_match m
     where c.audience = 'recall' and m.recall_id = c.recall_id
       and m.match_level <> 'not_affected' and m.status <> 'dismissed'
  ),
  raw as (
    select pi.household_id, mb.user_id, pi.item_id
      from c, product_items pi join members mb on mb.household_id = pi.household_id
     where c.audience = 'all'
    union
    select ri.household_id, mb.user_id, ri.item_id
      from recall_items ri join members mb on mb.household_id = ri.household_id
    union
    select pi.household_id, mb.user_id, pi.item_id
      from c, product_items pi join members mb on mb.household_id = pi.household_id
     where c.audience = 'recall' and pi.household_id in (select r.household_id from recall_items r)
    union
    select coalesce(pi.household_id, (select x.household_id from members x where x.user_id = u.id limit 1)), u.id, pi.item_id
      from c
      join public.coupon_target t on t.coupon_id = c.id
      join public.app_user u on u.email is not null and public.email_sha256(u.email) = t.email_sha256
      left join (product_items pi join members pm on pm.household_id = pi.household_id) on pm.user_id = u.id
     where c.audience = 'emails'
  )
  select r.household_id, r.user_id, r.item_id
    from raw r, c, public.app_user u
   where u.id = r.user_id and u.deleted_at is null and r.household_id is not null and (not c.is_test or u.is_test)
$$;
