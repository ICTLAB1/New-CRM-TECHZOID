-- 076 — asking a customer for what Microsoft needs, and recording the
-- tenant that comes back.
--
-- THREE THINGS, in order of how much care they want:
--
--   1. portal_tokens gains a `purpose`. The same link machinery — a secret
--      that is never stored, an expiry, a revoke button — now opens either
--      the customer's documents or an onboarding form, and WHICH ONE IS
--      FIXED WHEN THE LINK IS ISSUED. A link in somebody's inbox must keep
--      meaning what it meant when it was sent, which is the rule 021
--      already enforces for the customer it points at; the trigger there is
--      extended to cover this column for the same reason.
--
--   2. tenant_onboarding holds what the customer filled in. Ordinary
--      business data: a company name, an address, a tax number, three
--      preferred domain names. Nothing secret.
--
--   3. customer_tenants holds the tenant we then created — and the first
--      global administrator's password.
--
-- ON THAT PASSWORD, because it is the whole risk in this file.
--
-- It is a credential for a system that is not ours, belonging to a customer
-- who is trusting us with it. Holding it at all was a decision taken by the
-- owner of this CRM with the alternatives in front of them — deliver it and
-- purge, hold it until first sign-in, or keep it indefinitely — and keeping
-- it is what was chosen. This schema implements that and makes the
-- consequences as small as a schema can:
--
--   · The column holds CIPHERTEXT, sealed in the API with a key that lives
--     in the environment and never in the database. A dump of this database
--     is not a set of working credentials. The API refuses to write a
--     password at all if the key is absent, rather than falling back to
--     plaintext.
--
--   · Reading one back is logged in tenant_secret_reads — who, when, which
--     record. Not to stop anybody; to make it answerable afterwards.
--
--   · `anon` is granted nothing anywhere in this file, and the portal
--     endpoints that a customer's browser reaches never select from
--     customer_tenants at all.
--
-- SCHEMA CHANGE: one column added, three tables, their policies, one
-- trigger function replaced. Nothing existing is dropped. Safe to re-run.

create extension if not exists pgcrypto;

-- ── 1. what a portal link opens ───────────────────────────────────────

alter table public.portal_tokens
  add column if not exists purpose text not null default 'documents';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'portal_tokens_purpose_check'
  ) then
    alter table public.portal_tokens
      add constraint portal_tokens_purpose_check
      check (purpose in ('documents', 'onboarding'));
  end if;
end $$;

-- 021 pinned the customer, the secret and who issued it. The purpose joins
-- them, and for the same reason: a link sent to a purchase manager to fill
-- in a form must not become a link that shows them every quotation on the
-- account. Replaced rather than added to, so there is one definition.
-- `set search_path = public` is NOT decoration and must survive every
-- rewrite of this function: 026 added it to close a search-path hijack on a
-- trigger that runs with the writer's privileges. An earlier draft of this
-- file replaced the function without it and would have quietly reopened
-- that, which is exactly how a hardening fix gets lost — in a later file
-- about something else.
create or replace function public.portal_tokens_pin_identity()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.customer_id is distinct from old.customer_id
     or new.token_hash is distinct from old.token_hash
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at
     or new.purpose is distinct from old.purpose then
    raise exception 'A portal link cannot be repointed. Revoke it and issue a new one.';
  end if;
  return new;
end;
$$;

revoke all on function public.portal_tokens_pin_identity() from public, anon;

-- ── 2. what the customer filled in ────────────────────────────────────

