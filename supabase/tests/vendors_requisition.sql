/* ─────────────────────────────────────────────────────────────────────
   080, against a real Postgres.

   The question this file answers is WHO CAN SEE A BUYING PRICE. Every
   other claim in 080 is ordinary bookkeeping; that one is the reason the
   tables are split the way they are, and it is a claim about row-level
   security, which cannot be checked by reading it.

   Three people: an Admin, a salesperson who raised the requirement, and
   a salesperson from the same company who did not. Run with
   supabase/tests/run.sh.
   ───────────────────────────────────────────────────────────────────── */

\set ON_ERROR_STOP on

/* auth.uid() reads a setting, so one session can be the Admin, then the
   salesperson, then another salesperson. And the checks below run AS the
   `authenticated` role, not as postgres: a superuser bypasses row-level
   security, so a test run as one proves nothing about a policy. The
   fixture has already given that role Supabase's own default grants, so
   the policies are the only thing standing in the way. */
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('test.uid', true), '')::uuid
$$;

/* ── the cast ─────────────────────────────────────────────────────── */
insert into public.companies (id) values ('aaaaaaaa-0000-0000-0000-000000000001')
  on conflict do nothing;

insert into public.profiles (id) values
  ('11111111-0000-0000-0000-00000000000a'),   -- the Admin
  ('11111111-0000-0000-0000-00000000000b'),   -- the salesperson who raised it
  ('11111111-0000-0000-0000-00000000000c')    -- another salesperson
  on conflict do nothing;

insert into public.company_members (user_id, company_id, role) values
  ('11111111-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', 'Admin'),
  ('11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001', 'Sales'),
  ('11111111-0000-0000-0000-00000000000c', 'aaaaaaaa-0000-0000-0000-000000000001', 'Sales')
  on conflict do nothing;

/* Who the database thinks is asking. The fixture's auth.uid() reads this. */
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

/* Count what the current caller can actually read, honouring RLS. */
create or replace function pg_temp.visible(p_table text) returns integer
language plpgsql as $$
declare n integer;
begin
  execute format('select count(*)::integer from public.%I', p_table) into n;
  return n;
exception when insufficient_privilege then
  return -1;
end $$;

/* ── the data, written with the policies out of the way ──────────── */
reset role;
insert into public.vendors (id, owner_id, company_id, data) values
  ('v-ingram', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
   '{"name":"Ingram Micro India"}'),
  ('v-reding', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
   '{"name":"Redington India"}');

insert into public.requisitions (id, owner_id, company_id, state, data) values
  ('req-1', '11111111-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000001',
   'sent', '{"number":"TZ/RFQ/2627/0001"}');

insert into public.requisition_vendors (requisition_id, vendor_id, company_id, token_hash, sent_to) values
  ('req-1', 'v-ingram', 'aaaaaaaa-0000-0000-0000-000000000001', repeat('a', 64), 'sales@ingram.example'),
  ('req-1', 'v-reding', 'aaaaaaaa-0000-0000-0000-000000000001', repeat('b', 64), 'sales@redington.example');

insert into public.requisition_quotes (requisition_id, vendor_id, company_id, data) values
  ('req-1', 'v-ingram', 'aaaaaaaa-0000-0000-0000-000000000001', '{"lines":[{"id":"l1","price":41000}]}');

/* ── the cases ────────────────────────────────────────────────────── */
do $$
declare v_ok boolean := true;
begin
  /* ── THE ONE THAT MATTERS: a buying price is Admin and Manager only ── */
  perform pg_temp.be('11111111-0000-0000-0000-00000000000a');
  v_ok := pg_temp.check_case('an Admin reads the quotes', pg_temp.visible('requisition_quotes')::text, '1') and v_ok;

  perform pg_temp.be('11111111-0000-0000-0000-00000000000b');
  v_ok := pg_temp.check_case(
    'THE SALESPERSON WHO RAISED IT CANNOT READ THE PRICES',
    pg_temp.visible('requisition_quotes')::text, '0') and v_ok;

  perform pg_temp.be('11111111-0000-0000-0000-00000000000c');
  v_ok := pg_temp.check_case('nor can anybody else', pg_temp.visible('requisition_quotes')::text, '0') and v_ok;

  /* ...but they CAN see that the vendors were asked, and who answered.
     A count is not a price; without this the person chasing the quotes
     cannot tell whether there is anything to chase. */
  perform pg_temp.be('11111111-0000-0000-0000-00000000000b');
  v_ok := pg_temp.check_case(
    'the salesperson sees who was asked', pg_temp.visible('requisition_vendors')::text, '2') and v_ok;
  v_ok := pg_temp.check_case(
    'and how many answered, without the figures',
    (select answered::text from public.requisition_response_counts('req-1')), '1') and v_ok;
  v_ok := pg_temp.check_case(
    'and how many were asked',
    (select asked::text from public.requisition_response_counts('req-1')), '2') and v_ok;

  /* ── a requirement belongs to whoever is working it ── */
  perform pg_temp.be('11111111-0000-0000-0000-00000000000c');
  v_ok := pg_temp.check_case(
    'another salesperson does not see the requirement', pg_temp.visible('requisitions')::text, '0') and v_ok;
  v_ok := pg_temp.check_case(
    'nor who was asked for it', pg_temp.visible('requisition_vendors')::text, '0') and v_ok;

  perform pg_temp.be('11111111-0000-0000-0000-00000000000a');
  v_ok := pg_temp.check_case(
    'an Admin sees every requirement', pg_temp.visible('requisitions')::text, '1') and v_ok;

  /* ── THE SUPPLIER LIST IS SHARED, which a customer list is not ── */
  perform pg_temp.be('11111111-0000-0000-0000-00000000000c');
  v_ok := pg_temp.check_case(
    'every member sees the same suppliers', pg_temp.visible('vendors')::text, '2') and v_ok;

  if not v_ok then
    raise exception 'the buying tables do not hold — see the FAIL lines above';
  end if;
  raise notice 'the vendor and requirement rules hold';
end $$;

reset role;

/* ── a vendor's link may not be repointed ─────────────────────────────
   The invite is what keeps two vendors apart: Ingram's token must not be
   able to become Redington's row. The pairing is unique, so a second
   invite for the same vendor on the same requirement is refused rather
   than quietly becoming a second link to the same form. */
do $$
declare v_ok boolean := true;
begin
  begin
    insert into public.requisition_vendors (requisition_id, vendor_id, company_id, token_hash)
    values ('req-1', 'v-ingram', 'aaaaaaaa-0000-0000-0000-000000000001', repeat('c', 64));
    v_ok := pg_temp.check_case('a second link for the same vendor', 'ALLOWED', 'REFUSED') and v_ok;
  exception when unique_violation then
    v_ok := pg_temp.check_case('a second link for the same vendor', 'REFUSED', 'REFUSED') and v_ok;
  end;

  if not v_ok then
    raise exception 'the invite rules do not hold';
  end if;
  raise notice 'one vendor, one link';
end $$;

reset role;
