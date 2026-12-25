-- Sign-in screens and the manufacturer portal (owner request 2026-12-26).
--
-- Live servers sign people in with Supabase Auth (email + password, Google, Microsoft, password
-- reset emails, authenticator codes for staff). On a developer's or tester's own PC there is no
-- Supabase project, so the API offers a built-in "local sign-in" with the same screens, kept in the
-- local_auth_* tables below. The API refuses those routes unless APP_ENV is development; the tables
-- stay empty everywhere else.

create table public.local_auth_user (
  id uuid primary key default public.uuid_v7(),          -- becomes app_user.id (the token's subject)
  email text not null,
  password_hash text,                                    -- null: signed up with Google/Microsoft only
  display_name text,
  providers text[] not null default '{}',                -- password, google, microsoft
  failed_attempts int not null default 0,
  locked_until timestamptz,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index local_auth_user_email_idx on public.local_auth_user (lower(email));

-- One-time codes: password-reset links and staff two-step challenges. Only hashes are stored.
create table public.local_auth_token (
  token_hash text primary key,
  user_id uuid not null references public.local_auth_user (id) on delete cascade,
  kind text not null check (kind in ('reset', 'two_step')),
  code_hash text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- What a real sign-in service would email (password reset), shown in the console on a local PC.
create table public.local_auth_email (
  id uuid primary key default public.uuid_v7(),
  to_email text not null,
  subject text not null,
  body text not null,
  link text,
  created_at timestamptz not null default now()
);

-- People of a manufacturer who may sign in to the console's manufacturer portal. Staff add them by
-- email; the person signs up or signs in with that email (any sign-in method) and gets access.
create table public.partner_member (
  id uuid primary key default public.uuid_v7(),
  org_id uuid not null references public.partner_org (id),
  email text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  added_by uuid references public.app_user (id),
  removed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index partner_member_email_idx on public.partner_member (org_id, lower(email)) where removed_at is null;
create index partner_member_lookup_idx on public.partner_member (lower(email)) where removed_at is null;
create trigger audit_partner_member after insert or update or delete on public.partner_member
  for each row execute function public.audit_row_change();

-- Recalls and coupons posted from the portal.
alter table public.partner_submission drop constraint partner_submission_channel_check;
alter table public.partner_submission add constraint partner_submission_channel_check
  check (channel in ('api', 'email', 'console_csv', 'portal'));
alter table public.coupon drop constraint coupon_channel_check;
alter table public.coupon add constraint coupon_channel_check check (channel in ('api', 'email', 'console', 'portal'));

insert into public.app_setting (key, value, description, is_public) values
  ('auth',
   '{"password_min_length": 8, "remember_me_days": 30, "session_hours": 12, "providers": ["google", "microsoft"], "max_failed_attempts": 5, "lockout_minutes": 15, "reset_link_minutes": 60}',
   'Sign-in. password_min_length: shortest password allowed; remember_me_days: how long "Remember me" keeps someone signed in; session_hours: how long a sign-in lasts without it; providers: the "Continue with" buttons shown (google, microsoft); max_failed_attempts / lockout_minutes: wrong passwords in a row before the account waits; reset_link_minutes: how long a password-reset link works. On live servers Supabase Auth applies its own matching settings.',
   true)
on conflict (key) do nothing;
