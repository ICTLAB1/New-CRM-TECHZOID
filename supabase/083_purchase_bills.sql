-- 083 — the vendor's invoice, against the purchase order it answers.
--
-- WHAT WAS MISSING. The CRM could raise a purchase order, get it
-- approved and record what turned up against it. What it could not do is
-- hold the INVOICE the vendor then sent. So the bill arrived by email,
-- somebody forwarded it to the accountant, and the only record that the
-- PO had been billed at all lived in a mailbox.
--
-- ASKED FOR: "कुछ भी बाय करने के लिए परचेज ऑर्डर प्लेस करना होगा. उस परचेज
-- ऑर्डर के अगेंस्ट जो भी इनवॉइस आएगा वो हमें अपलोड करना है परचेज सेक्शन में
-- ... ताकि मेरा अकाउंटेंट उस PDF को डाउनलोड कर सके और इनवॉइस अपने सिस्टम
-- में एंट्री कर सके. तो सारे इनवॉइसेस एक ही जगह पे होने चाहिए एज पर द
-- परचेज ऑर्डर."
--
-- ── EVERY BILL BELONGS TO A PURCHASE ORDER ──────────────────────────
--
-- `po_id` is NOT NULL. That is the rule the business asked for, written
-- where it cannot be forgotten: nothing is bought without a purchase
-- order, so there is no such thing here as a vendor invoice that answers
-- nothing. A bill whose PO is later deleted keeps `po_number`, because
-- an invoice this company received is a fact that must outlive the
-- document that ordered it — hence ON DELETE SET NULL on the id and a
-- plain text column beside it.
--
-- ── WHY THE TAX FIGURES ARE COLUMNS ─────────────────────────────────
--
-- The accountant enters these in Tally. Taxable value, CGST, SGST, IGST
-- and the total are what a purchase entry needs, and they are what
-- anybody will want to total by vendor or by month for a return. A
-- figure inside a JSON blob is a figure nothing can sum without reading
-- every row, so each one is a numeric column the database can add up.
--
-- CESS AND ROUNDING LIVE IN `data`: real but uncommon, and a column for
-- every possible head would be a table nobody could read.
--
-- ── WHAT IS PAID GOES IN `data`, LIKE payment_bills ─────────────────
--
-- Payments are a LIST of events, each with its own date, mode and
-- reference, exactly as the receivable side stores them. `amount_paid`
-- is kept as a column beside them so a payables total does not mean
-- unpacking JSON for every row — written from the list, never typed.
--
-- ── ONE INVOICE, ONCE ───────────────────────────────────────────────
--
-- A vendor's invoice number is unique for that vendor, and entering the
-- same bill twice is how a company pays it twice. The unique index is on
-- the company, the vendor and the number — not on the number alone, as
-- two vendors may both number an invoice 001.
--
-- ── WHO MAY SEE ONE ─────────────────────────────────────────────────
--
-- The ordinary rule: yours, or you are privileged. Deleting is
-- privileged only — a purchase bill is an accounting record, and the
-- person who uploaded it is not the person who should be able to make it
-- disappear.
--
-- `anon` is granted nothing.
--
-- SCHEMA CHANGE: one table, its policies and indexes. Nothing existing is
-- dropped. Safe to re-run.

create table if not exists public.purchase_bills (
  id text primary key,
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  company_id uuid not null default public.default_company_id()
    references public.companies (id) on delete cascade,

  -- THE PURCHASE ORDER THIS ANSWERS. Nothing is bought without one.
  po_id text references public.purchase_orders (id) on delete set null,
  -- Kept even when the order goes: see above.
  po_number text not null default '',

  vendor_id text,
  vendor_name text not null default '',
  vendor_gstin text not null default '',

  -- The vendor's own number and date, as printed on their invoice.
  invoice_no text not null,
  invoice_date date not null default current_date,
  due_date date,

  -- What the accountant enters. Taxable + the three heads should equal
  -- the total; the application says so when they do not, rather than the
  -- database refusing a bill that a vendor really did print that way.
  taxable_value numeric(14,2) not null default 0,
  cgst numeric(14,2) not null default 0,
  sgst numeric(14,2) not null default 0,
  igst numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  currency text not null default 'INR',

  amount_paid numeric(14,2) not null default 0,

  -- open      — received, not yet paid in full
  -- paid      — settled
  -- disputed  — queried with the vendor, not to be paid yet
  -- cancelled — entered in error. Kept, so the number stays accounted for.
  status text not null default 'open'
    check (status in ('open', 'paid', 'disputed', 'cancelled')),

  -- payments[], notes, cess, rounding, place of supply, reverse charge.
  data jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One invoice from one vendor, once. This is what stops a bill being
-- paid twice; nothing above the database can be relied on for it.
create unique index if not exists purchase_bills_number_idx
  on public.purchase_bills (company_id, lower(vendor_name), lower(invoice_no));

create index if not exists purchase_bills_po_idx
  on public.purchase_bills (po_id, invoice_date desc);
create index if not exists purchase_bills_company_idx
  on public.purchase_bills (company_id, status, invoice_date desc);
create index if not exists purchase_bills_vendor_idx
  on public.purchase_bills (company_id, lower(vendor_name), invoice_date desc);

alter table public.purchase_bills enable row level security;

drop policy if exists "purchase_bills_select" on public.purchase_bills;
create policy "purchase_bills_select" on public.purchase_bills for select
  to authenticated
  using (public.is_member(company_id)
         and (owner_id = auth.uid() or public.is_privileged_in(company_id)));

drop policy if exists "purchase_bills_insert" on public.purchase_bills;
create policy "purchase_bills_insert" on public.purchase_bills for insert
  to authenticated
  with check (public.is_member(company_id) and owner_id = auth.uid());

drop policy if exists "purchase_bills_update" on public.purchase_bills;
create policy "purchase_bills_update" on public.purchase_bills for update
  to authenticated
  using (public.is_member(company_id)
         and (owner_id = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id));

-- DELETING IS PRIVILEGED. A bill entered in error is cancelled, which
-- keeps it on the record; an outright delete is for an Admin clearing a
-- test row.
drop policy if exists "purchase_bills_delete" on public.purchase_bills;
create policy "purchase_bills_delete" on public.purchase_bills for delete
  to authenticated
  using (public.is_privileged_in(company_id));

grant select, insert, update, delete on public.purchase_bills to authenticated;
revoke all on public.purchase_bills from anon;
