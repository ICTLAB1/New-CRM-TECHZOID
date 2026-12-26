/* The smallest world 086 needs.
 *
 * NOT a copy of the schema — only what the migration and its policy touch.
 * Five people: an Admin, the salesperson who owns the documents, a Manager,
 * an Accounts user, and an Admin of a rival company.
 */

create extension if not exists pgcrypto;

create schema if not exists auth;

/* The real auth.uid() reads the claim the API sets with SET LOCAL per
   transaction — api/lib/db.mjs. Same mechanism here, so the proof exercises
   the policy the way a request does. */
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create table public.companies (id uuid primary key, name text not null);
create table public.profiles (id uuid primary key, name text, email text, role text);
create table public.company_members (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null,
  role text not null,
  /* Production has this and default_company_id() orders by it, so a fixture
     without it hides any ordering mistake the live migration would make. */
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);

insert into public.companies values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'TechZoid'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Rival Co');

insert into public.profiles values
  ('11111111-1111-1111-1111-111111111111', 'The admin',    'admin@x',    'Admin'),
  ('22222222-2222-2222-2222-222222222222', 'The seller',   'sales@x',    'Sales'),
  ('33333333-3333-3333-3333-333333333333', 'The manager',  'manager@x',  'Manager'),
  ('44444444-4444-4444-4444-444444444444', 'The bookkeeper','accounts@x','Accounts'),
  ('55555555-5555-5555-5555-555555555555', 'Rival admin',  'rival@x',    'Admin');

insert into public.company_members values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 'Admin'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '22222222-2222-2222-2222-222222222222', 'Sales'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '33333333-3333-3333-3333-333333333333', 'Manager'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '44444444-4444-4444-4444-444444444444', 'Accounts'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '55555555-5555-5555-5555-555555555555', 'Admin');

create or replace function public.default_company_id() returns uuid language sql stable as $$
  select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid
$$;

create or replace function public.is_admin_in(p_company uuid)
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (
    select 1 from public.company_members
     where user_id = auth.uid() and company_id = p_company and role = 'Admin'
  )
$$;

create or replace function public.is_privileged() returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (
    select 1 from public.company_members
     where user_id = auth.uid() and role in ('Admin', 'Manager')
  )
$$;

/* The three document tables, with the owner policy they really have: the
   owner reads their own row. That is what made hiding cost in the UI
   worthless, and it stays true here so the proof is honest. */
create table public.quotes (
  id text primary key,
  owner_id uuid,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.proformas (like public.quotes including all);
create table public.orders (like public.quotes including all);

alter table public.quotes enable row level security;
create policy quotes_select on public.quotes for select
  using (owner_id = auth.uid() or public.is_privileged());
create policy quotes_write on public.quotes for all
  using (owner_id = auth.uid() or public.is_privileged())
  with check (owner_id = auth.uid() or public.is_privileged());
grant select, insert, update, delete on public.quotes, public.proformas, public.orders to authenticated;

/* Two quotations owned by the SALESPERSON, with costs on the lines exactly
   as they sit in the live database today. q2's cost is unreadable rubbish,
   which the migration must refuse to import and must not destroy. */
insert into public.quotes (id, owner_id, data) values
  ('q1', '22222222-2222-2222-2222-222222222222',
   '{"currency":"INR","items":[
      {"id":"a","desc":"M365 Business Standard","qty":25,"rate":1000,"cost":800},
      {"id":"b","desc":"Acrobat Pro","qty":2,"rate":2000,"cost":1500}
    ]}'::jsonb),
  ('q2', '22222222-2222-2222-2222-222222222222',
   '{"currency":"INR","items":[
      {"id":"c","desc":"Something","qty":1,"rate":500,"cost":"ask Rajesh"},
      {"id":"d","desc":"Another","qty":1,"rate":900,"cost":600}
    ]}'::jsonb);
