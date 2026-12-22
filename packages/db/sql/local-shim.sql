-- Stand-ins for objects Supabase provides, so migrations run on plain Postgres
-- (local development and CI). Never applied to a Supabase project.
-- Roles are shared by every database in the server, and test suites create their databases in
-- parallel, so a concurrent creation is expected and ignored.
do $$
declare
  r record;
begin
  for r in select * from (values ('anon', 'nologin'), ('authenticated', 'nologin'),
                                 ('service_role', 'nologin bypassrls')) as v (name, opts) loop
    if not exists (select 1 from pg_roles where rolname = r.name) then
      begin
        execute format('create role %I %s', r.name, r.opts);
      exception when duplicate_object or unique_violation then
        null;
      end;
    end if;
  end loop;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text, phone text, created_at timestamptz default now());
grant usage on schema public to anon, authenticated, service_role;
