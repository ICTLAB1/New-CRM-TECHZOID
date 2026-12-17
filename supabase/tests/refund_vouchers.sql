/* ─────────────────────────────────────────────────────────────────────
   082, against a real Postgres.

   The claims worth checking: a refund voucher takes its own series
   without colliding with the receipt vouchers in the same company, the
   kind is constrained to the two that exist, and the link back to the
   receipt survives that receipt being removed — because Rule 51(e) is
   satisfied by the number and date, which are copied onto the refund.
   ───────────────────────────────────────────────────────────────────── */

\set ON_ERROR_STOP on
reset role;

/* pg_temp IS PER SESSION, and each file is run by its own psql. The
   helpers from the 081 test are not here; redefining is cheaper than a
   shared schema that would then outlive the run. */
create or replace function pg_temp.check_case(p_name text, p_got text, p_want text)
returns boolean language plpgsql as $$
begin
  if p_got = p_want then
    raise notice 'ok    %  (%)', p_name, p_got;
    return true;
  end if;
  raise warning 'FAIL  %  expected % but got %', p_name, p_want, p_got;
  return false;
end $$;

insert into public.receipt_vouchers
  (id, owner_id, company_id, customer_name, number, received_on, amount, kind, data) values
  ('rv-9', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
   'Acme Manufacturing India Pvt Ltd', 'RV/26-27/0009', '2026-12-17', 118000, 'receipt',
   '{"supply":"services","taxRate":18}');

/* ── 1. the refund's own series does not collide ──────────────────── */
do $$
declare took boolean := false;
begin
  begin
    insert into public.receipt_vouchers
      (id, owner_id, company_id, customer_name, number, received_on, amount, kind, against_id, data) values
      ('rf-1', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
       'Acme Manufacturing India Pvt Ltd', 'RF/26-27/0001', '2027-01-12', 118000, 'refund', 'rv-9',
       '{"againstNumber":"RV/26-27/0009","againstDate":"2026-12-17"}');
    took := true;
  exception when others then
    took := false;
  end;
  perform pg_temp.check_case(
    'a refund voucher takes its own series beside the receipts',
    took::text, 'true');
end $$;

/* ── 2. a kind nobody defined is refused ──────────────────────────── */
do $$
declare took boolean := false;
begin
  begin
    insert into public.receipt_vouchers
      (id, owner_id, company_id, customer_name, number, received_on, amount, kind) values
      ('rf-bad', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
       'Acme', 'RF/26-27/0099', '2027-01-12', 1000, 'credit-note');
    took := true;
  exception when check_violation then
    took := false;
  end;
  perform pg_temp.check_case('a kind nobody defined is refused', took::text, 'false');
end $$;

/* ── 3. the refund outlives the receipt it answers ────────────────── */
do $$
declare still integer;
begin
  delete from public.receipt_vouchers where id = 'rv-9';
  select count(*)::integer into still from public.receipt_vouchers where id = 'rf-1';
  /* Rule 51(e) is satisfied by the number and date, which are on the
     refund's own row — so it is still a complete document. */
  perform pg_temp.check_case(
    'THE REFUND SURVIVES THE RECEIPT BEING REMOVED',
    still::text, '1');
end $$;

do $$
declare keeps text;
begin
  select data ->> 'againstNumber' into keeps from public.receipt_vouchers where id = 'rf-1';
  perform pg_temp.check_case(
    'and it still names the receipt it answered',
    keeps, 'RV/26-27/0009');
end $$;