create table if not exists public.tenant_onboarding (
  id uuid primary key default gen_random_uuid(),

  customer_id text not null references public.customers (id) on delete cascade,

  -- The link it arrived through, so a submission can be traced back to the
  -- request it answered. Set null rather than cascade: the answers outlive
  -- the link, and deleting an expired link must not delete the reply.
  token_id uuid references public.portal_tokens (id) on delete set null,

  -- 'new' — create a tenant for them; 'existing' — add licences to the one
  -- they already have. Which was chosen decides which fields were asked.
  path text not null default 'new' check (path in ('new', 'existing')),

  -- Every answer, as the form collected it. jsonb because the field set is
  -- Microsoft's and changes when theirs does; a column per field would mean
  -- a migration every time they add one, and old rows that lie about what
  -- was asked. Nothing secret goes in here.
  answers jsonb not null default '{}'::jsonb,

  -- Set when a salesperson has copied these onto the customer record, so
  -- the panel can stop asking. Not a deletion: what the customer actually
  -- said is worth keeping next to what we did with it.
  applied_at timestamptz,
  applied_by uuid references public.profiles (id) on delete set null,

  submitted_at timestamptz not null default now(),
  -- Kept for support, not for analytics: "they say they submitted it on
  -- Tuesday" is answerable, and nothing here is used to track anybody.
  submitted_ip inet
);

create index if not exists tenant_onboarding_customer_idx
  on public.tenant_onboarding (customer_id, submitted_at desc);

alter table public.tenant_onboarding enable row level security;

drop policy if exists "tenant_onboarding_select" on public.tenant_onboarding;
create policy "tenant_onboarding_select" on public.tenant_onboarding for select
  to authenticated
  using (public.may_manage_customer(customer_id));

-- No insert policy for authenticated, and that is deliberate: these rows
-- are written by the portal endpoint under the service role, from a form
-- the customer filled in. Nobody signed in to the CRM creates one.
drop policy if exists "tenant_onboarding_update" on public.tenant_onboarding;
create policy "tenant_onboarding_update" on public.tenant_onboarding for update
  to authenticated
  using (public.may_manage_customer(customer_id))
  with check (public.may_manage_customer(customer_id));

drop policy if exists "tenant_onboarding_delete" on public.tenant_onboarding;
create policy "tenant_onboarding_delete" on public.tenant_onboarding for delete
  to authenticated
  using (public.may_manage_customer(customer_id));

revoke all on table public.tenant_onboarding from anon;

-- ── 3. the tenant we created ──────────────────────────────────────────

create table if not exists public.customer_tenants (
  id uuid primary key default gen_random_uuid(),

  customer_id text not null references public.customers (id) on delete cascade,

  -- The directory GUID. Checked here as well as in the browser, because a
  -- mistyped tenant ID looks recorded and is discovered to be wrong months
  -- later by somebody raising a support case.
  tenant_id text not null
    check (tenant_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),

  -- The permanent yourname.onmicrosoft.com address, and the first global
  -- administrator's sign-in name.
  tenant_domain text not null,
  admin_user text not null,

  -- Which order this was created for. Free text: it may be a quotation
  -- number, a sales order, or a line in a purchase order.
  order_ref text not null default '',
  notes text not null default '',

  -- THE PASSWORD, SEALED. Base64 of an AES-256-GCM envelope produced in the
  -- API; the key is an environment secret. There is no path from SQL to the
  -- plaintext, and `pgcrypto` is NOT used for it on purpose — a key stored
  -- beside the data it protects is a filing decision, not encryption.
  --
  -- Null means no password is held, which is a normal state: a tenant
  -- recorded after the customer already changed it needs none.
  admin_secret text,
  secret_set_at timestamptz,

  welcome_sent_at timestamptz,
  welcome_sent_to text,

  -- Set when somebody confirms the customer has changed the password. Until
  -- then the panel says, in those words, that this CRM is holding a live
  -- credential for somebody else's system.
  handed_over_at timestamptz,

  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- One row per tenant. A customer may have more than one — a holding
  -- company with two subsidiaries does — but the same tenant twice is a
  -- duplicate, not a second tenant.
  unique (customer_id, tenant_id)
);

create index if not exists customer_tenants_customer_idx
  on public.customer_tenants (customer_id, created_at desc);

alter table public.customer_tenants enable row level security;

drop policy if exists "customer_tenants_select" on public.customer_tenants;
create policy "customer_tenants_select" on public.customer_tenants for select
  to authenticated
  using (public.may_manage_customer(customer_id));

drop policy if exists "customer_tenants_insert" on public.customer_tenants;
create policy "customer_tenants_insert" on public.customer_tenants for insert
  to authenticated
  with check (public.may_manage_customer(customer_id) and created_by = auth.uid());

