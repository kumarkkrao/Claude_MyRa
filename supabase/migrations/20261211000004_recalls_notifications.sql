-- Recall sources, recalls, matches, notifications, community, partners, cross-cutting.

create table public.partner_org (
  id uuid primary key default public.uuid_v7(),
  name text not null,
  status text not null default 'applied' check (status in ('applied', 'verified', 'suspended')),
  require_review_first_n int not null default 3,
  verified_by uuid references public.app_user (id),
  verified_at timestamptz,
  contact jsonb not null default '{}'::jsonb,
  is_sandbox boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.recall_source (
  id uuid primary key default public.uuid_v7(),
  key text not null unique check (key ~ '^[a-z][a-z0-9_.-]*$'),
  adapter_key text not null,
  name text not null,
  countries text[] not null,
  category_keys text[],                          -- null = all categories
  trust_level text not null check (trust_level in ('official', 'verified_manufacturer', 'unverified', 'community')),
  is_enabled boolean not null default false,
  schedule_cron text,                            -- null = use app_setting recall.run.cron
  schedule_tz text,
  processing_mode text not null default 'scheduled' check (processing_mode in ('scheduled', 'immediate')),
  config jsonb not null default '{}'::jsonb,     -- non-secret adapter options
  secret_ref text,
  expected_max_quiet_hours int not null default 168,
  last_run_at timestamptz,
  last_success_at timestamptz,
  consecutive_errors int not null default 0,
  is_test boolean not null default false,
  partner_org_id uuid references public.partner_org (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger touch_recall_source before update on public.recall_source for each row execute function public.touch_updated_at();
create trigger audit_recall_source after insert or update or delete on public.recall_source
  for each row execute function public.audit_row_change();
create trigger no_delete_recall_source before delete on public.recall_source for each row execute function public.forbid_delete();

create table public.recall_run (
  id uuid primary key default public.uuid_v7(),
  source_id uuid not null references public.recall_source (id),
  trigger text not null check (trigger in ('schedule', 'manual', 'immediate', 'replay', 'simulate')),
  scheduled_for timestamptz,
  started_at timestamptz,
  fetched_count int not null default 0,
  new_count int not null default 0,
  updated_count int not null default 0,
  error text,
  completed_at timestamptz,
  last_notification_sent_at timestamptz,
  trace_id text,
  created_at timestamptz not null default now()
);
create unique index recall_run_schedule_unique on public.recall_run (source_id, scheduled_for) where trigger = 'schedule';
create index recall_run_source_idx on public.recall_run (source_id, created_at desc);

create table public.raw_recall_record (
  id uuid primary key default public.uuid_v7(),
  source_id uuid not null references public.recall_source (id),
  source_record_id text not null,
  content_hash text not null,
  payload jsonb not null,
  received_via text not null check (received_via in ('poll', 'push', 'api', 'replay', 'simulate')),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  run_id uuid references public.recall_run (id),
  unique (source_id, source_record_id, content_hash)
);
create index raw_recall_unprocessed on public.raw_recall_record (source_id) where processed_at is null;

create table public.recall (
  id uuid primary key default public.uuid_v7(),
  source_id uuid not null references public.recall_source (id),
  source_reference text not null,
  revision int not null default 1,
  countries text[] not null,
  category_ids uuid[] not null default '{}',
  title text not null,
  description text,
  hazard text,
  remedy text,
  language text not null default 'en',
  translations jsonb not null default '{}'::jsonb,
  severity text not null default 'unknown'
    check (severity in ('class_i', 'class_ii', 'class_iii', 'high', 'medium', 'low', 'unknown')),
  severity_raw text,
  status text not null default 'ongoing' check (status in ('ongoing', 'completed', 'terminated', 'withdrawn')),
  trust_level text not null,
  official_url text,
  published_at timestamptz,
  fetched_at timestamptz not null default now(),
  normalized_at timestamptz,
  first_matched_at timestamptz,
  first_notified_at timestamptz,
  raw_record_id uuid references public.raw_recall_record (id),
  linked_recall_id uuid references public.recall (id),
  trace_id text,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_id, source_reference)
);
create index recall_published_idx on public.recall (published_at desc);
create index recall_countries_idx on public.recall using gin (countries);
create trigger touch_recall before update on public.recall for each row execute function public.touch_updated_at();
create trigger no_delete_recall before delete on public.recall for each row execute function public.forbid_delete();

create table public.recall_product (
  id uuid primary key default public.uuid_v7(),
  recall_id uuid not null references public.recall (id),
  brand text,
  product_name text,
  normalized_brand text generated always as (public.norm_text(brand)) stored,
  normalized_name text generated always as (public.norm_text(product_name)) stored,
  description text,
  category_id uuid references public.category (id),
  catalog_product_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index recall_product_recall_idx on public.recall_product (recall_id);
create index recall_product_brand_trgm on public.recall_product using gin (normalized_brand gin_trgm_ops);
create index recall_product_name_trgm on public.recall_product using gin (normalized_name gin_trgm_ops);

create table public.recall_product_identifier (
  recall_product_id uuid not null references public.recall_product (id),
  type text not null,
  value text not null,
  normalized_value text not null,
  primary key (recall_product_id, type, normalized_value)
);
create index recall_product_identifier_lookup on public.recall_product_identifier (normalized_value, type);

create table public.recall_lot_spec (
  id uuid primary key default public.uuid_v7(),
  recall_product_id uuid not null references public.recall_product (id),
  applies_to text not null default 'lot' check (applies_to in ('lot', 'serial', 'model')),
  kind text not null check (kind in ('exact', 'list', 'prefix', 'numeric_range', 'pattern', 'all')),
  "values" text[],
  range_prefix text,
  range_start numeric,
  range_end numeric,
  pattern text,
  raw_text text
);
create index recall_lot_spec_product_idx on public.recall_lot_spec (recall_product_id);

create table public.recall_date_spec (
  id uuid primary key default public.uuid_v7(),
  recall_product_id uuid not null references public.recall_product (id),
  date_type text not null check (date_type in ('expiry', 'best_before', 'manufactured', 'sold', 'any')),
  date_from date,
  date_to date,
  raw_text text
);
create index recall_date_spec_product_idx on public.recall_date_spec (recall_product_id);

create table public.recall_match (
  id uuid primary key default public.uuid_v7(),
  recall_id uuid not null references public.recall (id),
  household_id uuid not null,
  user_item_id uuid not null,
  recall_product_id uuid references public.recall_product (id),
  match_level text not null check (match_level in ('exact', 'likely', 'possible', 'community', 'not_affected')),
  score smallint not null check (score between 0 and 100),
  matched_fields jsonb not null default '[]'::jsonb,
  reason text,
  status text not null default 'new' check (status in ('new', 'confirmed', 'dismissed', 'resolved')),
  recall_revision_notified int,
  matched_at timestamptz not null default now(),
  rescored_at timestamptz,
  trace_id text,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recall_id, user_item_id),
  foreign key (household_id, user_item_id) references public.user_item (household_id, id)
);
create index recall_match_household_idx on public.recall_match (household_id, status);
create index recall_match_item_idx on public.recall_match (household_id, user_item_id);
create trigger touch_recall_match before update on public.recall_match for each row execute function public.touch_updated_at();
create trigger no_delete_recall_match before delete on public.recall_match for each row execute function public.forbid_delete();

create table public.recall_match_event (
  id uuid primary key default public.uuid_v7(),
  match_id uuid not null references public.recall_match (id),
  event text not null,
  from_level text,
  to_level text,
  from_score smallint,
  to_score smallint,
  actor_id uuid,
  at timestamptz not null default now()
);
create index recall_match_event_match_idx on public.recall_match_event (match_id, at);

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create table public.notification_event (
  id uuid primary key default public.uuid_v7(),
  event_type text not null,
  dedupe_key text not null unique,
  household_id uuid references public.household (id),
  payload jsonb not null default '{}'::jsonb,
  priority smallint not null default 5,
  trace_id text,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.notification (
  id uuid not null default public.uuid_v7(),
  event_id uuid not null references public.notification_event (id),
  user_id uuid not null references public.app_user (id),
  channel text not null check (channel in ('inapp', 'push', 'email', 'sms')),
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'delivered', 'opened', 'failed', 'suppressed', 'fallback')),
  template_id uuid references public.notification_template (id),
  template_version int,
  rendered jsonb,
  provider_ref text,
  attempt_count int not null default 0,
  error text,
  cost_micros bigint,
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  opened_at timestamptz,
  read_at timestamptz,
  fallback_of_id uuid,
  trace_id text,
  is_test boolean not null default false,
  primary key (user_id, id),
  unique (user_id, event_id, channel)
) partition by hash (user_id);

do $$
begin
  for i in 0..15 loop
    execute format('create table public.notification_p%s partition of public.notification for values with (modulus 16, remainder %s)', i, i);
  end loop;
end $$;
create index notification_inbox_idx on public.notification (user_id, queued_at desc) where channel = 'inapp';
create index notification_status_idx on public.notification (status, queued_at);
create trigger no_delete_notification before delete on public.notification for each row execute function public.forbid_delete();

create table public.notification_preference (
  user_id uuid not null references public.app_user (id),
  event_type text not null,
  channel text not null check (channel in ('inapp', 'push', 'email', 'sms')),
  enabled boolean not null default true,
  quiet_hours jsonb,                         -- {"start":"22:00","end":"07:00"}
  quiet_hours_apply_to_exact boolean not null default false,
  digest text not null default 'none' check (digest in ('none', 'daily')),
  updated_at timestamptz not null default now(),
  primary key (user_id, event_type, channel)
);

create table public.push_token (
  id uuid primary key default public.uuid_v7(),
  user_id uuid not null references public.app_user (id),
  expo_token text not null unique,
  platform text not null check (platform in ('ios', 'android')),
  device_id text,
  app_version text,
  last_seen_at timestamptz not null default now(),
  invalidated_at timestamptz,
  created_at timestamptz not null default now()
);
create index push_token_user_idx on public.push_token (user_id) where invalidated_at is null;

create table public.opt_out (
  id uuid primary key default public.uuid_v7(),
  channel text not null check (channel in ('email', 'sms')),
  address text not null,
  reason text not null check (reason in ('stop', 'unsubscribe', 'bounce', 'complaint')),
  at timestamptz not null default now(),
  unique (channel, address)
);

-- ---------------------------------------------------------------------------
-- Community and credits
-- ---------------------------------------------------------------------------
create table public.community_report (
  id uuid primary key default public.uuid_v7(),
  reporter_id uuid not null references public.app_user (id),
  catalog_product_id uuid references public.catalog_product (id),
  free_text_product jsonb,
  description text not null,
  lot text,
  date_from date,
  date_to date,
  country text not null,
  evidence jsonb not null default '[]'::jsonb,
  status text not null default 'pending_checks'
    check (status in ('pending_checks', 'open', 'approved', 'rejected', 'linked', 'duplicate', 'frozen')),
  upvotes int not null default 0,
  downvotes int not null default 0,
  flags int not null default 0,
  community_score numeric(8, 3) not null default 0,
  threshold_crossed_at timestamptz,
  linked_recall_id uuid references public.recall (id),
  duplicate_of_id uuid references public.community_report (id),
  moderated_by uuid references public.app_user (id),
  moderated_at timestamptz,
  moderation_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (catalog_product_id is not null or free_text_product is not null)
);

create table public.community_vote (
  report_id uuid not null references public.community_report (id),
  user_id uuid not null references public.app_user (id),
  value smallint not null check (value in (-1, 1)),
  flag_reason text,
  voter_reputation_snapshot numeric(8, 3),
  created_at timestamptz not null default now(),
  primary key (report_id, user_id)
);

create table public.credit_ledger (
  id uuid primary key default public.uuid_v7(),
  user_id uuid not null references public.app_user (id),
  amount int not null,
  reason text not null check (reason in (
    'report_filed', 'upvote_received', 'report_confirmed', 'report_rejected', 'admin_adjustment', 'redemption')),
  reference_type text,
  reference_id text,
  status text not null default 'posted' check (status in ('posted', 'frozen', 'reversed')),
  created_at timestamptz not null default now(),
  unique (user_id, reason, reference_id)
);
create or replace function public.forbid_ledger_edit() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' or new.amount <> old.amount or new.user_id <> old.user_id or new.reason <> old.reason then
    raise exception 'credit_ledger is append-only (only status may change)';
  end if;
  return new;
end $$;
create trigger credit_ledger_append_only before update or delete on public.credit_ledger
  for each row execute function public.forbid_ledger_edit();

create or replace function public.refresh_credit_balance() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.app_user u
     set credits_balance = coalesce((select sum(amount) from public.credit_ledger l
                                     where l.user_id = u.id and l.status = 'posted'), 0)
   where u.id = new.user_id;
  return null;
end $$;
create trigger credit_ledger_balance after insert or update on public.credit_ledger
  for each row execute function public.refresh_credit_balance();

create table public.abuse_signal (
  id uuid primary key default public.uuid_v7(),
  kind text not null check (kind in ('vote_ring', 'rate_limit', 'spam')),
  subject_ids uuid[] not null,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'confirmed', 'dismissed')),
  reviewed_by uuid references public.app_user (id),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Partners (manufacturer recall API)
