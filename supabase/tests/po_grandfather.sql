/*
 * The one-off sweep for orders that were already out when approval was
 * introduced.
 *
 * The cases that matter are the ones where it must NOT fire: on a draft,
 * on a cancelled order, on anything raised after the cut-off, on a
 * company where the caller is not an Admin, and on a second run. A sweep
 * that quietly became a bulk approve button would undo 077 entirely.
 *
 * Runs after po_approval.sql, so auth.uid() already reads test.uid and
 * the company, the profiles and the members are in place.
 */

do $$
declare
  v_co uuid := '11111111-1111-1111-1111-111111111111';
  v_other uuid := '55555555-5555-5555-5555-555555555555';
  v_sales uuid := '22222222-2222-2222-2222-222222222222';
  v_admin uuid := '33333333-3333-3333-3333-333333333333';
  v_n int;
  v_state text;
  v_name text;
  v_note text;
begin
  insert into public.companies(id) values (v_other) on conflict do nothing;
  /* The salesperson is an Admin of a SECOND company, to prove the sweep
     is scoped per company and not per caller. */
  insert into public.company_members(user_id, company_id, role)
    values (v_sales, v_other, 'Admin') on conflict do nothing;

  perform set_config('test.uid', v_sales::text, false);

  insert into public.purchase_orders(id, owner_id, company_id, created_at, data) values
    ('old-issued', v_sales, v_co, now() - interval '90 days', jsonb_build_object(
       'number', 'TZ/PO/2025-26/0101', 'status', 'Issued', 'vendorName', 'Redington',
       'items', jsonb_build_array(jsonb_build_object('id','1','desc','Laptop','qty',4,'rate',60000)))),
    ('old-received', v_sales, v_co, now() - interval '60 days', jsonb_build_object(
       'number', 'TZ/PO/2025-26/0102', 'status', 'Received', 'vendorName', 'Ingram',
       'items', jsonb_build_array(jsonb_build_object('id','1','desc','Dock','qty',2,'rate',9000)))),
    ('old-draft', v_sales, v_co, now() - interval '30 days', jsonb_build_object(
       'number', 'TZ/PO/2025-26/0103', 'status', 'Draft', 'vendorName', 'Savex',
       'items', jsonb_build_array(jsonb_build_object('id','1','desc','Cable','qty',9,'rate',300)))),
    ('old-cancelled', v_sales, v_co, now() - interval '20 days', jsonb_build_object(
       'number', 'TZ/PO/2025-26/0104', 'status', 'Cancelled', 'vendorName', 'Savex',
       'items', jsonb_build_array(jsonb_build_object('id','1','desc','Mouse','qty',5,'rate',500)))),
    ('other-co', v_sales, v_other, now() - interval '45 days', jsonb_build_object(
       'number', 'OTHER/PO/0001', 'status', 'Issued', 'vendorName', 'Somebody',
       'items', jsonb_build_array(jsonb_build_object('id','1','desc','Thing','qty',1,'rate',100))));

  /* ── 1. a salesperson sweeps nothing in the company they sell for ── */
  v_n := public.grandfather_po_approvals();
  if v_n <> 1 then
    raise exception 'FAIL 1: a Sales user swept % orders (expected only their own company''s 1)', v_n;
  end if;
  select approval_state into v_state from public.purchase_orders where id = 'old-issued';
  if v_state <> 'draft' then
    raise exception 'FAIL 1b: a non-Admin authorised another company''s order (%)', v_state;
  end if;
  select approval_state into v_state from public.purchase_orders where id = 'other-co';
  if v_state <> 'approved' then
    raise exception 'FAIL 1c: their own company''s order was not swept (%)', v_state;
  end if;

  /* ── 2. the Admin sweeps the two that went out, and only those ───── */
  perform set_config('test.uid', v_admin::text, false);
  v_n := public.legacy_po_count();
  if v_n <> 2 then raise exception 'FAIL 2: the count says %, expected 2', v_n; end if;

  v_n := public.grandfather_po_approvals();
  if v_n <> 2 then raise exception 'FAIL 2b: swept %, expected 2', v_n; end if;

  select approval_state, approved_by_name into v_state, v_name
    from public.purchase_orders where id = 'old-issued';
  if v_state <> 'approved' then raise exception 'FAIL 2c: issued order is %', v_state; end if;
  if v_name <> 'Abhinav Jain' then raise exception 'FAIL 2d: named % as approver', v_name; end if;

  select approval_state into v_state from public.purchase_orders where id = 'old-draft';
  if v_state <> 'draft' then raise exception 'FAIL 2e: a DRAFT was authorised (%)', v_state; end if;

  select approval_state into v_state from public.purchase_orders where id = 'old-cancelled';
  if v_state <> 'draft' then raise exception 'FAIL 2f: a CANCELLED order was authorised (%)', v_state; end if;

  /* ── 3. the record says what it is ───────────────────────────────── */
  select decision_note into v_note
    from public.purchase_order_approvals where po_id = 'old-issued';
  if v_note not like '%not reviewed individually%' then
    raise exception 'FAIL 3: the record does not say it was a bulk authorisation (%)', v_note;
  end if;
  select count(*) into v_n from public.purchase_order_approval_log
   where po_id = 'old-issued' and action = 'grandfathered';
  if v_n <> 1 then raise exception 'FAIL 3b: logged as something other than grandfathered'; end if;
  select count(*) into v_n from public.purchase_order_approval_log
   where po_id = 'old-issued' and action = 'approved';
  if v_n <> 0 then raise exception 'FAIL 3c: logged as an ordinary approval as well'; end if;

  /* ── 4. running it again takes nothing ───────────────────────────── */
  v_n := public.grandfather_po_approvals();
  if v_n <> 0 then raise exception 'FAIL 4: a second run swept % more', v_n; end if;

  /* ── 5. AND IT CANNOT REACH ANYTHING NEW ─────────────────────────── */
  insert into public.purchase_orders(id, owner_id, company_id, data) values
    ('brand-new', v_sales, v_co, jsonb_build_object(
       'number', 'TZ/PO/2026-27/0500', 'status', 'Issued', 'vendorName', 'Redington',
       'items', jsonb_build_array(jsonb_build_object('id','1','desc','Server','qty',1,'rate',400000))));
  v_n := public.grandfather_po_approvals();
  if v_n <> 0 then raise exception 'FAIL 5: the sweep took an order raised after the cut-off'; end if;
  select approval_state into v_state from public.purchase_orders where id = 'brand-new';
  if v_state <> 'draft' then
    raise exception 'FAIL 5b: a new order was authorised without anybody deciding (%)', v_state;
  end if;

  /* ── 6. the cut-off does not move when the migration is re-run ───── */
  /* 078 is idempotent; re-running its insert must not re-seed the row,
     or every order raised since would fall inside the window. */
  insert into public.po_approval_grandfather(only_row) values (true) on conflict (only_row) do nothing;
  v_n := public.grandfather_po_approvals();
  if v_n <> 0 then raise exception 'FAIL 6: re-running the migration moved the cut-off forward'; end if;

  /* ── 7. a swept order is a real approval: edit it and it lapses ──── */
  update public.purchase_orders
     set data = jsonb_set(data, '{items,0,rate}', '600000'::jsonb) where id = 'old-issued';
  select approval_state into v_state from public.purchase_orders where id = 'old-issued';
  if v_state <> 'draft' then
    raise exception 'FAIL 7: a grandfathered approval survived the price being changed (%)', v_state;
  end if;

  raise notice 'po_grandfather: all cases passed';
end $$;

do $$
begin
  if has_table_privilege('authenticated', 'public.po_approval_grandfather', 'UPDATE')
     or has_table_privilege('authenticated', 'public.po_approval_grandfather', 'INSERT') then
    raise exception 'FAIL 8: a browser can move the cut-off';
  end if;
  raise notice 'po_grandfather: the cut-off is not writable';
end $$;
