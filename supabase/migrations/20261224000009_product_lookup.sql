-- Answers from outside product databases (Open Food Facts family, openFDA NDC, NHTSA vPIC), kept so a
-- code is asked about once. Misses are kept too. No user is recorded: only the code and the answer.
create table public.product_lookup (
  id uuid primary key default public.uuid_v7(),
  provider text not null,
  code text not null,
  found boolean not null,
  result jsonb,
  error text,
  fetched_at timestamptz not null default now(),
  hits integer not null default 1,
  unique (provider, code)
);

comment on table public.product_lookup is
  'Cached answers from outside product databases, per provider and code (found or not). No personal data.';

alter table public.product_lookup enable row level security;
