-- SaaS control plane — the ONE database that knows about every customer.
--
-- Each customer (a "workspace") gets its own, separate CRM database built
-- from supabase/ exactly as TechZoid's was, and empty. This database never
-- holds a single CRM record. It holds only: who the customers are, what
-- they bought, how many users, until when, what they paid, and who on the
-- platform side changed what.
--
-- Nothing here is reachable from a customer's browser. Only the platform
-- endpoints (/api/platform/*) read or write it, and only for a signed-in
-- platform admin. Safe to re-run.

create extension if not exists pgcrypto;

-- ── people who run the platform (you) ────────────────────────────────
create table if not exists platform_admins (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  name          text not null default '',
  password_hash text not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);

-- ── what can be sold ─────────────────────────────────────────────────
create table if not exists plans (
  code                 text primary key,            -- 'standard', 'professional', 'trial'
  name                 text not null,
  price_per_user_month numeric(12,2) not null default 0,  -- list price, before GST
  currency             text not null default 'INR',
  min_users            int not null default 1,
  three_year_discount  numeric(5,2) not null default 20,  -- % off for a 36-month term
  features             jsonb not null default '[]'::jsonb,
  active               boolean not null default true,
  sort                 int not null default 0
);

insert into plans (code, name, price_per_user_month, min_users, three_year_discount, features, sort) values
  ('trial',        'Free trial (14 days)',   0,    1, 0,  '["All features","Up to 3 users"]', 0),
  ('standard',     'Standard',               999,  3, 20, '["Customers & pipeline","Quotations, proformas, POs","Renewals & payment tracker","Reports"]', 1),
  ('professional', 'Professional',           1499, 5, 20, '["Everything in Standard","Outbound campaigns","WhatsApp automation","Price book & approvals","Priority support"]', 2)
on conflict (code) do nothing;

-- ── customers ────────────────────────────────────────────────────────
create table if not exists tenants (
  id             uuid primary key default gen_random_uuid(),
  -- The workspace code customers type at sign-in and that rides on every
  -- link (?w=acme). Lowercase letters, digits, hyphen. Never changes —
  -- links already sent depend on it.
  slug           text not null unique check (slug ~ '^[a-z][a-z0-9-]{2,30}$'),
  company_name   text not null,
  contact_name   text not null default '',
  contact_email  text not null default '',
  contact_phone  text not null default '',
  gstin          text not null default '',
  billing_address text not null default '',
  db_name        text not null unique check (db_name ~ '^crm_t_[a-z0-9_]{3,40}$'),
  status         text not null default 'provisioning'
                 check (status in ('provisioning','ready','failed','archived')),
  provision_error text,
  suspended      boolean not null default false,
  suspended_reason text not null default '',
  -- What the customer's users see: product name, colour. Their own logo and
  -- letterhead live in their own CRM settings, set by their admin.
  branding       jsonb not null default '{}'::jsonb,
  -- Per-customer server settings (their own WhatsApp / IndiaMART keys etc.),
  -- overlaid on the server environment only while serving that customer.
  -- Values whose names end in _KEY/_TOKEN/_SECRET are sealed before storage.
  env            jsonb not null default '{}'::jsonb,
  admin_email    text not null default '',
  notes          text not null default '',
  created_at     timestamptz not null default now(),
  created_by     uuid references platform_admins(id) on delete set null
);

-- ── what each customer bought ────────────────────────────────────────
-- One row per term. A renewal is a NEW row starting the day after the
-- previous one ends, so history is never overwritten. Adding seats mid-term
-- edits `seats` on the current row and is recorded in audit_log + charges.
create table if not exists subscriptions (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references tenants(id) on delete cascade,
  plan_code            text not null references plans(code),
  term_months          int not null check (term_months in (0, 1, 12, 24, 36)),
  seats                int not null check (seats between 1 and 10000),
  starts_on            date not null,
  ends_on              date not null,
  price_per_user_month numeric(12,2) not null default 0,  -- the price actually agreed
  currency             text not null default 'INR',
  amount               numeric(14,2) not null default 0,  -- before GST, for the whole term
  cancelled            boolean not null default false,
  invoice_ref          text not null default '',
  notes                text not null default '',
  created_at           timestamptz not null default now(),
  created_by           uuid references platform_admins(id) on delete set null,
  check (ends_on >= starts_on)
);
create index if not exists subscriptions_tenant on subscriptions (tenant_id, starts_on);

-- Money owed for something other than a whole term: extra seats mid-term,
-- onboarding, customisation work.
create table if not exists charges (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  subscription_id uuid references subscriptions(id) on delete set null,
  kind        text not null check (kind in ('seats','onboarding','customisation','other')),
  description text not null default '',
  amount      numeric(14,2) not null,
  currency    text not null default 'INR',
  created_at  timestamptz not null default now(),
  created_by  uuid references platform_admins(id) on delete set null
);

create table if not exists payments (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  amount      numeric(14,2) not null check (amount > 0),
  currency    text not null default 'INR',
  paid_on     date not null default current_date,
  mode        text not null default '',     -- NEFT / UPI / cheque
  reference   text not null default '',
  notes       text not null default '',
  created_at  timestamptz not null default now(),
  created_by  uuid references platform_admins(id) on delete set null
);

create table if not exists audit_log (
  id         bigserial primary key,
  tenant_id  uuid references tenants(id) on delete set null,
  actor      uuid references platform_admins(id) on delete set null,
  action     text not null,
  detail     jsonb not null default '{}'::jsonb,
  at         timestamptz not null default now()
);
create index if not exists audit_log_tenant on audit_log (tenant_id, at desc);

-- Nobody but the API's own login reads this database.
revoke all on all tables in schema public from public;
