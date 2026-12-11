-- Row-level security and grants.
-- Rule: clients never write to the database. All writes go through the /v1 API, which connects
-- with a server role. Reads that the API performs on a user's behalf run as `authenticated`
-- with the user's JWT claims set, so RLS is defence in depth.

create or replace function public.current_user_id() returns uuid
language sql stable as $$
  select nullif(coalesce(
    current_setting('request.jwt.claims', true)::jsonb ->> 'sub',
    current_setting('request.jwt.claim.sub', true)
  ), '')::uuid
$$;

create or replace function public.is_household_member(p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_member
    where household_id = p_household and user_id = public.current_user_id() and invite_status = 'active'
  )
$$;

-- Lock everything down first.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables from anon, authenticated;

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- Read-only grants for the authenticated role (no insert/update/delete anywhere).
grant select on
  public.app_user, public.household, public.household_member, public.user_item, public.recall_match,
  public.expiry_reminder, public.notification, public.notification_preference, public.credit_ledger,
  public.catalog_product, public.product_identifier, public.recall, public.recall_product,
  public.recall_product_identifier, public.recall_lot_spec, public.recall_date_spec,
  public.community_report, public.subscription
to authenticated;

create policy own_profile on public.app_user for select to authenticated using (id = public.current_user_id());
create policy member_households on public.household for select to authenticated using (public.is_household_member(id));
create policy member_rows on public.household_member for select to authenticated using (public.is_household_member(household_id));
create policy member_items on public.user_item for select to authenticated using (public.is_household_member(household_id));
create policy member_matches on public.recall_match for select to authenticated using (public.is_household_member(household_id));
create policy member_reminders on public.expiry_reminder for select to authenticated using (public.is_household_member(household_id));
create policy member_subscription on public.subscription for select to authenticated using (public.is_household_member(household_id));
create policy own_notifications on public.notification for select to authenticated using (user_id = public.current_user_id());
create policy own_prefs on public.notification_preference for select to authenticated using (user_id = public.current_user_id());
create policy own_credits on public.credit_ledger for select to authenticated using (user_id = public.current_user_id());

-- Shared reference data: readable by any signed-in user; test rows only by test users.
create policy catalog_read on public.catalog_product for select to authenticated
  using (not is_test or exists (select 1 from public.app_user u where u.id = public.current_user_id() and u.is_test));
create policy identifiers_read on public.product_identifier for select to authenticated using (true);
create policy recall_read on public.recall for select to authenticated
  using (not is_test or exists (select 1 from public.app_user u where u.id = public.current_user_id() and u.is_test));
create policy recall_product_read on public.recall_product for select to authenticated using (true);
create policy recall_product_identifier_read on public.recall_product_identifier for select to authenticated using (true);
create policy recall_lot_spec_read on public.recall_lot_spec for select to authenticated using (true);
create policy recall_date_spec_read on public.recall_date_spec for select to authenticated using (true);
create policy community_read on public.community_report for select to authenticated
  using (status in ('open', 'approved', 'linked') or reporter_id = public.current_user_id());
