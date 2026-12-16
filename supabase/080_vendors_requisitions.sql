-- 080 — buying: a vendor master, a requirement, and the quotes that answer it.
--
-- WHAT THIS IS FOR. A salesperson has a requirement — fifty laptops, two
-- hundred licences — and needs prices from several distributors. Today that
-- happens on WhatsApp and in somebody's inbox: the prices are in a chat, the
-- comparison is in somebody's head, and six months later nobody can say why
-- that vendor was chosen. This gives the requirement a number, sends it to
-- the vendors as a document on the company's letterhead, takes the answers
-- back in one shape, and ends at the purchase order that already exists.
--
-- FOUR TABLES, in order of how much care they want:
--
--   1. vendors — the supplier master. Ordinary business data: a name, a
--      GSTIN, contacts, which brands they carry. The one thing it is NOT
--      is a price list; a vendor's prices live on the quotes they give.
--
--   2. requisitions — one requirement. Lines, quantities, a reply-by date, and the
--      customer enquiry behind it when there is one.
--
--   3. requisition_vendors — ONE ROW PER VENDOR ASKED, carrying that vendor's own
--      link. This is the table that does the security work in this file,
--      and the reason it exists rather than a list inside the requisition: a token
--      has to point at one vendor and one requirement, so that a link sent
--      to Ingram cannot be used to read what Redington quoted.
--
--   4. requisition_quotes — what a vendor answered, line by line. Costs. Admin and
--      Manager only, like every other cost in this database.
--
-- ON WHO MAY SEE A PRICE, because it is the risk in this file.
--
-- A vendor quote is this company's buying price. The rule everywhere else
-- in this schema is that cost is for Admin and Manager — price_book_search
-- has no cost column at all, and the costed one raises for anybody else.
-- requisition_quotes follows that rule: the select policy admits privileged members
-- only. A salesperson raises the requirement, sends it, sees who has
-- answered and when — and does not see the prices.
--
-- ON THE PUBLIC FORM. A vendor is a stranger with a link: no sign-in, no
-- account. `anon` is granted NOTHING in this file. The form is served and
-- submitted by the API with the service key, which looks the token up,
-- finds the one invite it belongs to, and reads or writes only that
-- vendor's row. A token is a secret that is never stored — only its hash —
-- exactly as portal_tokens has done since 021.
--
-- SCHEMA CHANGE: four tables, one check constraint widened, their policies
-- and indexes. Nothing existing is dropped. Safe to re-run.

create extension if not exists pgcrypto;

-- ── what a portal link may open ───────────────────────────────────────
-- 'requisition' joins 'documents' and 'onboarding'. The purpose is pinned when the
-- link is issued and cannot be changed afterwards — the trigger from 076
-- already enforces that and is not touched here.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'portal_tokens_purpose_check') then
    alter table public.portal_tokens drop constraint portal_tokens_purpose_check;
  end if;
  alter table public.portal_tokens
    add constraint portal_tokens_purpose_check
    check (purpose in ('documents', 'onboarding', 'requisition'));
end $$;