drop policy if exists "customer_tenants_update" on public.customer_tenants;
create policy "customer_tenants_update" on public.customer_tenants for update
  to authenticated
  using (public.may_manage_customer(customer_id))
  with check (public.may_manage_customer(customer_id));

drop policy if exists "customer_tenants_delete" on public.customer_tenants;
create policy "customer_tenants_delete" on public.customer_tenants for delete
  to authenticated
  using (public.may_manage_customer(customer_id));

revoke all on table public.customer_tenants from anon;

-- THE SEALED PASSWORD IS NOT REACHABLE BY A SIGNED-IN BROWSER, and making
-- that true takes more than it looks.
--
-- A column-level REVOKE cannot claw back a table-level GRANT. Supabase
-- hands `authenticated` privileges on every new table in `public` through
-- `alter default privileges`, so this table arrives with table-wide SELECT
-- and UPDATE already granted, and
--
--     revoke select (admin_secret) on public.customer_tenants from authenticated;
--
-- is accepted, changes nothing, and leaves the column readable. That is
-- what this file did until a test built on Supabase's own default grants
-- asked the database rather than the author.
--
-- The idiom that works is the other way round: take the table-level
-- privilege away, then grant back the columns by name. The password is
-- simply not in the list, so reading it has to go through the endpoint —
-- which is the thing that writes tenant_secret_reads.
--
-- THE COST, written down because it will be paid by whoever adds the next
-- column: a column added to this table later is NOT granted to
-- authenticated automatically, and the panel will not see it until it is
-- added below.
revoke select, insert, update on public.customer_tenants from authenticated;

grant select (
  id, customer_id, tenant_id, tenant_domain, admin_user, order_ref, notes,
  secret_set_at, welcome_sent_at, welcome_sent_to, handed_over_at,
  created_by, created_at, updated_at
) on public.customer_tenants to authenticated;

grant insert (
  id, customer_id, tenant_id, tenant_domain, admin_user, order_ref, notes,
  created_by
) on public.customer_tenants to authenticated;

grant update (
  tenant_domain, admin_user, order_ref, notes,
  welcome_sent_at, welcome_sent_to, handed_over_at
) on public.customer_tenants to authenticated;

-- `secret_set_at` is readable but not writable: the panel has to be able to
-- say "a password is held" without being able to claim one was set that
-- never was, or clear the mark on one that is still there.

-- ── who looked at a password ──────────────────────────────────────────

create table if not exists public.tenant_secret_reads (
  id uuid primary key default gen_random_uuid(),
  tenant_row_id uuid not null references public.customer_tenants (id) on delete cascade,
  read_by uuid references public.profiles (id) on delete set null,
  read_at timestamptz not null default now(),
  -- 'reveal' — somebody pressed the button; 'welcome' — the welcome mail
  -- was built, which needs the plaintext to put it in the body.
  reason text not null default 'reveal' check (reason in ('reveal', 'welcome'))
);

create index if not exists tenant_secret_reads_row_idx
  on public.tenant_secret_reads (tenant_row_id, read_at desc);

alter table public.tenant_secret_reads enable row level security;

-- Readable by whoever may manage the customer, so the panel can show "last
-- revealed by Priya on Tuesday" without a round trip to an admin. Written
-- only by the endpoint, under the service role — a log a user can write is
-- a log that can be made to say the wrong thing, and one they can delete is
-- not a log at all.
drop policy if exists "tenant_secret_reads_select" on public.tenant_secret_reads;
create policy "tenant_secret_reads_select" on public.tenant_secret_reads for select
  to authenticated
  using (exists (
    select 1 from public.customer_tenants t
    where t.id = tenant_row_id and public.may_manage_customer(t.customer_id)
  ));

revoke all on table public.tenant_secret_reads from anon;

-- updated_at, so the panel can say when a record was last touched without
-- every caller remembering to set it.
create or replace function public.customer_tenants_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.customer_tenants_touch() from public, anon;

drop trigger if exists customer_tenants_touch on public.customer_tenants;
create trigger customer_tenants_touch
  before update on public.customer_tenants
  for each row execute function public.customer_tenants_touch();
