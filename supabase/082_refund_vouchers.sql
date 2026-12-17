-- 082 — the voucher for an advance that goes back.
--
-- WHY THE SAME TABLE. A refund voucher under Rule 51 wants almost exactly
-- what a receipt voucher under Rule 50 does: both parties, a serial, a
-- date, a description, an amount, the rate, the tax, the reverse-charge
-- answer and a signature. The one particular it adds — Rule 51(e), the
-- number and date of the receipt voucher it answers — is a reference, not
-- a new shape. Two tables with the same eleven columns would be two
-- places to change every time one of them moves.
--
-- SO IT IS A KIND, and the series keep the two apart: a receipt voucher
-- is numbered RV/26-27/0001 and a refund voucher RF/26-27/0001, each
-- consecutive and unique for a financial year within its own prefix. The
-- unique index from 081 is on (company_id, number) and needs no change,
-- because the prefixes differ.
--
-- GSTR-1 Table 13 wants the two ranges declared separately — row 6 for
-- receipt vouchers, row 8 for refund vouchers — which is a query filtered
-- by kind, not a reason for a second table.
--
-- SCHEMA CHANGE: one column with a default, one index. Nothing existing
-- is dropped and every existing row is a receipt voucher, which is what
-- they all are. Safe to re-run.

alter table public.receipt_vouchers
  add column if not exists kind text not null default 'receipt';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'receipt_vouchers_kind_check') then
    alter table public.receipt_vouchers
      add constraint receipt_vouchers_kind_check check (kind in ('receipt', 'refund'));
  end if;
end $$;

-- A refund points at the receipt it answers. Set null rather than cascade:
-- Rule 51(e) is satisfied by the NUMBER AND DATE, which are copied onto
-- the refund's own row in `data` — so a refund voucher stays a complete
-- document even if the row it was raised from is ever removed.
alter table public.receipt_vouchers
  add column if not exists against_id text
    references public.receipt_vouchers (id) on delete set null;

create index if not exists receipt_vouchers_kind_idx
  on public.receipt_vouchers (company_id, kind, received_on desc);
create index if not exists receipt_vouchers_against_idx
  on public.receipt_vouchers (against_id);
