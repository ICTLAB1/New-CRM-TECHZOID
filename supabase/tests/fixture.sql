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
