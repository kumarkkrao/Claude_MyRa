-- Metadata-driven configuration tables. Everything that varies by product type, plan,
-- country, channel or timing lives here and is edited from the admin console.

create table public.country_config (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  name jsonb not null,                       -- i18n map
  is_enabled boolean not null default false,
  languages text[] not null default '{en}',
  default_language text not null default 'en',
  default_time_zone text not null,
  date_format text not null default 'MM/DD/YYYY',
  currency text not null default 'USD',
  sms_available boolean not null default false,
  sms_sender_config jsonb not null default '{}'::jsonb,
  member_codes text[],                        -- for regions such as EU
  legal_disclaimer_template_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.picklist (
  id uuid primary key default public.uuid_v7(),
  key text not null unique check (key ~ '^[a-z][a-z0-9_.]*$'),
  name jsonb not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.picklist_value (
  id uuid primary key default public.uuid_v7(),
  picklist_id uuid not null references public.picklist (id),
  key text not null check (key ~ '^[a-z0-9][a-z0-9_.-]*$'),
  label jsonb not null,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (picklist_id, key)
);

create table public.category (
  id uuid primary key default public.uuid_v7(),
  parent_id uuid references public.category (id),
  key text not null unique check (key ~ '^[a-z][a-z0-9_.]*$'),
  name jsonb not null,
  icon text,
  sort_order int not null default 0,
  expiry_date_types text[] not null default '{}'
    check (expiry_date_types <@ array['expiry', 'best_before', 'opened_shelf_life', 'warranty_end', 'service_due']),
  default_reminder_offsets jsonb not null default '{}'::jsonb,   -- {"expiry":[30,7,1,0]}
  typical_shelf_life_days int check (typical_shelf_life_days > 0),
  opened_shelf_life_days int check (opened_shelf_life_days > 0),
  countries text[],                                             -- null = all countries
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (parent_id is distinct from id)
);
create index category_parent_idx on public.category (parent_id);

create table public.attribute_definition (
  id uuid primary key default public.uuid_v7(),
  key text not null unique check (key ~ '^[a-z][a-z0-9_]*$'),
  label jsonb not null,
  help_text jsonb,
  data_type text not null check (data_type in (
    'text', 'long_text', 'number', 'decimal_unit', 'date', 'datetime', 'boolean',
    'picklist', 'multi_picklist', 'barcode', 'photo', 'file', 'url', 'reference')),
  units text[],                                  -- allowed units for decimal_unit
  picklist_id uuid references public.picklist (id),
  reference_entity text,
  is_matching_key boolean not null default false,
  matching_identifier_type text,                 -- e.g. LOT, SERIAL, MODEL, VIN, GTIN
  storage_column text,                           -- core user_item column for system fields; null = attributes jsonb
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((data_type in ('picklist', 'multi_picklist')) = (picklist_id is not null)),
  check (data_type <> 'reference' or reference_entity is not null)
);

create table public.category_attribute (
  category_id uuid not null references public.category (id),
  attribute_id uuid not null references public.attribute_definition (id),
  section text not null default 'details',
  display_order int not null default 0,
  is_required boolean not null default false,
  default_value jsonb,
  visibility_rule jsonb,
  show_in_list boolean not null default false,
  show_in_filters boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (category_id, attribute_id)
);

create table public.validation_rule (
  id uuid primary key default public.uuid_v7(),
  scope text not null check (scope in ('attribute', 'category', 'global')),
  target_id uuid,
  rule_type text not null check (rule_type in (
    'regex', 'min', 'max', 'min_length', 'max_length', 'date_after', 'date_before',
    'cross_field_compare', 'required_if')),
  params jsonb not null default '{}'::jsonb,
  message jsonb not null,
  severity text not null default 'error' check (severity in ('error', 'warning')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope = 'global') = (target_id is null))
);

create table public.feature_flag (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]*$'),
  description text,
  is_enabled boolean not null default true,
  default_value jsonb not null default 'true'::jsonb,
  rules jsonb not null default '[]'::jsonb,     -- ordered [{countries?, plans?, min_app_version?, ..., value}]
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.plan (
  id uuid primary key default public.uuid_v7(),
  key text not null unique check (key ~ '^[a-z][a-z0-9_]*$'),
  name jsonb not null,
  description jsonb,
  is_default boolean not null default false,
  sort_order int not null default 0,
  trial_days int not null default 0 check (trial_days >= 0),
  prices jsonb not null default '[]'::jsonb,           -- [{store, period, amount, currency, country, store_product_id}]
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index plan_single_default on public.plan (is_default) where is_default;

create table public.entitlement (
  plan_id uuid not null references public.plan (id),
  feature_key text not null check (feature_key ~ '^[a-z][a-z0-9_.]*$'),
  value jsonb not null,                                -- true | false | {"limit": n} | {"limit": null}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (plan_id, feature_key)
);

create table public.app_setting (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]*$'),
  value jsonb not null,
  value_schema jsonb,           -- JSON-schema-like hint used by the admin console and API validation
  description text,
  is_public boolean not null default false,  -- included in the mobile config bundle
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.notification_template (
  id uuid primary key default public.uuid_v7(),
  event_type text not null,
  channel text not null check (channel in ('inapp', 'push', 'email', 'sms')),
  language text not null default 'en',
  country text,
  subject text,
  body text not null,
  body_html text,
  variables text[] not null default '{}',
  version int not null default 1,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index notification_template_unique
  on public.notification_template (event_type, channel, language, coalesce(country, ''));

-- Triggers: updated_at, audit, config version, and no deletes.
do $$
declare t text;
begin
  foreach t in array array['country_config', 'picklist', 'picklist_value', 'category', 'attribute_definition',
                           'category_attribute', 'validation_rule', 'feature_flag', 'plan', 'entitlement',
                           'app_setting', 'notification_template']
  loop
    execute format('create trigger touch_%1$s before update on public.%1$I for each row execute function public.touch_updated_at()', t);
    execute format('create trigger no_delete_%1$s before delete on public.%1$I for each row execute function public.forbid_delete()', t);
    perform public.register_config_table(format('public.%I', t)::regclass);
  end loop;
end $$;
