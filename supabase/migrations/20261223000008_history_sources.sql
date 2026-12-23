-- Recall history and new US sources (2026-12-23).
-- History settings live in each source's config so the console can offer "Load history" and admins
-- can change how far back it goes: "history_days" (a rolling window, used for food, which is eaten
-- or expired within a year or two) or "history_from" (a fixed date, used for durable products). Existing installs get them here; new installs get them from seed.sql.
update public.recall_source set config = '{"history_days":730,"backfill_window_days":30}'::jsonb || config
 where key = 'us.openfda.food' and not config ?| array['history_from', 'history_days'];
update public.recall_source set config = '{"history_from":"1990-01-01","backfill_window_days":365}'::jsonb || config
 where key = 'us.cpsc' and not config ?| array['history_from', 'history_days'];

-- Runs list: show history runs.
create index if not exists recall_run_backfill_idx on public.recall_run (source_id, created_at desc) where payload ? 'backfill';
