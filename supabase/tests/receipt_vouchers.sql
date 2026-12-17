/* ─────────────────────────────────────────────────────────────────────
   081, against a real Postgres.

   Two claims here cannot be checked by reading the file:

   1. THE SERIAL IS UNIQUE PER COMPANY. A receipt voucher's number has to
      be consecutive and unique for a financial year, and the browser
      only suggests it. If the database will take the same number twice,
      two people recording an advance in the same minute each get a
      document with the same serial — and the duplicate is discovered
      when a return is filed.

   2. WHO MAY READ AND DELETE ONE. The ordinary rule — yours, or you are
      privileged — plus deleting reserved to privileged members, because
      a voucher raised in error is CANCELLED and a gap in a consecutive
      series is the thing an auditor asks about.

   Run with supabase/tests/run.sh. The checks run AS `authenticated`, not
   as postgres: a superuser bypasses row-level security.
   ───────────────────────────────────────────────────────────────────── */

\set ON_ERROR_STOP on

create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;

/* ── the cast ─────────────────────────────────────────────────────── */
insert into public.companies (id) values ('aaaaaaaa-0000-0000-0000-000000000001')
  on conflict do nothing;

insert into public.profiles (id) values
  ('11111111-0000-0000-0000-00000000000a'),   -- the Admin
  ('11111111-0000-0000-0000-00000000000b'),   -- the accountant who took the money
  ('11111111-0000-0000-0000-00000000000c')    -- another salesperson
  on conflict do nothing;

insert into public.company_members (user_id, company_id, role) values
  ('11111111-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', 'Admin'),
  ('11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001', 'Sales'),
  ('11111111-0000-0000-0000-00000000000c', 'aaaaaaaa-0000-0000-0000-000000000001', 'Sales')
  on conflict do nothing;

create or replace function pg_temp.be(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('test.uid', p_user::text, false);
  perform set_config('role', 'authenticated', false);
end $$;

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

create or replace function pg_temp.visible() returns integer
language plpgsql as $$
declare n integer;
begin
  select count(*)::integer into n from public.receipt_vouchers;
  return n;
exception when insufficient_privilege then
  return -1;
end $$;

/* ── the vouchers, written with the policies out of the way ───────── */
reset role;
insert into public.receipt_vouchers
  (id, owner_id, company_id, customer_name, number, received_on, amount, data) values
  ('rv-1', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
   'Acme Manufacturing India Pvt Ltd', 'RV/26-27/0001', '2026-12-17', 118000,
   '{"supply":"services","taxRate":18}');

/* ── 1. the serial cannot be spent twice ──────────────────────────── */
do $$
declare took boolean := false;
begin
  begin
    insert into public.receipt_vouchers
      (id, owner_id, company_id, customer_name, number, received_on, amount) values
      ('rv-2', '11111111-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001',
       'Somebody Else Ltd', 'RV/26-27/0001', '2026-12-18', 50000);
    took := true;
  exception when unique_violation then
    took := false;
  end;
  perform pg_temp.check_case(
    'THE SAME SERIAL CANNOT BE ISSUED TWICE IN ONE COMPANY',
    took::text, 'false');
end $$;

/* The same serial in ANOTHER company is fine: the series belongs to the
   company that issues it, not to the database. */
insert into public.companies (id) values ('aaaaaaaa-0000-0000-0000-000000000002')
  on conflict do nothing;
do $$
declare took boolean := false;
begin
  begin
    insert into public.receipt_vouchers
      (id, owner_id, company_id, customer_name, number, received_on, amount) values
      ('rv-other', '11111111-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000002',
       'A customer of the other company', 'RV/26-27/0001', '2026-12-18', 50000);
    took := true;
  exception when unique_violation then
    took := false;
  end;
  perform pg_temp.check_case(
    'another company may use the same serial',
    took::text, 'true');
end $$;

/* ── 2. who may read one ──────────────────────────────────────────── */
do $$
begin
  perform pg_temp.be('11111111-0000-0000-0000-00000000000b');
  perform pg_temp.check_case(
    'the accountant who raised it reads it',
    pg_temp.visible()::text, '1');
end $$;

do $$
begin
  perform pg_temp.be('11111111-0000-0000-0000-00000000000a');
  perform pg_temp.check_case(
    'an Admin reads it',
    pg_temp.visible()::text, '1');
end $$;

do $$
begin
  perform pg_temp.be('11111111-0000-0000-0000-00000000000c');
  perform pg_temp.check_case(
    'ANOTHER SALESPERSON DOES NOT READ SOMEBODY ELSE''S VOUCHER',
    pg_temp.visible()::text, '0');
end $$;

/* ── 3. who may delete one ────────────────────────────────────────── */
do $$
declare gone integer;
begin
  perform pg_temp.be('11111111-0000-0000-0000-00000000000b');
  delete from public.receipt_vouchers where id = 'rv-1';
  get diagnostics gone = row_count;
  /* A tax document is cancelled, not deleted, by whoever raised it. */
  perform pg_temp.check_case(
    'THE PERSON WHO RAISED IT CANNOT DELETE IT',
    gone::text, '0');
end $$;

do $$
declare gone integer;
begin
  perform pg_temp.be('11111111-0000-0000-0000-00000000000a');
  delete from public.receipt_vouchers where id = 'rv-1';
  get diagnostics gone = row_count;
  perform pg_temp.check_case('an Admin may delete one', gone::text, '1');
end $$;

/* ── 4. the states a voucher may be in ────────────────────────────── */
reset role;
do $$
declare took boolean := false;
begin
  begin
    insert into public.receipt_vouchers
      (id, owner_id, company_id, customer_name, number, received_on, amount, state) values
      ('rv-bad', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
       'Acme', 'RV/26-27/0099', '2026-12-18', 1000, 'vanished');
    took := true;
  exception when check_violation then
    took := false;
  end;
  perform pg_temp.check_case(
    'a state nobody defined is refused',
    took::text, 'false');
end $$;
