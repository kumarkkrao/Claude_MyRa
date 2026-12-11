-- Database-driven scheduling state. The worker's one-minute tick reads cron settings from
-- app_setting / recall_source and records the last fire time per schedule here, so a changed
-- cron takes effect on the next tick without a deploy and a fire time is never run twice.
create table public.scheduler_state (
  key text primary key,                 -- 'recall:<source key>' | 'expiry'
  last_fired_at timestamptz not null,
  last_cron text not null,
  updated_at timestamptz not null default now()
);
alter table public.scheduler_state enable row level security;
revoke all on public.scheduler_state from anon, authenticated;
