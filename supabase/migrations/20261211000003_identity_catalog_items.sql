-- Users, households, subscriptions, catalogue and user items.

create table public.app_user (
  id uuid primary key,                       -- = auth.users.id
  display_name text,
  email citext,
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  phone_verified_at timestamptz,
  country text not null default 'US' references public.country_config (code),
  language text not null default 'en',
  time_zone text not null default 'America/New_York',
  credits_balance int not null default 0,     -- cache of credit_ledger
  reputation numeric(8, 3) not null default 1,
  is_test boolean not null default false,
  deleted_at timestamptz,
  anonymized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index app_user_email_idx on public.app_user (email) where deleted_at is null;
create trigger touch_app_user before update on public.app_user for each row execute function public.touch_updated_at();

create table public.staff_role (
  user_id uuid not null references public.app_user (id),
  role text not null check (role in ('super_admin', 'config_admin', 'moderator', 'support', 'read_only')),
  granted_by uuid references public.app_user (id),
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);
create trigger audit_staff_role after insert or update or delete on public.staff_role
  for each row execute function public.audit_row_change();

create table public.household (
  id uuid primary key default public.uuid_v7(),
  name text not null,
  owner_user_id uuid not null references public.app_user (id),
  country text not null default 'US' references public.country_config (code),
  time_zone text not null default 'America/New_York',
  is_personal boolean not null default false,
  is_test boolean not null default false,
  clock_offset_seconds bigint not null default 0,   -- honoured only when is_test (test harness)
  default_notification_prefs jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (clock_offset_seconds = 0 or is_test)
);
create unique index household_one_personal on public.household (owner_user_id) where is_personal and deleted_at is null;
create trigger touch_household before update on public.household for each row execute function public.touch_updated_at();

create table public.household_member (
  household_id uuid not null references public.household (id),
  user_id uuid not null references public.app_user (id),
  role text not null check (role in ('owner', 'admin', 'member', 'viewer')),
  invite_status text not null default 'active' check (invite_status in ('invited', 'active', 'declined', 'removed')),
  invited_by uuid references public.app_user (id),
  joined_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index household_member_user_idx on public.household_member (user_id) where invite_status = 'active';
create trigger touch_household_member before update on public.household_member for each row execute function public.touch_updated_at();

create table public.household_invite (
  id uuid primary key default public.uuid_v7(),
  household_id uuid not null references public.household (id),
  channel text not null check (channel in ('link', 'qr', 'email', 'sms')),
  target text,
  token_hash text not null unique,
  role text not null check (role in ('admin', 'member', 'viewer')),
  invited_by uuid not null references public.app_user (id),
  expires_at timestamptz not null,
  accepted_by uuid references public.app_user (id),
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.subscription (
  id uuid primary key default public.uuid_v7(),
  household_id uuid not null references public.household (id),
  plan_id uuid not null references public.plan (id),
  provider text not null check (provider in ('app_store', 'play_store', 'stripe', 'promo', 'admin')),
  provider_customer_id text,
  provider_subscription_id text,
  status text not null check (status in ('trialing', 'active', 'grace', 'billing_retry', 'expired', 'cancelled', 'paused')),
  period text check (period in ('monthly', 'annual')),
  renews_at timestamptz,
  expires_at timestamptz,
  raw_last_event jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_subscription_id)
);
create index subscription_household_idx on public.subscription (household_id, status);
create trigger touch_subscription before update on public.subscription for each row execute function public.touch_updated_at();

create table public.subscription_event (
  id uuid primary key default public.uuid_v7(),
  provider text not null,
  provider_event_id text not null,
  payload jsonb not null,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);

-- ---------------------------------------------------------------------------
-- Global catalogue (never deleted)
-- ---------------------------------------------------------------------------
create table public.catalog_product (
  id uuid primary key default public.uuid_v7(),
  category_id uuid not null references public.category (id),
  brand text,
  name text not null,
  normalized_brand text generated always as (public.norm_text(brand)) stored,
  normalized_name text generated always as (public.norm_text(name)) stored,
  manufacturer text,
  country text,
  attributes jsonb not null default '{}'::jsonb,
  data_quality text not null default 'user_submitted'
    check (data_quality in ('verified', 'external_source', 'user_submitted', 'llm_extracted')),
  source text not null default 'user',
  source_ref text,
  created_by uuid references public.app_user (id),
  first_seen_at timestamptz not null default now(),
  status text not null default 'active' check (status in ('active', 'inactive', 'merged')),
  merged_into_id uuid references public.catalog_product (id),
  is_test boolean not null default false,
  search_tsv tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(public.norm_text(brand), '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(public.norm_text(name), '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(public.norm_text(manufacturer), '')), 'C')
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'merged') = (merged_into_id is not null))
);
create index catalog_product_brand_trgm on public.catalog_product using gin (normalized_brand gin_trgm_ops);
create index catalog_product_name_trgm on public.catalog_product using gin (normalized_name gin_trgm_ops);
create index catalog_product_tsv on public.catalog_product using gin (search_tsv);
create index catalog_product_category_idx on public.catalog_product (category_id);
create trigger touch_catalog_product before update on public.catalog_product for each row execute function public.touch_updated_at();
create trigger no_delete_catalog_product before delete on public.catalog_product for each row execute function public.forbid_delete();

