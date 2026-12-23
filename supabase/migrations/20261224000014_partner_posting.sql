-- Manufacturers post recalls straight to MERA: by API key or by email from approved addresses.
-- Every submission is kept, whatever happened to it.

alter table public.partner_org add column slug text unique check (slug ~ '^[a-z][a-z0-9-]*$');
alter table public.partner_org add column notes text;
create trigger touch_partner_org before update on public.partner_org for each row execute function public.touch_updated_at();
create trigger audit_partner_org after insert or update or delete on public.partner_org
  for each row execute function public.audit_row_change();
create trigger audit_partner_brand after insert or update or delete on public.partner_brand
  for each row execute function public.audit_row_change();
create trigger audit_partner_credential after insert or update or delete on public.partner_credential
  for each row execute function public.audit_row_change();

-- Addresses an organisation may email recalls from. Mail must also pass DKIM or SPF for its domain.
create table public.partner_email_sender (
  id uuid primary key default public.uuid_v7(),
  org_id uuid not null references public.partner_org (id),
  email text not null check (email = lower(email) and email like '%_@_%'),
  approved_by uuid references public.app_user (id),
  approved_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index partner_email_sender_active on public.partner_email_sender (email) where revoked_at is null;
create trigger audit_partner_email_sender after insert or update or delete on public.partner_email_sender
  for each row execute function public.audit_row_change();

create table public.partner_submission (
  id uuid primary key default public.uuid_v7(),
  org_id uuid references public.partner_org (id),
  channel text not null check (channel in ('api', 'email', 'console_csv')),
  status text not null check (status in ('published', 'held_for_review', 'rejected')),
  source_reference text,
  payload jsonb not null,
  sender text,
  credential_id uuid references public.partner_credential (id),
  recall_id uuid references public.recall (id),
  errors jsonb,
  reviewed_by uuid references public.app_user (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index partner_submission_org_idx on public.partner_submission (org_id, created_at desc);
create index partner_submission_held_idx on public.partner_submission (created_at) where status = 'held_for_review';
create trigger audit_partner_submission after update on public.partner_submission
  for each row execute function public.audit_row_change();

alter table public.partner_email_sender enable row level security;
alter table public.partner_submission enable row level security;
