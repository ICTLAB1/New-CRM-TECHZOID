/* ─────────────────────────────────────────────────────────────────────
   enforce_discount_approval(), against a real Postgres.

   WHY THIS EXISTS AS SQL AND NOT AS A VITEST FILE. The rule is a trigger,
   and the thing that was wrong with it for four migrations was arithmetic
   inside that trigger. A JavaScript test of a JavaScript re-statement of
   the rule would have passed the whole time: it is the SQL that let a
   quotation out a quarter below its floor, so it is the SQL that has to
   be run.

   Run it with supabase/tests/run.sh, which starts a throwaway server,
   builds the few tables the function touches, loads 056 and 075, and
   executes this. It prints one line per case and fails loudly.
   ───────────────────────────────────────────────────────────────────── */

\set ON_ERROR_STOP on

/* ── a company, an active list, one item, one margin rule ─────────────
   reseller 1000 at a 10% minimum margin, so the floor is 1100.00. */
insert into public.oem_margin_rules (company_id, oem, min_margin_pct)
values ('11111111-1111-1111-1111-111111111111', '*', 10);

insert into public.price_lists (id, company_id, oem, period, status)
values ('22222222-2222-2222-2222-222222222222',
        '11111111-1111-1111-1111-111111111111', 'Microsoft', '2026-12', 'active');

insert into public.price_list_items (id, company_id, price_list_id, sku, category, reseller_price)
values ('33333333-3333-3333-3333-333333333333',
        '11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222', 'M365-BP', 'Licence', 1000);

do $$
declare
  v_floor numeric := public.min_selling_price(1000, 10);
begin
  if v_floor <> 1100.00 then
    raise exception 'the fixture is wrong: floor came out at % rather than 1100', v_floor;
  end if;
  raise notice 'floor for the fixture item: %', v_floor;
end $$;

/* A quotation, as the editor stores one. `send()` moves it to Sent, which
   is what the trigger fires on, and reports whether it was allowed. */
create or replace function pg_temp.send(p_items jsonb, p_overall jsonb default '{}'::jsonb)
returns text language plpgsql as $$
declare
  v_id text := 'q-' || gen_random_uuid()::text;
begin
  insert into public.quotes (id, company_id, owner_id, data)
  values (v_id, '11111111-1111-1111-1111-111111111111',
          '44444444-4444-4444-4444-444444444444',
          jsonb_build_object('status', 'Draft', 'items', p_items) || p_overall);
  update public.quotes set data = jsonb_set(data, '{status}', '"Sent"') where id = v_id;
  return 'SENT';
exception when check_violation then
  return 'BLOCKED';
end $$;

/* One line from the price book, at a rate, with a Disc %. */
create or replace function pg_temp.line(p_rate numeric, p_disc numeric default 0, p_qty numeric default 1)
returns jsonb language sql immutable as $$
  select jsonb_build_array(jsonb_build_object(
    'id', 'line-1', 'sku', 'M365-BP',
    'priceBookItemId', '33333333-3333-3333-3333-333333333333',
    'qty', p_qty, 'rate', p_rate, 'disc', p_disc))
$$;

/* ── the cases ──────────────────────────────────────────────────────── */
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
  v_ok boolean := true;
begin
  /* ── what always worked ── */
  v_ok := pg_temp.check_case(
    'at the floor, no discount', pg_temp.send(pg_temp.line(1100)), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'above the floor', pg_temp.send(pg_temp.line(1500)), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'rate itself below the floor', pg_temp.send(pg_temp.line(900)), 'BLOCKED') and v_ok;

  /* ── THE HOLE THIS MIGRATION CLOSES ── */
  v_ok := pg_temp.check_case(
    'A RATE OVER THE FLOOR, CUT UNDER IT BY THE DISC COLUMN',
    pg_temp.send(pg_temp.line(1500, 30)), 'BLOCKED') and v_ok;     -- 1050, under 1100
  v_ok := pg_temp.check_case(
    'the same line with a discount that keeps it above the floor',
    pg_temp.send(pg_temp.line(1500, 25)), 'SENT') and v_ok;        -- 1125, over 1100
  v_ok := pg_temp.check_case(
    'a discount that lands exactly on the floor',
    pg_temp.send(pg_temp.line(2200, 50)), 'SENT') and v_ok;        -- net 1100.00
  v_ok := pg_temp.check_case(
    'a discount a rupee under the floor',
    pg_temp.send(pg_temp.line(2200, 50.05)), 'BLOCKED') and v_ok;  -- net 1098.90

  /* ── and the document-wide one ── */
  v_ok := pg_temp.check_case(
    'A DOCUMENT-WIDE PERCENT DISCOUNT UNDER THE FLOOR',
    pg_temp.send(pg_temp.line(1200),
      '{"overallDiscType":"percent","overallDisc":20}'::jsonb), 'BLOCKED') and v_ok;  -- net 960
  v_ok := pg_temp.check_case(
    'a document-wide percent discount that stays above it',
    pg_temp.send(pg_temp.line(1500),
      '{"overallDiscType":"percent","overallDisc":20}'::jsonb), 'SENT') and v_ok;     -- net 1200
  v_ok := pg_temp.check_case(
    'A DOCUMENT-WIDE AMOUNT DISCOUNT UNDER THE FLOOR',
    pg_temp.send(pg_temp.line(1200, 0, 2),
      '{"overallDiscType":"amount","overallDisc":400}'::jsonb), 'BLOCKED') and v_ok;  -- net 1000 each
  v_ok := pg_temp.check_case(
    'BOTH DISCOUNTS TOGETHER',
    pg_temp.send(pg_temp.line(1300, 10),
      '{"overallDiscType":"percent","overallDisc":10}'::jsonb), 'BLOCKED') and v_ok;  -- 1170, then 1053

  /* ── the rules that must not have changed ── */
  v_ok := pg_temp.check_case(
    'a hand-typed line has no floor at all',
    pg_temp.send(jsonb_build_array(jsonb_build_object(
      'id', 'line-1', 'sku', 'TYPED', 'qty', 1, 'rate', 1, 'disc', 90))), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'a negative Disc % cannot lift a line over its floor',
    pg_temp.send(pg_temp.line(900, -50)), 'BLOCKED') and v_ok;
  v_ok := pg_temp.check_case(
    'a 100% discount is caught, not divided by zero',
    pg_temp.send(pg_temp.line(5000, 100)), 'BLOCKED') and v_ok;

  if not v_ok then
    raise exception 'the discount floor does not hold — see the FAIL lines above';
  end if;
  raise notice 'all discount-floor cases held';
end $$;