create table public.product_identifier (
  id uuid primary key default public.uuid_v7(),
  product_id uuid not null references public.catalog_product (id),
  type text not null check (type in ('UPC', 'EAN', 'GTIN', 'SKU', 'MODEL', 'MPN', 'NDC', 'VIN', 'ASIN', 'ISBN', 'OTHER')),
  value text not null,
  normalized_value text not null,
  issuer text not null default '',
  is_primary boolean not null default false,
  is_current boolean not null default true,       -- false once its product was merged away
  created_at timestamptz not null default now()
);
create index product_identifier_lookup on public.product_identifier (normalized_value, type);
create unique index product_identifier_unique_current
  on public.product_identifier (type, normalized_value, issuer) where is_current;
create index product_identifier_product_idx on public.product_identifier (product_id);

create table public.duplicate_candidate (
  id uuid primary key default public.uuid_v7(),
  product_a uuid not null references public.catalog_product (id),
  product_b uuid not null references public.catalog_product (id),
  similarity numeric(5, 4) not null,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'merged', 'not_duplicate')),
  reviewed_by uuid references public.app_user (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (product_a, product_b),
  check (product_a < product_b)
);

create table public.external_lookup_cache (
  provider text not null,
  lookup_key text not null,
  response jsonb not null,
  product_id uuid references public.catalog_product (id),
  fetched_at timestamptz not null default now(),
  primary key (provider, lookup_key)
);

-- ---------------------------------------------------------------------------
-- User items: one physical unit a household owns. Hash-partitioned for scale.
-- ---------------------------------------------------------------------------
create table public.user_item (
  id uuid not null default public.uuid_v7(),
  household_id uuid not null references public.household (id),
  catalog_product_id uuid not null references public.catalog_product (id),
  category_id uuid not null references public.category (id),
  added_by uuid not null references public.app_user (id),
  entry_mode text not null check (entry_mode in (
    'search', 'barcode', 'label_ocr', 'receipt', 'email', 'recall_page', 'manual', 'bulk_import')),
  quantity numeric(12, 3) not null default 1 check (quantity > 0),
  lot text,
  lot_normalized text generated always as (public.norm_compact(lot)) stored,
  serial text,
  serial_normalized text generated always as (public.norm_compact(serial)) stored,
  purchase_date date,
  expiry_date date,
  best_before_date date,
  opened_date date,
  warranty_end_date date,
  service_due_date date,
  expiry_estimated boolean not null default false,
  store text,
  price_amount numeric(12, 2),
  price_currency text,
  location text,
  country text not null default 'US',
  attributes jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active', 'used', 'discarded', 'expired_kept')),
  reminder_offsets_override jsonb,
  deleted_at timestamptz,
  deleted_by uuid references public.app_user (id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (household_id, id)
) partition by hash (household_id);

do $$
begin
  for i in 0..15 loop
    execute format('create table public.user_item_p%s partition of public.user_item for values with (modulus 16, remainder %s)', i, i);
  end loop;
end $$;

create index user_item_product_idx on public.user_item (catalog_product_id) where deleted_at is null;
create index user_item_household_status_idx on public.user_item (household_id, status) where deleted_at is null;
create index user_item_household_updated_idx on public.user_item (household_id, updated_at);
create trigger touch_user_item before update on public.user_item for each row execute function public.touch_updated_at();

-- Matching keys derived from attributes flagged is_matching_key (maintained by packages/domain).
create table public.user_item_match_key (
  household_id uuid not null,
  item_id uuid not null,
  key text not null,
  normalized_value text not null,
  primary key (household_id, item_id, key, normalized_value),
  foreign key (household_id, item_id) references public.user_item (household_id, id)
);
create index user_item_match_key_lookup on public.user_item_match_key (key, normalized_value);

create table public.user_item_photo (
  id uuid primary key default public.uuid_v7(),
  household_id uuid not null,
  item_id uuid not null,
  storage_path text not null,
  kind text not null check (kind in ('product', 'label', 'receipt')),
  ocr_text text,
  created_at timestamptz not null default now(),
  foreign key (household_id, item_id) references public.user_item (household_id, id)
);

create table public.expiry_reminder (
  id uuid primary key default public.uuid_v7(),
  household_id uuid not null,
  item_id uuid not null,
  date_type text not null,
  target_date date not null,
  offset_days int not null,
  remind_on date not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled', 'snoozed')),
  snoozed_until date,
  notification_event_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (household_id, item_id) references public.user_item (household_id, id),
  unique (household_id, item_id, date_type, target_date, offset_days)
);
create index expiry_reminder_due_idx on public.expiry_reminder (remind_on) where status = 'pending';

create table public.import_job (
  id uuid primary key default public.uuid_v7(),
  household_id uuid not null references public.household (id),
  user_id uuid not null references public.app_user (id),
  kind text not null check (kind in ('receipt', 'email_forward', 'email_oauth', 'bulk_csv', 'recall_url', 'label')),
  status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'completed', 'failed')),
  source_storage_path text,
  extracted jsonb,
  error text,
  purge_after timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.email_connection (
  id uuid primary key default public.uuid_v7(),
  user_id uuid not null references public.app_user (id),
  provider text not null check (provider in ('forward', 'gmail', 'outlook')),
  address text,                                   -- personal forwarding address
  scopes text[],
  token_ref text,                                 -- secret-vault reference, never the token itself
  last_sync_at timestamptz,
  status text not null default 'active' check (status in ('active', 'revoked', 'error')),
  created_at timestamptz not null default now()
);
