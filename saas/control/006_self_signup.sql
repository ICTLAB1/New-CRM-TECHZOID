-- Self-service trial sign-up: a customer registers on their own at
-- app.zoidflow.com, confirms their email, and their CRM is built on the
-- 14-day trial with them as the first Admin. No one on the ZoidFlow team
-- has to create them.

create table if not exists signups (
  id            uuid primary key default gen_random_uuid(),
  company_name  text not null,
  slug          text not null,
  admin_name    text not null default '',
  admin_email   text not null,
  password_hash text not null,
  token_hash    text not null,
  ip            text not null default '',
  tenant_id     uuid references tenants(id) on delete set null,
  verified_at   timestamptz,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now()
);
create index if not exists signups_token on signups (token_hash);
create index if not exists signups_email on signups (lower(admin_email));
create index if not exists signups_ip on signups (ip, created_at);

-- Owner-controlled, from the console's Settings page. On by default.
insert into platform_settings (key, value)
  values ('signup', '{"enabled":true,"trialDays":14,"seats":3}'::jsonb)
  on conflict (key) do nothing;

revoke all on all tables in schema public from public;
