/* ─────────────────────────────────────────────────────────────────────
   083, against a real Postgres.

   The claims worth checking at this level, because nothing above the
   database can be relied on for them:

     - the same vendor invoice cannot be entered twice, which is what
       stops a bill being paid twice
     - two different vendors MAY both number an invoice 001
     - a bill outlives the purchase order it answered, keeping the PO's
       number as text
     - deleting one is privileged; an ordinary owner may not
   ───────────────────────────────────────────────────────────────────── */

\set ON_ERROR_STOP on
reset role;

/* pg_temp IS PER SESSION, and each file is run by its own psql. */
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

do $$
declare
  v_co   uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  v_sales uuid := '11111111-0000-0000-0000-00000000000b';
begin
  insert into public.purchase_orders(id, owner_id, company_id, data) values
    ('po-83', v_sales, v_co, jsonb_build_object('number', 'TZ/PO/2026-27/0083'))
  on conflict (id) do nothing;

  insert into public.purchase_bills
    (id, owner_id, company_id, po_id, po_number, vendor_name, vendor_gstin,
     invoice_no, invoice_date, taxable_value, cgst, sgst, igst, total)
  values
    ('pb-1', v_sales, v_co, 'po-83', 'TZ/PO/2026-27/0083',
     'Redington (India) Limited', '33AAACR5074P1ZK',
     'RED/26-27/5512', '2026-12-18', 100000, 0, 0, 18000, 118000);
end $$;

/* ── the same invoice, twice ─────────────────────────────────────── */
do $$
declare v_ok text := 'the duplicate was accepted';
begin
  begin
    insert into public.purchase_bills
      (id, owner_id, company_id, po_id, po_number, vendor_name, invoice_no, total)
    values
      ('pb-dup', '11111111-0000-0000-0000-00000000000b',
       'aaaaaaaa-0000-0000-0000-000000000001', 'po-83', 'TZ/PO/2026-27/0083',
       'REDINGTON (INDIA) LIMITED', 'red/26-27/5512', 118000);
  exception when unique_violation then
    v_ok := 'refused';
  end;
  /* Case and spelling must not be a way round it: a bill paid twice is
     the failure this index exists to prevent. */
  perform pg_temp.check_case('the same vendor invoice cannot be entered twice', v_ok, 'refused');
end $$;

/* ── two vendors may share a number ──────────────────────────────── */
do $$
declare v_ok text := 'refused';
begin
  begin
    insert into public.purchase_bills
      (id, owner_id, company_id, po_id, po_number, vendor_name, invoice_no, total)
    values
      ('pb-2', '11111111-0000-0000-0000-00000000000b',
       'aaaaaaaa-0000-0000-0000-000000000001', 'po-83', 'TZ/PO/2026-27/0083',
       'Ingram Micro India', 'RED/26-27/5512', 5000);
    v_ok := 'accepted';
  exception when unique_violation then
    v_ok := 'refused';
  end;
  perform pg_temp.check_case('two vendors may both use one invoice number', v_ok, 'accepted');
end $$;

/* ── the bill outlives the order ─────────────────────────────────── */
do $$
declare v_po text; v_number text;
begin
  delete from public.purchase_orders where id = 'po-83';
  select coalesce(po_id, 'null'), po_number into v_po, v_number
    from public.purchase_bills where id = 'pb-1';
  perform pg_temp.check_case('THE BILL SURVIVES ITS PURCHASE ORDER', v_po, 'null');
  /* And still says which order it answered — an invoice this company
     received is a fact that outlives the document that ordered it. */
  perform pg_temp.check_case('and still names the order', v_number, 'TZ/PO/2026-27/0083');
end $$;

/* ── deleting is privileged ──────────────────────────────────────── */
do $$
declare v_left int;
begin
  perform set_config('request.jwt.claim.sub', '11111111-0000-0000-0000-00000000000b', true);
  set local role authenticated;
  delete from public.purchase_bills where id = 'pb-1';
  reset role;
  select count(*) into v_left from public.purchase_bills where id = 'pb-1';
  perform pg_temp.check_case('an ordinary owner may not delete a purchase bill', v_left::text, '1');
end $$;

reset role;
