/*
 * A purchase order must be approved by an Admin before it goes out.
 *
 * These run the real 077 against a real Postgres. Every claim the
 * migration's header makes is a case here, and the ones that matter are
 * the ones where somebody is TRYING to get round it: writing the
 * approval columns by hand, approving their own order, editing an order
 * after it was approved, and approving one that changed on the desk.
 *
 * `auth.uid()` is redefined to read a setting, so one session can be the
 * salesperson, then the Admin, then the salesperson again.
 */

create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;

do $$
declare
  v_co uuid := '11111111-1111-1111-1111-111111111111';
  v_sales uuid := '22222222-2222-2222-2222-222222222222';
  v_admin uuid := '33333333-3333-3333-3333-333333333333';
  v_mgr uuid := '44444444-4444-4444-4444-444444444444';
  v_appr uuid;
  v_state text;
  v_ref text;
  v_name text;
  v_print text;
  v_ok boolean;
  v_n int;
begin
  insert into public.companies(id) values (v_co) on conflict do nothing;
  insert into public.profiles(id, name) values
    (v_sales, 'Rahul Verma'), (v_admin, 'Abhinav Jain'), (v_mgr, 'Priya Nair')
    on conflict (id) do update set name = excluded.name;
  insert into public.company_members(user_id, company_id, role) values
    (v_sales, v_co, 'Sales'), (v_admin, v_co, 'Admin'), (v_mgr, v_co, 'Manager')
    on conflict do nothing;

  perform set_config('test.uid', v_sales::text, false);

  insert into public.purchase_orders(id, owner_id, company_id, data) values
    ('po-1', v_sales, v_co, jsonb_build_object(
       'number', 'TZ/PO/2026-27/0001',
       'vendorName', 'Redington (India) Limited',
       'currency', 'INR', 'taxType', 'gst',
       'items', jsonb_build_array(
         jsonb_build_object('id', '1', 'desc', 'HP ProBook 450', 'qty', 10, 'rate', 68000, 'gst', 18))));

  /* ── 1. a new order is a draft, whatever the insert said ─────────── */
  select approval_state into v_state from public.purchase_orders where id = 'po-1';
  if v_state <> 'draft' then raise exception 'FAIL 1: a new order is % not draft', v_state; end if;

  insert into public.purchase_orders(id, owner_id, company_id, approval_state, approved_by_name, data)
  values ('po-sneak', v_sales, v_co, 'approved', 'Abhinav Jain', '{"items":[]}'::jsonb);
  select approval_state, approved_by_name into v_state, v_name
    from public.purchase_orders where id = 'po-sneak';
  if v_state <> 'draft' or v_name is not null then
    raise exception 'FAIL 1b: an insert wrote itself an approval (% / %)', v_state, v_name;
  end if;

  /* ── 2. an ordinary update cannot move the approval columns ──────── */
  update public.purchase_orders
     set approval_state = 'approved', approved_by_name = 'Nobody', approved_at = now()
   where id = 'po-1';
  select approval_state into v_state from public.purchase_orders where id = 'po-1';
  if v_state <> 'draft' then
    raise exception 'FAIL 2: an UPDATE approved an order (%)', v_state;
  end if;

  /* ── 3. a salesperson asks, and it goes pending ───────────────────── */
  v_appr := public.request_po_approval('po-1', 'Stock for the Acme order.');
  select approval_state into v_state from public.purchase_orders where id = 'po-1';
  if v_state <> 'pending' then raise exception 'FAIL 3: asking left it %', v_state; end if;
  select state into v_state from public.purchase_order_approvals where id = v_appr;
  if v_state <> 'pending' then raise exception 'FAIL 3b: the request is %', v_state; end if;

  /* ── 4. asking twice is refused ───────────────────────────────────── */
  begin
    perform public.request_po_approval('po-1', 'again');
    raise exception 'FAIL 4: a second request was allowed';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  /* ── 5. the person who asked cannot decide their own request ─────── */
  begin
    perform public.decide_po_approval(v_appr, 'approved', null);
    raise exception 'FAIL 5: a salesperson approved their own purchase order';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  /* ── 6. nor can a Manager ─────────────────────────────────────────── */
  perform set_config('test.uid', v_mgr::text, false);
  begin
    perform public.decide_po_approval(v_appr, 'approved', null);
    raise exception 'FAIL 6: a Manager approved a purchase order';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  /* ── 7. a rejection has to say why ────────────────────────────────── */
  perform set_config('test.uid', v_admin::text, false);
  begin
    perform public.decide_po_approval(v_appr, 'rejected', '   ');
    raise exception 'FAIL 7: a rejection without a reason was accepted';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  /* ── 8. the Admin approves, and the order carries the record ─────── */
  perform public.decide_po_approval(v_appr, 'approved', 'Prices check out.');
  select approval_state, approved_by_name, approval_ref, approved_fingerprint
    into v_state, v_name, v_ref, v_print
    from public.purchase_orders where id = 'po-1';
  if v_state <> 'approved' then raise exception 'FAIL 8: still %', v_state; end if;
  if v_name <> 'Abhinav Jain' then raise exception 'FAIL 8b: approved by %', v_name; end if;
  if v_ref !~ '^[0-9A-F]{4}-[0-9A-F]{4}$' then raise exception 'FAIL 8c: ref is %', v_ref; end if;
  if v_print is null then raise exception 'FAIL 8d: no fingerprint was pinned'; end if;

  /* ── 9. editing the subject does NOT revoke it ────────────────────── */
  perform set_config('test.uid', v_sales::text, false);
  update public.purchase_orders
     set data = data || '{"subject":"Urgent - please confirm"}'::jsonb
   where id = 'po-1';
  select approval_state into v_state from public.purchase_orders where id = 'po-1';
  if v_state <> 'approved' then
    raise exception 'FAIL 9: a typo fix revoked the approval (%)', v_state;
  end if;

  /* ── 10. adding a zero to the rate DOES revoke it ─────────────────── */
  update public.purchase_orders
     set data = jsonb_set(data, '{items,0,rate}', '680000'::jsonb)
   where id = 'po-1';
  select approval_state, approved_by_name into v_state, v_name
    from public.purchase_orders where id = 'po-1';
  if v_state <> 'draft' then
    raise exception 'FAIL 10: ten times the price is still % ', v_state;
  end if;
  if v_name is not null then raise exception 'FAIL 10b: the approver is still named'; end if;

  select count(*) into v_n from public.purchase_order_approval_log
   where po_id = 'po-1' and action = 'revoked';
  if v_n <> 1 then raise exception 'FAIL 10c: % revocations logged', v_n; end if;

  /* ── 11. changing the supplier revokes it too ─────────────────────── */
  v_appr := public.request_po_approval('po-1', 'Repriced.');
  perform set_config('test.uid', v_admin::text, false);
  perform public.decide_po_approval(v_appr, 'approved', null);
  perform set_config('test.uid', v_sales::text, false);
  update public.purchase_orders
     set data = data || '{"vendorName":"Some Other Distributor"}'::jsonb
   where id = 'po-1';
  select approval_state into v_state from public.purchase_orders where id = 'po-1';
  if v_state <> 'draft' then raise exception 'FAIL 11: a new supplier is still %', v_state; end if;

  /* ── 12. an order edited on the desk cannot be approved ───────────── */
  v_appr := public.request_po_approval('po-1', 'Third time.');
  /* The trigger withdraws a pending request when the order is edited, so
     force the awkward case directly: the request still points at an old
     fingerprint. */
  update public.purchase_order_approvals set fingerprint = 'stale', state = 'pending'
   where id = v_appr;
  perform set_config('test.uid', v_admin::text, false);
  begin
    perform public.decide_po_approval(v_appr, 'approved', null);
    raise exception 'FAIL 12: an order that changed was approved anyway';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  /* ── 13. a decided request is not rewritten by a later edit ───────── */
  perform set_config('test.uid', v_sales::text, false);
  insert into public.purchase_orders(id, owner_id, company_id, data) values
    ('po-2', v_sales, v_co, jsonb_build_object(
       'number', 'TZ/PO/2026-27/0002', 'vendorName', 'Ingram Micro',
       'items', jsonb_build_array(jsonb_build_object('id', '1', 'desc', 'Dock', 'qty', 2, 'rate', 9000))));
  v_appr := public.request_po_approval('po-2', null);
  perform set_config('test.uid', v_admin::text, false);
  perform public.decide_po_approval(v_appr, 'approved', null);
  perform set_config('test.uid', v_sales::text, false);
  update public.purchase_orders
     set data = jsonb_set(data, '{items,0,qty}', '20'::jsonb) where id = 'po-2';
  select state into v_state from public.purchase_order_approvals where id = v_appr;
  if v_state <> 'approved' then
    raise exception 'FAIL 13: the decided request was rewritten to %', v_state;
  end if;
  select approval_state into v_state from public.purchase_orders where id = 'po-2';
  if v_state <> 'draft' then raise exception 'FAIL 13b: po-2 is %', v_state; end if;

  /* ── 14. withdrawing puts it back to a draft ──────────────────────── */
  v_appr := public.request_po_approval('po-2', 'Sorry, one more change.');
  perform public.withdraw_po_approval(v_appr);
  select approval_state into v_state from public.purchase_orders where id = 'po-2';
  if v_state <> 'draft' then raise exception 'FAIL 14: withdrawing left it %', v_state; end if;

  /* ── 15. a rejection says so on the order, with the reason kept ───── */
  v_appr := public.request_po_approval('po-2', null);
  perform set_config('test.uid', v_admin::text, false);
  perform public.decide_po_approval(v_appr, 'rejected', 'Get a second quote from Redington first.');
  select approval_state into v_state from public.purchase_orders where id = 'po-2';
  if v_state <> 'rejected' then raise exception 'FAIL 15: rejected order is %', v_state; end if;
  select decision_note into v_name from public.purchase_order_approvals where id = v_appr;
  if v_name not like 'Get a second quote%' then raise exception 'FAIL 15b: the reason was lost'; end if;

  /* ── 16. an Admin raising one is approved as they raise it ────────── */
  insert into public.purchase_orders(id, owner_id, company_id, data) values
    ('po-3', v_admin, v_co, jsonb_build_object(
       'number', 'TZ/PO/2026-27/0003', 'vendorName', 'Savex',
       'items', jsonb_build_array(jsonb_build_object('id', '1', 'desc', 'Switch', 'qty', 1, 'rate', 25000))));
  v_appr := public.request_po_approval('po-3', null);
  select approval_state, approved_by_name into v_state, v_name
    from public.purchase_orders where id = 'po-3';
  if v_state <> 'approved' then raise exception 'FAIL 16: an Admin''s own order is %', v_state; end if;
  if v_name <> 'Abhinav Jain' then raise exception 'FAIL 16b: nobody is named as approver'; end if;
  select count(*) into v_n from public.purchase_order_approval_log
   where po_id = 'po-3' and action = 'auto_approved';
  if v_n <> 1 then raise exception 'FAIL 16c: the self-approval was not logged'; end if;

  /* ── 17. an empty order has nothing to approve ────────────────────── */
  perform set_config('test.uid', v_sales::text, false);
  begin
    perform public.request_po_approval('po-sneak', null);
    raise exception 'FAIL 17: an order with no lines was sent for approval';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  /* ── 18. somebody else's order is not yours to send ───────────────── */
  insert into public.purchase_orders(id, owner_id, company_id, data) values
    ('po-4', v_admin, v_co, jsonb_build_object(
       'number', 'TZ/PO/2026-27/0004', 'vendorName', 'Savex',
       'items', jsonb_build_array(jsonb_build_object('id', '1', 'desc', 'Cable', 'qty', 5, 'rate', 400))));
  begin
    perform public.request_po_approval('po-4', null);
    raise exception 'FAIL 18: a salesperson sent somebody else''s order for approval';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;

  raise notice 'po_approval: all behavioural cases passed';
