/* The smallest world enforce_discount_approval() needs.
 *
 * NOT a copy of the schema. Only the tables and functions the trigger
 * actually touches, with the columns it actually reads — anything more
 * would be a second schema to keep in step with the first, which is the
 * kind of thing that rots quietly and then lies to you.
 *
 * `auth.role()` is stubbed to a plain authenticated user, because the
 * service_role path is a bypass and testing the bypass tests nothing. */

create extension if not exists pgcrypto;

create schema if not exists auth;
create or replace function auth.role() returns text language sql stable as $$ select 'authenticated'::text $$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select '44444444-4444-4444-4444-444444444444'::uuid $$;

create table public.quotes (
  id text primary key,
  company_id uuid not null,
  owner_id uuid,
  price_list_period text,
  data jsonb not null default '{}'::jsonb
);

create table public.price_lists (
  id uuid primary key,
  company_id uuid not null,
  oem text not null,
  period text not null,
  status text not null default 'draft'
);

create table public.price_list_items (
  id uuid primary key,
  company_id uuid not null,
  price_list_id uuid not null references public.price_lists(id),
  sku text not null,
  category text,
  reseller_price numeric not null default 0
);

create table public.oem_margin_rules (
  company_id uuid not null,
  oem text not null,
  category text,
  sku text,
  min_margin_pct numeric not null default 0
);

create table public.discount_approvals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid,
  quote_id text,
  state text not null default 'pending',
  lines jsonb default '[]'::jsonb,
  approved_lines jsonb default '[]'::jsonb
);

/* Verbatim from 056 — the floor itself is not what is under test here,
   and a different copy of it would make every case meaningless. */
create or replace function public.min_margin_pct(
  p_company uuid, p_oem text, p_category text, p_sku text
) returns numeric language sql stable security definer set search_path = public as $$
  select r.min_margin_pct
    from public.oem_margin_rules r
   where r.company_id = p_company
     and (lower(r.oem) = lower(p_oem) or r.oem = '*')
     and (r.category is null or lower(r.category) = lower(coalesce(p_category, '')))
     and (r.sku is null or lower(r.sku) = lower(coalesce(p_sku, '')))
   order by (r.sku is not null) desc,
            (r.category is not null) desc,
            (r.oem <> '*') desc
   limit 1
$$;

create or replace function public.min_selling_price(p_reseller numeric, p_margin_pct numeric)
returns numeric language sql immutable as $$
  select round(coalesce(p_reseller, 0) * (1 + coalesce(p_margin_pct, 0) / 100.0), 2)
$$;

/* ── what 076 needs, and nothing more ─────────────────────────────────
 * The portal link table as 021 left it, the two tables it references, and
 * the privilege-holding roles. `is_privileged()` is false here: these
 * cases are about grants and triggers, which an Admin does not bypass. */

create table if not exists public.profiles (id uuid primary key);

create table if not exists public.customers (
  id text primary key,
  owner_id uuid
);

create or replace function public.is_privileged() returns boolean
  language sql stable as $$ select false $$;

create table if not exists public.portal_tokens (
  id uuid primary key default gen_random_uuid(),
  customer_id text not null references public.customers (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label text not null default '',
  expires_at timestamptz not null default (now() + interval '30 days'),
  revoked_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  view_count integer not null default 0
);
alter table public.portal_tokens enable row level security;

create or replace function public.may_manage_customer(p_customer_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.customers c where c.id = p_customer_id);
$$;

/* 076 replaces this; it must exist first so the trigger can be attached. */
create or replace function public.portal_tokens_pin_identity() returns trigger
  language plpgsql set search_path = public as $$ begin return new; end; $$;

drop trigger if exists portal_tokens_pin_identity on public.portal_tokens;
create trigger portal_tokens_pin_identity before update on public.portal_tokens
  for each row execute function public.portal_tokens_pin_identity();

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;

/* SUPABASE'S OWN DEFAULT GRANTS, reproduced — and this is the difference
 * between a real test and a vacuous one.
 *
 * Supabase hands anon, authenticated and service_role full privileges on
 * every table created in `public` afterwards, through `alter default
 * privileges`. Without that here, a throwaway Postgres grants those roles
 * nothing at all, and "authenticated cannot read the password column"
 * passes because authenticated cannot read ANY column of ANY table — which
 * proves nothing about the revoke that is supposed to be doing the work.
 *
 * With it, 076's revokes are the only reason those checks pass, which is
 * the claim the test is making. */
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;

/* AND USAGE ON THE auth SCHEMA, which Supabase grants and a throwaway
 * Postgres does not. Every policy in this database is written in terms of
 * auth.uid(); without this, a test that runs AS the authenticated role
 * fails with "permission denied for schema auth" before any policy is
 * consulted, and the only tests that can pass are the ones run as a
 * superuser — which bypasses row-level security altogether and proves
 * nothing about it. Found by the first test that tried. */
grant usage on schema auth to anon, authenticated, service_role;

/* ── the world 077 needs ─────────────────────────────────────────────
 *
 * Companies and membership, because the purchase-order approval rules
 * are role rules: who asks, who decides, and who may not write the
 * columns that record it. `auth.uid()` is redefined by that test file to
 * read a setting, so one session can be a salesperson and then an Admin
 * without rebuilding the database.
 */

alter table public.profiles add column if not exists name text not null default '';

create table if not exists public.companies (id uuid primary key);

create table if not exists public.company_members (
  user_id uuid not null,
  company_id uuid not null,
  role text not null default 'Sales',
  primary key (user_id, company_id)
);

create or replace function public.is_member(p_company uuid)
returns boolean language sql stable as $$
  select exists (
    select 1 from public.company_members
     where user_id = auth.uid() and company_id = p_company)
$$;

create or replace function public.is_admin_in(p_company uuid)
returns boolean language sql stable as $$
  select exists (
    select 1 from public.company_members
     where user_id = auth.uid() and company_id = p_company and role = 'Admin')
$$;

create or replace function public.is_privileged_in(p_company uuid)
returns boolean language sql stable as $$
  select exists (
    select 1 from public.company_members
     where user_id = auth.uid() and company_id = p_company
       and role in ('Admin', 'Manager'))
$$;

create or replace function public.default_company_id()
returns uuid language sql stable as $$
  select company_id from public.company_members where user_id = auth.uid() limit 1
$$;

create table if not exists public.purchase_orders (
  id text primary key,
  owner_id uuid not null,
  company_id uuid,
  customer_id text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
