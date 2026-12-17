-- 081 — money received before anything was billed, and the voucher for it.
--
-- WHAT WAS MISSING. A payment could only be recorded against an invoice.
-- An advance — a deposit against an order, half up front on a project —
-- had nowhere to go: the Payment Tracker records payments against bills,
-- and there is no bill yet. So the money sat in a bank statement and
-- nowhere in the CRM, and the customer got nothing back for it.
--
-- WHAT THIS IS NOT. The CRM already sends a payment acknowledgement, and
-- it says of itself, correctly, that it is "not a tax invoice or a receipt
-- voucher under GST". A receipt voucher IS that document: under section
-- 31(3)(d) of the CGST Act a registered person who receives an advance
-- must issue one, with the particulars Rule 50 prescribes. A cheerful
-- email a customer's accounts team files as one is a problem for them at
-- assessment, which is why the acknowledgement disclaims it and why this
-- table exists separately.
--
-- ── WHAT IS STORED AND WHAT IS NOT ──────────────────────────────────
--
-- THE SERIAL IS A COLUMN, not a key inside `data`, and it is unique per
-- company: Rule 50 wants a consecutive serial unique for a financial
-- year, and a receipt voucher series that repeats itself is the same
-- class of fault as a tax invoice series that does — it is the number the
-- customer quotes back and the number the return is filed under. The
-- database refuses the duplicate rather than trusting every caller.
--
-- THE CUSTOMER'S NAME IS COPIED ONTO THE ROW, as payment_bills does, and
-- the foreign key is ON DELETE SET NULL. A voucher issued to somebody is
-- a record of what this company did; it must outlive the customer row
-- without becoming anonymous.
--
-- THE TAX PARTICULARS LIVE IN `data`, because what belongs there depends
-- on the supply: an advance against goods and an advance against services
-- are treated differently, and the rate, the place of supply and the
-- reverse-charge flag are only sometimes determinable at the moment the
-- money arrives. The amount, the date and the serial are columns because
-- every voucher has them and the database sorts and totals by them.
--
-- ── WHO MAY SEE ONE ─────────────────────────────────────────────────
--
-- The ordinary rule for a record somebody is working: yours, or you are
-- privileged. Deleting is privileged only — a voucher is a tax document,
-- and cancelling one is a state, not a delete.
--
-- `anon` is granted nothing.
--
-- SCHEMA CHANGE: one table, its policies and indexes. Nothing existing is
-- dropped. Safe to re-run.

create table if not exists public.receipt_vouchers (
  id text primary key,
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  company_id uuid not null default public.default_company_id()
    references public.companies (id) on delete cascade,

  customer_id text references public.customers (id) on delete set null,
  -- Kept even when the customer row goes: see above.
  customer_name text not null default '',

  -- The serial. Rule 50 caps it at 16 characters and allows letters,
  -- numerals, hyphen and slash.
  number text not null,

  received_on date not null default current_date,
  amount numeric(14,2) not null default 0,
  currency text not null default 'INR',

  -- issued   — the money is in and the voucher has been raised
  -- adjusted — all of it has been set against invoices
  -- refunded — the supply did not happen and it went back (Rule 51)
  -- cancelled — raised in error. Never deleted: the serial stays used.
  state text not null default 'issued'
    check (state in ('issued', 'adjusted', 'refunded', 'cancelled')),

  -- How much of it has been set against invoices so far.
  adjusted numeric(14,2) not null default 0,

  -- Mode, reference, description of the supply, tax particulars, place of
  -- supply, reverse charge, and which invoices it has been set against.
  data jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One serial, once, per company. The constraint is what makes the number
-- trustworthy; nothing above the database is.
create unique index if not exists receipt_vouchers_number_idx
  on public.receipt_vouchers (company_id, number);

create index if not exists receipt_vouchers_customer_idx
  on public.receipt_vouchers (customer_id, received_on desc);
create index if not exists receipt_vouchers_company_idx
  on public.receipt_vouchers (company_id, state, received_on desc);

alter table public.receipt_vouchers enable row level security;

drop policy if exists "receipt_vouchers_select" on public.receipt_vouchers;
create policy "receipt_vouchers_select" on public.receipt_vouchers for select
  to authenticated
  using (public.is_member(company_id)
         and (owner_id = auth.uid() or public.is_privileged_in(company_id)));

drop policy if exists "receipt_vouchers_insert" on public.receipt_vouchers;
create policy "receipt_vouchers_insert" on public.receipt_vouchers for insert
  to authenticated
  with check (public.is_member(company_id) and owner_id = auth.uid());

drop policy if exists "receipt_vouchers_update" on public.receipt_vouchers;
create policy "receipt_vouchers_update" on public.receipt_vouchers for update
  to authenticated
  using (public.is_member(company_id)
         and (owner_id = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id));

-- DELETING IS PRIVILEGED. A voucher that was raised in error is
-- cancelled, which keeps its serial spent; an outright delete is for an
-- Admin cleaning up a test row.
drop policy if exists "receipt_vouchers_delete" on public.receipt_vouchers;
create policy "receipt_vouchers_delete" on public.receipt_vouchers for delete
  to authenticated
  using (public.is_privileged_in(company_id));

grant select, insert, update, delete on public.receipt_vouchers to authenticated;
revoke all on public.receipt_vouchers from anon;
