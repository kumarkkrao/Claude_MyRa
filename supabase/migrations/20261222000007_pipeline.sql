-- Phase 2: the alert pipeline.
--
-- The worker's queue is a plain table (worker_task) claimed with FOR UPDATE SKIP LOCKED, so the
-- API can request work (run a source now, re-run matching, run the expiry job) in the same
-- transaction as the change that causes it, and several workers can share the load safely.
-- Notification delivery uses the notification table itself as its queue.

create table public.worker_task (
  id uuid primary key default public.uuid_v7(),
  kind text not null check (kind in ('recall.run', 'match.recall', 'expiry.run', 'source.watchdog')),
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text unique,                       -- a second request for the same work is ignored
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  attempts int not null default 0,
  max_attempts int not null default 5,
  run_after timestamptz not null default now(),
  locked_until timestamptz,                     -- a crashed worker's task is picked up again after this
  last_error text,
  result jsonb,
  trace_id text,
  requested_by uuid references public.app_user (id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);
create index worker_task_due_idx on public.worker_task (run_after) where status in ('pending', 'running');
create index worker_task_kind_idx on public.worker_task (kind, created_at desc);

-- Delivery retries: a queued notification is attempted when next_attempt_at has passed.
alter table public.notification add column next_attempt_at timestamptz not null default now();
create index notification_due_idx on public.notification (next_attempt_at) where status = 'queued';

-- Simulated and replayed runs carry their input; manual runs record who asked.
alter table public.recall_run add column payload jsonb not null default '{}'::jsonb;
alter table public.recall_run add column requested_by uuid references public.app_user (id);
alter table public.recall_run add column status text not null default 'pending'
  check (status in ('pending', 'running', 'succeeded', 'failed'));
alter table public.recall_run add column matched_count int not null default 0;
alter table public.recall_run add column notified_count int not null default 0;

-- Inbox: unread in-app notifications per user.
create index notification_unread_idx on public.notification (user_id) where channel = 'inapp' and read_at is null;

-- Recall lists and the latency report.
create index recall_source_published_idx on public.recall (source_id, published_at desc);
create index recall_match_recall_idx on public.recall_match (recall_id);
create index notification_event_created_idx on public.notification_event (created_at desc);

-- Pending reminders by day.
drop index public.expiry_reminder_due_idx;
create index expiry_reminder_due_idx on public.expiry_reminder (remind_on) where status in ('pending', 'snoozed');

-- The worker and API are server-side roles; these tables are not readable by app users.
alter table public.worker_task enable row level security;
revoke all on public.worker_task from anon, authenticated;

-- A changed recall gets a new revision of its product list; older rows stay for match history.
alter table public.recall_product add column revision int not null default 1;
create index recall_product_revision_idx on public.recall_product (recall_id, revision);

-- Accounts on the reserved example.test domain (development sign-ins) are test accounts.
update public.app_user set is_test = true where email ilike '%@example.test' and not is_test;
update public.household h set is_test = true
  from public.app_user u where u.id = h.owner_user_id and u.is_test and h.is_personal and not h.is_test;
-- Fingerprint of what makes a recall materially different (products, lots, dates, status, severity).
alter table public.recall add column material_hash text;