end $$;

/* ── 19. the grants ───────────────────────────────────────────────────
 *
 * Checked against the catalogue rather than by trying an UPDATE as the
 * role, because `authenticated` here is a bare role with no login and
 * the point is the privilege, not the session.
 */
do $$
declare
  v_bad text;
begin
  select string_agg(column_name, ', ') into v_bad
    from information_schema.column_privileges
   where grantee = 'authenticated' and table_schema = 'public'
     and table_name = 'purchase_orders' and privilege_type = 'UPDATE'
     and column_name in ('approval_state', 'approved_by', 'approved_at',
                         'approval_ref', 'approved_by_name', 'approved_fingerprint');
  if v_bad is not null then
    raise exception 'FAIL 19: authenticated may update % on purchase_orders', v_bad;
  end if;

  /* ...and the ones it DOES need are still there, or every save of every
     purchase order fails with a permission error. */
  select string_agg(c.column_name, ', ') into v_bad
    from (values ('id'), ('owner_id'), ('company_id'), ('customer_id'), ('data'), ('updated_at')) as c(column_name)
   where not exists (
     select 1 from information_schema.column_privileges p
      where p.grantee = 'authenticated' and p.table_schema = 'public'
        and p.table_name = 'purchase_orders' and p.privilege_type = 'UPDATE'
        and p.column_name = c.column_name);
  if v_bad is not null then
    raise exception 'FAIL 19b: authenticated cannot update %, so saving would fail', v_bad;
  end if;

  if has_table_privilege('authenticated', 'public.purchase_order_approvals', 'INSERT')
     or has_table_privilege('authenticated', 'public.purchase_order_approvals', 'UPDATE') then
    raise exception 'FAIL 19c: authenticated can write approval rows directly';
  end if;

  if has_table_privilege('authenticated', 'public.purchase_order_approval_log', 'UPDATE')
     or has_table_privilege('authenticated', 'public.purchase_order_approval_log', 'DELETE') then
    raise exception 'FAIL 19d: the audit log is not append-only';
  end if;

  raise notice 'po_approval: the grants hold';
end $$;