-- ── 1. the supplier master ────────────────────────────────────────────
-- Same shape as every other record table here: owned by somebody, all the
-- business fields in `data` in the camelCase the app uses.
create table if not exists public.vendors (
  id text primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  company_id uuid not null default public.default_company_id()
    references public.companies (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists vendors_company_idx on public.vendors (company_id);

alter table public.vendors enable row level security;

-- A SUPPLIER IS THE COMPANY'S, NOT ONE SALESPERSON'S. Unlike a customer,
-- which belongs to whoever is working it, a distributor is shared: everyone
-- raising a requirement needs to see the same list, or they will each type
-- their own "Ingram" and the comparison stops working. Any member reads;
-- any member may add one, because a requirement is blocked without it;
-- changing or removing one is privileged, because it is shared furniture.
drop policy if exists "vendors_select" on public.vendors;
create policy "vendors_select" on public.vendors for select
  to authenticated using (public.is_member(company_id));

drop policy if exists "vendors_insert" on public.vendors;
create policy "vendors_insert" on public.vendors for insert
  to authenticated with check (public.is_member(company_id) and owner_id = auth.uid());

drop policy if exists "vendors_update" on public.vendors;
create policy "vendors_update" on public.vendors for update
  to authenticated
  using (public.is_member(company_id) and (owner_id = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id));

drop policy if exists "vendors_delete" on public.vendors;
create policy "vendors_delete" on public.vendors for delete
  to authenticated using (public.is_privileged_in(company_id));

-- ── 2. the requirement ────────────────────────────────────────────────
create table if not exists public.requisitions (
  id text primary key,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  company_id uuid not null default public.default_company_id()
    references public.companies (id) on delete cascade,

  -- The enquiry this is being bought for, when there is one. Set null on
  -- delete rather than cascade: what was asked of vendors is a record of
  -- what this company did, and it outlives the customer row.
  customer_id text references public.customers (id) on delete set null,

  -- draft → sent → closed (no more answers) → awarded (a PO came out of it).
  -- 'cancelled' is for a requirement that went away; the vendors asked are
  -- still on file, because they spent time on it.
  state text not null default 'draft'
    check (state in ('draft', 'sent', 'closed', 'awarded', 'cancelled')),

  -- Lines, the reply-by date, the number, notes. Everything else.
  data jsonb not null default '{}'::jsonb,

  sent_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists requisitions_company_idx on public.requisitions (company_id, state, created_at desc);
create index if not exists requisitions_customer_idx on public.requisitions (customer_id);

alter table public.requisitions enable row level security;

-- The ordinary rule for a record somebody is working: yours, or you are
-- privileged. A requirement is one person's job until it is awarded.
drop policy if exists "requisitions_select" on public.requisitions;
create policy "requisitions_select" on public.requisitions for select
  to authenticated
  using (public.is_member(company_id) and (owner_id = auth.uid() or public.is_privileged_in(company_id)));

drop policy if exists "requisitions_insert" on public.requisitions;
create policy "requisitions_insert" on public.requisitions for insert
  to authenticated with check (public.is_member(company_id) and owner_id = auth.uid());

drop policy if exists "requisitions_update" on public.requisitions;
create policy "requisitions_update" on public.requisitions for update
  to authenticated
  using (public.is_member(company_id) and (owner_id = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id));

drop policy if exists "requisitions_delete" on public.requisitions;
create policy "requisitions_delete" on public.requisitions for delete
  to authenticated using (public.is_privileged_in(company_id));

-- ── 3. one vendor, asked ──────────────────────────────────────────────
-- THE TABLE THAT KEEPS THE VENDORS APART. One row per vendor per
-- requirement, each with its own token. The API resolves a link to exactly
-- one of these rows and never widens from there, so a vendor's link reaches
-- that vendor's form and nothing else.
create table if not exists public.requisition_vendors (
  id uuid primary key default gen_random_uuid(),
  requisition_id text not null references public.requisitions (id) on delete cascade,
  vendor_id text not null references public.vendors (id) on delete cascade,
  company_id uuid not null default public.default_company_id()
    references public.companies (id) on delete cascade,

  -- THE LINK'S SECRET IS NEVER STORED, only this hash of it — the same rule
  -- portal_tokens has followed since 021. A dump of this table does not
  -- open anybody's form.
  token_hash text not null,
  -- Where it was sent, as it was sent, so "they say they never got it" is
  -- answerable without guessing which address was on the record that day.
  sent_to text,
  sent_at timestamptz,
  opened_at timestamptz,
  responded_at timestamptz,
  -- Set when this vendor is deliberately dropped from the requirement.
  revoked_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),

  unique (requisition_id, vendor_id)
);

create index if not exists requisition_vendors_token_idx on public.requisition_vendors (token_hash);
create index if not exists requisition_vendors_requisition_idx on public.requisition_vendors (requisition_id);

alter table public.requisition_vendors enable row level security;

-- Who was asked and whether they answered is not a cost, so the person who
-- raised the requirement may see it. The prices are in the next table.
drop policy if exists "requisition_vendors_select" on public.requisition_vendors;
create policy "requisition_vendors_select" on public.requisition_vendors for select
  to authenticated
  using (exists (
    select 1 from public.requisitions r
     where r.id = requisition_vendors.requisition_id
       and public.is_member(r.company_id)
       and (r.owner_id = auth.uid() or public.is_privileged_in(r.company_id))));

drop policy if exists "requisition_vendors_write" on public.requisition_vendors;
create policy "requisition_vendors_write" on public.requisition_vendors for all
  to authenticated
  using (exists (
    select 1 from public.requisitions r
     where r.id = requisition_vendors.requisition_id
       and public.is_member(r.company_id)
       and (r.owner_id = auth.uid() or public.is_privileged_in(r.company_id))))
  with check (exists (
    select 1 from public.requisitions r
     where r.id = requisition_vendors.requisition_id
       and public.is_member(r.company_id)
       and (r.owner_id = auth.uid() or public.is_privileged_in(r.company_id))));

-- ── 4. what a vendor quoted ───────────────────────────────────────────
-- THESE ARE COSTS. Admin and Manager only, the same rule as the price
-- book's costed search and the margin reports.
create table if not exists public.requisition_quotes (
  id uuid primary key default gen_random_uuid(),
  requisition_id text not null references public.requisitions (id) on delete cascade,
  vendor_id text not null references public.vendors (id) on delete cascade,
  invite_id uuid references public.requisition_vendors (id) on delete set null,
  company_id uuid not null default public.default_company_id()
    references public.companies (id) on delete cascade,

  -- Per-line prices, currency, lead time, warranty, remarks, freight and
  -- duty, and whatever else the form collected — jsonb because what is
  -- worth asking differs between hardware and licences, and a column per
  -- field would mean a migration every time that changes.
  data jsonb not null default '{}'::jsonb,

  -- A vendor may send a revised quote. The latest wins in the comparison;
  -- the earlier ones stay, because "they quoted higher on Tuesday" is a
  -- fact somebody will want.
  revision integer not null default 1,

  -- Set when this quote's line is the one bought.
  awarded_at timestamptz,
  awarded_by uuid references public.profiles (id) on delete set null,

  submitted_at timestamptz not null default now(),
  submitted_ip inet,

  unique (requisition_id, vendor_id, revision)
);

create index if not exists requisition_quotes_requisition_idx on public.requisition_quotes (requisition_id, submitted_at desc);

alter table public.requisition_quotes enable row level security;

drop policy if exists "requisition_quotes_select" on public.requisition_quotes;
create policy "requisition_quotes_select" on public.requisition_quotes for select
  to authenticated using (public.is_privileged_in(company_id));

-- Writing one is the API's job through the vendor's link, which runs with
-- the service key and is not governed by these policies. An Admin may still
-- type a quote in by hand — vendors answer by phone — and award one.
drop policy if exists "requisition_quotes_write" on public.requisition_quotes;
create policy "requisition_quotes_write" on public.requisition_quotes for all
  to authenticated
  using (public.is_privileged_in(company_id))
  with check (public.is_privileged_in(company_id));

-- ── nothing for a signed-out caller, anywhere ─────────────────────────
revoke all on public.vendors from anon;
revoke all on public.requisitions from anon;
revoke all on public.requisition_vendors from anon;
revoke all on public.requisition_quotes from anon;

-- ── how many vendors have answered ────────────────────────────────────
-- A COUNT IS NOT A PRICE. The person who raised the requirement may know
-- that four of six have replied without being shown what they said, so this
-- reads requisition_quotes with the definer's rights and returns nothing but
-- numbers. It checks membership and ownership itself.
create or replace function public.requisition_response_counts(p_requisition text)
returns table (asked integer, answered integer, awarded integer)
language plpgsql stable security definer set search_path = public as $$
declare
  v_requisition public.requisitions%rowtype;
begin
  select * into v_requisition from public.requisitions where id = p_requisition;
  if not found then
    raise exception 'That requirement does not exist.' using errcode = 'no_data_found';
  end if;
  if not public.is_member(v_requisition.company_id)
     or (v_requisition.owner_id <> auth.uid() and not public.is_privileged_in(v_requisition.company_id)) then
    raise exception 'That requirement is not yours.' using errcode = 'insufficient_privilege';
  end if;

  return query
    select
      (select count(*)::integer from public.requisition_vendors i
        where i.requisition_id = p_requisition and i.revoked_at is null),
      (select count(distinct q.vendor_id)::integer from public.requisition_quotes q where q.requisition_id = p_requisition),
      (select count(*)::integer from public.requisition_quotes q
        where q.requisition_id = p_requisition and q.awarded_at is not null);
end $$;

grant execute on function public.requisition_response_counts(text) to authenticated;
revoke execute on function public.requisition_response_counts(text) from anon;
