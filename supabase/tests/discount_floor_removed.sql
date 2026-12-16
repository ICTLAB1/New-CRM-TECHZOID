/* ─────────────────────────────────────────────────────────────────────
   079, against a real Postgres: the floor stops blocking anything.

   This runs IMMEDIATELY AFTER discount_floor.sql, on the same database,
   with 079 applied in between. That order is the whole point. The file
   before this one has just proved, on this very fixture, that a line cut
   under its minimum could not be marked Sent; this one re-sends the same
   quotations and expects every one of them through. A test that only ran
   after the drop would pass just as happily against a database where the
   trigger had never existed, which proves nothing about the drop.

   The price book itself is NOT being switched off, and the last case
   says so: the minimum is still computed, to the paisa. It is a price to
   quote from now rather than a price nobody may go under.
   ───────────────────────────────────────────────────────────────────── */

\set ON_ERROR_STOP on

/* The same three helpers discount_floor.sql uses, on the same fixture
   rows, which are still in this database. They are redefined rather than
   shared because pg_temp belongs to one psql session and this is the
   next one. */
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

create or replace function pg_temp.line(p_rate numeric, p_disc numeric default 0, p_qty numeric default 1)
returns jsonb language sql immutable as $$
  select jsonb_build_array(jsonb_build_object(
    'id', 'line-1', 'sku', 'M365-BP',
    'priceBookItemId', '33333333-3333-3333-3333-333333333333',
    'qty', p_qty, 'rate', p_rate, 'disc', p_disc))
$$;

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
  v_n integer;
begin
  /* ── the lock is gone from the catalogue ── */
  select count(*) into v_n from pg_trigger
   where tgname = 'trg_enforce_discount_approval' and not tgisinternal;
  v_ok := pg_temp.check_case('the trigger is gone', v_n::text, '0') and v_ok;

  select count(*) into v_n from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'enforce_discount_approval';
  v_ok := pg_temp.check_case('the trigger function is gone', v_n::text, '0') and v_ok;

  /* The five calls the screens made. Dropped in the same migration, so a
     stale browser bundle gets "does not exist" rather than writing into a
     queue nobody reads. */
  select count(*) into v_n from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('request_discount_approval', 'decide_discount_approval',
                       'withdraw_discount_approval', 'my_discount_approvals',
                       'approval_lines', 'price_book_minimums');
  v_ok := pg_temp.check_case('the approval calls are gone', v_n::text, '0') and v_ok;

  /* ── EVERY CASE THE FILE BEFORE THIS ONE BLOCKED, NOW SENT ── */
  v_ok := pg_temp.check_case(
    'rate itself below the floor', pg_temp.send(pg_temp.line(900)), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'a rate over the floor, cut under it by the Disc column',
    pg_temp.send(pg_temp.line(1500, 30)), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'a document-wide percent discount under the floor',
    pg_temp.send(pg_temp.line(1200),
      '{"overallDiscType":"percent","overallDisc":20}'::jsonb), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'a document-wide amount discount under the floor',
    pg_temp.send(pg_temp.line(1200, 0, 2),
      '{"overallDiscType":"amount","overallDisc":400}'::jsonb), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'both discounts together', pg_temp.send(pg_temp.line(1300, 10),
      '{"overallDiscType":"percent","overallDisc":10}'::jsonb), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'a 100% discount, which used to be caught',
    pg_temp.send(pg_temp.line(5000, 100)), 'SENT') and v_ok;
  v_ok := pg_temp.check_case(
    'at the floor, which always went', pg_temp.send(pg_temp.line(1100)), 'SENT') and v_ok;

  /* ── and the price book still says what the floor WOULD have been ── */
  v_ok := pg_temp.check_case(
    'the minimum is still computed',
    public.min_selling_price(1000, 10)::text, '1100.00') and v_ok;

  /* ── the history is kept ──
     approval_audit_log is not in this fixture, which builds only the
     tables the trigger touched; discount_approvals is, and it is the one
     carrying the requests and their decisions. */
  select count(*) into v_n from information_schema.tables
   where table_schema = 'public' and table_name = 'discount_approvals';
  v_ok := pg_temp.check_case('the record of past approvals is kept', v_n::text, '1') and v_ok;

  if not v_ok then
    raise exception 'the discount floor was not fully removed — see the FAIL lines above';
  end if;
  raise notice 'the discount floor no longer blocks anything';
end $$;
