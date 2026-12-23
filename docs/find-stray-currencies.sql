-- ============================================================
--  Which records are filed in a currency this business does not trade in?
--
--  TechZoid trades in INR, USD and AED. Everything else got onto a record
--  back when every picker offered the full ISO list of 131 currencies —
--  for example Mirvan Enterprises Ltd, filed in Zambian kwacha, whose
--  every document and receipt voucher therefore prints in kwacha.
--
--  READ ONLY. Nothing here writes, locks or changes a row. Run it against
--  the live database and read the result; the fixes are at the bottom,
--  commented out, and are discussed before anyone runs them.
--
--  Currency lives in two shapes in this schema, so both are checked:
--    - inside the `data` JSONB blob  (customers, quotes, orders, vendors)
--    - as a column of its own        (deals, leads, vouchers, bills, …)
--
--  A record with NO currency at all is NOT reported. Blank means "never
--  set", which every reader already treats as rupees; it is the default
--  on the columns and the fallback in the app. Reporting those would bury
--  the handful that are genuinely wrong under hundreds that are merely
--  unset — and a blank is not what put kwacha on a customer.
-- ============================================================

with allowed as (select unnest(array['INR','USD','AED']) as code),

stray as (

  --  ── currency inside the JSONB blob ──────────────────────────────
  select 'customers' as table_name, c.id::text as record_id,
         coalesce(c.data ->> 'company', c.data ->> 'contact', '(no name)') as label,
         upper(btrim(c.data ->> 'currency')) as currency,
         c.updated_at
    from public.customers c
   where nullif(btrim(c.data ->> 'currency'), '') is not null
     and upper(btrim(c.data ->> 'currency')) not in (select code from allowed)

  union all
  select 'vendors', v.id::text,
         coalesce(v.data ->> 'name', v.data ->> 'company', '(no name)'),
         upper(btrim(v.data ->> 'currency')), v.updated_at
    from public.vendors v
   where nullif(btrim(v.data ->> 'currency'), '') is not null
     and upper(btrim(v.data ->> 'currency')) not in (select code from allowed)

  union all
  select 'quotes', q.id::text,
         coalesce(q.data ->> 'number', q.id::text),
         upper(btrim(q.data ->> 'currency')), q.updated_at
    from public.quotes q
   where nullif(btrim(q.data ->> 'currency'), '') is not null
     and upper(btrim(q.data ->> 'currency')) not in (select code from allowed)

  union all
  select 'orders', o.id::text,
         coalesce(o.data ->> 'number', o.id::text),
         upper(btrim(o.data ->> 'currency')), o.updated_at
    from public.orders o
   where nullif(btrim(o.data ->> 'currency'), '') is not null
     and upper(btrim(o.data ->> 'currency')) not in (select code from allowed)

  --  ── currency as a column of its own ─────────────────────────────
  union all
  select 'deals', d.id::text, coalesce(d.data ->> 'title', d.id::text),
         upper(btrim(d.currency)), d.updated_at
    from public.deals d
   where nullif(btrim(d.currency), '') is not null
     and upper(btrim(d.currency)) not in (select code from allowed)

  union all
  select 'leads', l.id::text, coalesce(l.data ->> 'company', l.id::text),
         upper(btrim(l.currency)), l.updated_at
    from public.leads l
   where nullif(btrim(l.currency), '') is not null
     and upper(btrim(l.currency)) not in (select code from allowed)

  union all
  select 'receipt_vouchers', r.id::text, coalesce(r.number, r.id::text),
         upper(btrim(r.currency)), r.updated_at
    from public.receipt_vouchers r
   where nullif(btrim(r.currency), '') is not null
     and upper(btrim(r.currency)) not in (select code from allowed)

  union all
  select 'payment_bills', b.id::text, b.id::text,
         upper(btrim(b.currency)), b.updated_at
    from public.payment_bills b
   where nullif(btrim(b.currency), '') is not null
     and upper(btrim(b.currency)) not in (select code from allowed)

  union all
  select 'payment_receipts', p.id::text, p.id::text,
         upper(btrim(p.currency)), p.updated_at
    from public.payment_receipts p
   where nullif(btrim(p.currency), '') is not null
     and upper(btrim(p.currency)) not in (select code from allowed)

  union all
  select 'purchase_bills', pb.id::text, pb.id::text,
         upper(btrim(pb.currency)), pb.updated_at
    from public.purchase_bills pb
   where nullif(btrim(pb.currency), '') is not null
     and upper(btrim(pb.currency)) not in (select code from allowed)

  union all
  --  price_list_items is only ever inserted, never edited in place, so
  --  it carries created_at and no updated_at. Same meaning here.
  select 'price_list_items', pli.id::text, pli.id::text,
         upper(btrim(pli.currency)), pli.created_at
    from public.price_list_items pli
   where nullif(btrim(pli.currency), '') is not null
     and upper(btrim(pli.currency)) not in (select code from allowed)
)

select table_name, currency, count(*) as records,
       min(label)   as example_name,
       min(record_id) as example_id,
       max(updated_at) as last_touched
  from stray
 group by table_name, currency
 order by records desc, table_name, currency;


-- ============================================================
--  Every stray record, one row each — run this once the summary
--  above shows the problem is small enough to look through.
-- ============================================================
--  (Re-run the query above with this final block instead of the
--   grouped select:)
--
--    select table_name, currency, record_id, label, last_touched
--      from stray order by table_name, currency, label;


-- ============================================================
--  THE FIX — NOT RUN HERE, AND NOT TO BE RUN UNREAD.
--
--  Changing a currency code does NOT convert the money. A customer
--  moved from ZMW to INR keeps every figure exactly as it was; a
--  34,810 that meant kwacha now means rupees. That is right only
--  where the currency was wrong and the figures were always rupees
--  — which is the likely story for a code nobody chose on purpose,
--  but it is a story to confirm per record, not to assume for all.
--
--  Where the figures really were in that currency, the money has to
--  be converted at the rate of the day, and that is a decision for
--  whoever owns the account, not a mass update.
--
--  So: look at the list first, decide per record, and only then run
--  something like this — one table and one code at a time, inside a
--  transaction, with the select re-run before the commit.
--
--    begin;
--      update public.customers
--         set data = jsonb_set(data, '{currency}', '"INR"'),
--             updated_at = now()
--       where id = 'the-one-id-you-just-looked-at';
--      -- re-run the select above, confirm, then:
--    commit;   -- or: rollback;
-- ============================================================
