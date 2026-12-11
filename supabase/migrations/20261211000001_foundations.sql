-- Mera: extensions, helper functions, configuration versioning and auditing.
-- Applies on Supabase (auth schema and roles already exist) and on plain Postgres
-- after packages/db/sql/local-shim.sql has created the Supabase stand-ins.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists unaccent;
create extension if not exists citext;

-- Time-ordered UUID v7 (Postgres 16 has no built-in).
create or replace function public.uuid_v7() returns uuid
language sql volatile as $$
  select encode(
    set_bit(set_bit(
      overlay(uuid_send(gen_random_uuid())
        placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
        from 1 for 6),
      52, 1), 53, 1),
    'hex')::uuid
$$;

-- unaccent() is STABLE; wrap it so it can be used in generated columns and indexes.
-- Supabase may install extensions in the "extensions" schema, so resolve via search_path.
create or replace function public.immutable_unaccent(text) returns text
language sql immutable parallel safe strict
set search_path = public, extensions as $$
  select unaccent('unaccent'::regdictionary, $1)
$$;

-- Normalized text for matching and search: lower, no accents, punctuation -> space, collapsed spaces.
-- Must stay identical to packages/matching normText().
create or replace function public.norm_text(t text) returns text
language sql immutable parallel safe as $$
  select nullif(btrim(regexp_replace(
    regexp_replace(lower(public.immutable_unaccent(coalesce(t, ''))), '[^a-z0-9]+', ' ', 'g'),
    '\s+', ' ', 'g')), '')
$$;

-- Compact form used for identifiers and lots: alphanumerics only, upper case.
create or replace function public.norm_compact(t text) returns text
language sql immutable parallel safe as $$
  select nullif(upper(regexp_replace(public.immutable_unaccent(coalesce(t, '')), '[^A-Za-z0-9]+', '', 'g')), '')
$$;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Audit log. Writers set app.actor_* in the transaction (packages/domain does this).
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id uuid primary key default public.uuid_v7(),
  actor_type text not null default 'system' check (actor_type in ('user', 'staff', 'partner', 'system')),
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  ip text,
  user_agent text,
  impersonating_user_id uuid,
  trace_id text,
  at timestamptz not null default now()
);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id, at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, at desc);
create index audit_log_at_idx on public.audit_log (at desc);

create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_id text;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_before := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_after := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_before = v_after then return new; end if;
  v_id := coalesce(v_after ->> 'id', v_before ->> 'id', v_after ->> 'key', v_before ->> 'key', v_after ->> 'code', v_before ->> 'code');
  insert into public.audit_log (actor_type, actor_id, action, entity_type, entity_id, before, after, trace_id)
  values (
    coalesce(nullif(current_setting('app.actor_type', true), ''), 'system'),
    nullif(current_setting('app.actor_id', true), '')::uuid,
    lower(tg_op),
    tg_table_name,
    v_id,
    v_before,
    v_after,
    nullif(current_setting('app.trace_id', true), '')
  );
  return coalesce(new, old);
end $$;

-- ---------------------------------------------------------------------------
-- Configuration version: bumped by a trigger on every configuration table.
-- ---------------------------------------------------------------------------
create table public.config_version (
  id smallint primary key default 1 check (id = 1),
  version bigint not null default 1,
  changed_at timestamptz not null default now()
);
insert into public.config_version (id, version) values (1, 1);

create or replace function public.bump_config_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.config_version set version = version + 1, changed_at = now() where id = 1;
  return null;
end $$;

-- Helper to attach the standard triggers to a configuration table.
create or replace function public.register_config_table(p_table regclass) returns void
language plpgsql as $$
begin
  execute format('create trigger %I after insert or update or delete on %s for each row execute function public.audit_row_change()',
                 'audit_' || replace(p_table::text, 'public.', ''), p_table);
  execute format('create trigger %I after insert or update or delete or truncate on %s for each statement execute function public.bump_config_version()',
                 'config_version_' || replace(p_table::text, 'public.', ''), p_table);
end $$;

-- Configuration rows are never deleted: deactivate instead.
create or replace function public.forbid_delete() returns trigger
language plpgsql as $$
begin
  raise exception 'Rows in % cannot be deleted; deactivate them instead', tg_table_name
    using errcode = 'restrict_violation';
end $$;