-- ---------------------------------------------------------------------------
create table public.partner_brand (
  org_id uuid not null references public.partner_org (id),
  brand text not null,
  normalized_brand text generated always as (public.norm_text(brand)) stored,
  approved_by uuid references public.app_user (id),
  approved_at timestamptz,
  primary key (org_id, brand)
);

create table public.partner_credential (
  id uuid primary key default public.uuid_v7(),
  org_id uuid not null references public.partner_org (id),
  kind text not null check (kind in ('oauth_client', 'api_key')),
  client_id text not null unique,
  secret_hash text not null,
  scopes text[] not null default '{}',
  env text not null check (env in ('sandbox', 'production')),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.webhook_endpoint (
  id uuid primary key default public.uuid_v7(),
  org_id uuid not null references public.partner_org (id),
  url text not null,
  events text[] not null,
  secret_ref text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.webhook_delivery (
  id uuid primary key default public.uuid_v7(),
  endpoint_id uuid not null references public.webhook_endpoint (id),
  event text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts int not null default 0,
  last_status_code int,
  next_attempt_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Cross-cutting
-- ---------------------------------------------------------------------------
create table public.idempotency_key (
  principal_id text not null,
  key text not null,
  method text not null,
  path text not null,
  request_hash text not null,
  response_status int,
  response_body jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '48 hours',
  primary key (principal_id, key)
);

create table public.usage_event (
  id uuid primary key default public.uuid_v7(),
  kind text not null check (kind in ('llm_call', 'external_lookup', 'sms', 'email', 'push')),
  provider text not null,
  units numeric not null default 1,
  cost_micros bigint,
  reference text,
  at timestamptz not null default now()
);
create index usage_event_at_idx on public.usage_event (at desc, kind);

create table public.source_health_event (
  id uuid primary key default public.uuid_v7(),
  source_id uuid not null references public.recall_source (id),
  kind text not null check (kind in ('error', 'quiet', 'recovered')),
  details jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);

create table public.admin_alert (
  id uuid primary key default public.uuid_v7(),
  kind text not null,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  entity_type text,
  entity_id text,
  message text not null,
  dedupe_key text unique,
  acknowledged_by uuid references public.app_user (id),
  acknowledged_at timestamptz,
  at timestamptz not null default now()
);
