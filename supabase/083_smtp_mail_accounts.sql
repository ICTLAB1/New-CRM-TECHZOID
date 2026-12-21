-- Mailboxes connected by SMTP — Gmail / Google Workspace, Zoho, GoDaddy,
-- Hostinger, Yahoo or any provider that gives SMTP details — for people and
-- companies that are not on Microsoft 365.
--
-- One row per person (scope 'personal', user_id set) and at most one company
-- sender (scope 'company', user_id null) used where the company address would
-- otherwise be.
--
-- The password is SEALED by the API (netlify/lib/tenantSecret.mjs) with a key
-- that is not in the database. The browser never reads this table: RLS is on
-- with no policies, and the API's service role does all reads and writes.

create table if not exists public.smtp_mail_accounts (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('personal', 'company')),
  user_id uuid references auth.users (id) on delete cascade,
  provider text not null default 'other',
  email text not null,
  display_name text not null default '',
  host text not null,
  port integer not null check (port between 1 and 65535),
  security text not null default 'ssl' check (security in ('ssl', 'starttls')),
  username text not null,
  password_sealed text not null,
  connected_by uuid references auth.users (id) on delete set null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint smtp_scope_owner check ((scope = 'personal') = (user_id is not null))
);

create unique index if not exists smtp_mail_accounts_personal
  on public.smtp_mail_accounts (user_id) where scope = 'personal';
create unique index if not exists smtp_mail_accounts_company
  on public.smtp_mail_accounts ((true)) where scope = 'company';

alter table public.smtp_mail_accounts enable row level security;
revoke all on public.smtp_mail_accounts from anon, authenticated;
