/* ─────────────────────────────────────────────────────────────────────
   080's requisition_vendors, against a real Postgres.

   THE CLAIM THIS EXISTS FOR: requisition-send.mjs upserts with
   `onConflict: "requisition_id,vendor_id"`, and Postgres matches an ON
   CONFLICT target only against a real unique index. The constraint is
   written as a table-level `unique (requisition_id, vendor_id)` inside
   the create table, which the static guard in src/data/upsertKeys.test
   could not see — so this proves on a real server what that guard could
   only assume.

   Also checked here, because nothing above the database can be relied
   on for them:

     - one vendor is invited to one requirement once, and re-sending
       REPLACES that vendor's row rather than minting a second link
     - the same vendor may be invited to two different requirements
     - the link's secret is never stored, only a hash of it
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
  v_company uuid;
  v_owner   uuid;
  v_got     text;
  v_rows    int;
begin
  select id into v_company from public.companies limit 1;
  select id into v_owner   from public.profiles  limit 1;

  insert into public.vendors (id, owner_id, company_id, data)
  values ('v-test-1', v_owner, v_company, '{"name":"TEST Alpha - ignore"}'::jsonb),
         ('v-test-2', v_owner, v_company, '{"name":"TEST Beta - ignore"}'::jsonb);

  insert into public.requisitions (id, owner_id, company_id, state, data)
  values ('rq-test-1', v_owner, v_company, 'draft', '{"lines":[]}'::jsonb),
         ('rq-test-2', v_owner, v_company, 'draft', '{"lines":[]}'::jsonb);

  /* ── the conflict target the endpoint actually names ───────────── */
  insert into public.requisition_vendors
    (requisition_id, vendor_id, company_id, token_hash, sent_to)
  values ('rq-test-1', 'v-test-1', v_company, 'hash-one', 'a@example.test');

  begin
    insert into public.requisition_vendors
      (requisition_id, vendor_id, company_id, token_hash, sent_to)
    values ('rq-test-1', 'v-test-1', v_company, 'hash-two', 'b@example.test')
    on conflict (requisition_id, vendor_id) do update
      set token_hash = excluded.token_hash, sent_to = excluded.sent_to;
    v_got := 'matched';
  exception when others then
    /* 42P10 is "there is no unique or exclusion constraint matching the
       ON CONFLICT specification" — the exact failure this file exists
       to rule out. */
    v_got := sqlstate;
  end;
  perform pg_temp.check_case('on conflict (requisition_id, vendor_id) matches an index', v_got, 'matched');

  /* RE-SENDING REPLACES THE LINK, it does not mint a second one. Two
     live links for one vendor is two forms writing to one quote. */
  select count(*)::int into v_rows
    from public.requisition_vendors
   where requisition_id = 'rq-test-1' and vendor_id = 'v-test-1';
  perform pg_temp.check_case('re-sending leaves one row for that vendor', v_rows::text, '1');

  select token_hash into v_got
    from public.requisition_vendors
   where requisition_id = 'rq-test-1' and vendor_id = 'v-test-1';
  perform pg_temp.check_case('and it carries the newest token', v_got, 'hash-two');

  /* ── the same vendor, a different requirement ──────────────────── */
  begin
    insert into public.requisition_vendors
      (requisition_id, vendor_id, company_id, token_hash)
    values ('rq-test-2', 'v-test-1', v_company, 'hash-three');
    v_got := 'allowed';
  exception when unique_violation then
    v_got := 'refused';
  end;
  perform pg_temp.check_case('one vendor may be asked on two requirements', v_got, 'allowed');

  /* ── two vendors, one requirement ──────────────────────────────── */
  begin
    insert into public.requisition_vendors
      (requisition_id, vendor_id, company_id, token_hash)
    values ('rq-test-1', 'v-test-2', v_company, 'hash-four');
    v_got := 'allowed';
  exception when unique_violation then
    v_got := 'refused';
  end;
  perform pg_temp.check_case('one requirement may ask two vendors', v_got, 'allowed');

  /* ── the secret itself is never a column ───────────────────────── */
  select count(*)::int into v_rows
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'requisition_vendors'
     and column_name in ('token', 'secret', 'link');
  perform pg_temp.check_case('the link''s secret has nowhere to be stored', v_rows::text, '0');

  /* ── a deleted requirement takes its invitations with it ───────── */
  delete from public.requisitions where id = 'rq-test-2';
  select count(*)::int into v_rows
    from public.requisition_vendors where requisition_id = 'rq-test-2';
  perform pg_temp.check_case('deleting a requirement clears its invitations', v_rows::text, '0');

  /* Leave the database as it was found. */
  delete from public.requisition_vendors where requisition_id = 'rq-test-1';
  delete from public.requisitions where id in ('rq-test-1', 'rq-test-2');
  delete from public.vendors where id in ('v-test-1', 'v-test-2');
end $$;
