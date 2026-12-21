-- Console v2: roles, per-customer feature overrides, support desk tools,
-- announcements, platform settings, support access sessions, invoices.
-- Runs on every deploy: every statement is idempotent.

alter table platform_admins add column if not exists role text not null default 'owner';
do $$ begin
  alter table platform_admins add constraint platform_admins_role_ck check (role in ('owner','sales','support','accounts'));
exception when duplicate_object then null; end $$;

-- Per-customer feature changes on top of the plan: {"add":[...], "remove":[...]}.
alter table tenants add column if not exists feature_overrides jsonb not null default '{}'::jsonb;

alter table support_tickets add column if not exists tags text[] not null default '{}';
alter table support_tickets add column if not exists due_at timestamptz;

create table if not exists support_macros (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  body       text not null,
  created_by uuid references platform_admins(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  body        text not null default '',
  tone        text not null default 'info' check (tone in ('info','success','warning','critical')),
  audience    text not null default 'all' check (audience in ('all','plans','tenants')),
  plans       text[] not null default '{}',
  tenant_ids  uuid[] not null default '{}',
  link_label  text not null default '',
  link_url    text not null default '',
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz,
  active      boolean not null default true,
  created_by  uuid references platform_admins(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists platform_settings (
  key   text primary key,
  value jsonb not null default '{}'::jsonb
);

-- Signing in to a customer's CRM as ZoidFlow Support: one-time codes.
create table if not exists support_sessions (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  admin_id    uuid references platform_admins(id) on delete set null,
  reason      text not null default '',
  ticket_id   uuid references support_tickets(id) on delete set null,
  code_hash   text not null unique,
  minutes     int not null default 60,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

-- Invoices ZoidFlow raises on its customers (for a subscription or a charge).
create table if not exists platform_invoices (
  id              uuid primary key default gen_random_uuid(),
  number          text not null unique,
  tenant_id       uuid not null references tenants(id) on delete cascade,
  subscription_id uuid references subscriptions(id) on delete set null,
  charge_id       uuid references charges(id) on delete set null,
  issued_on       date not null default current_date,
  lines           jsonb not null default '[]'::jsonb,
  subtotal        numeric(14,2) not null default 0,
  gst             numeric(14,2) not null default 0,
  total           numeric(14,2) not null default 0,
  created_by      uuid references platform_admins(id) on delete set null,
  created_at      timestamptz not null default now()
);
create unique index if not exists platform_invoices_sub on platform_invoices (subscription_id) where subscription_id is not null;
create unique index if not exists platform_invoices_charge on platform_invoices (charge_id) where charge_id is not null;

revoke all on all tables in schema public from public;
