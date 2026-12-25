\set ON_ERROR_STOP on

/* PROOF that cost is actually hidden, and not merely not displayed.
 *
 * The whole feature is one claim: nobody but an Admin can obtain a cost.
 * A claim like that cannot be checked by looking at the screen, because the
 * screen is not what enforces it — so this asks the database directly, as
 * each kind of user, including the salesperson who OWNS the document the
 * cost belongs to. That last one is the case that matters: the owner can
 * read their own quotation row, and before this migration the cost was
 * sitting inside it.
 *
 * EVERY CHECK RAISES, it does not print. A proof that prints "want 0" and
 * exits cleanly while the answer was 3 is not a proof of anything, and
 * this file's whole job is to be believed about a confidentiality claim.
 *
 * Run against a scratch database:
 *   createdb costproof
 *   psql -d costproof -f supabase/proofs/086_line_costs_fixture.sql \
 *                     -f supabase/086_line_costs.sql \
 *                     -f supabase/proofs/086_line_costs_proof.sql
 */

create or replace function pg_temp.want(label text, got anyelement, expected anyelement)
returns void language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAILED: % — got %, wanted %', label, got, expected;
  end if;
  raise notice 'ok: % (%)', label, got;
end $$;

\echo '== 1. the migration moved the costs out of the documents =='
do $$
begin
  perform pg_temp.want('costs imported',
    (select count(*) from public.line_costs), 3::bigint);

  perform pg_temp.want('q1 line a unit cost',
    (select unit_cost from public.line_costs where doc_id = 'q1' and line_id = 'a'), 800.0000::numeric);

  -- THE BIT THAT WAS IN EVERY SALESPERSON'S BROWSER.
  perform pg_temp.want('cost removed from the document',
    (select data->'items'->0 ? 'cost' from public.quotes where id = 'q1'), false);

  -- A line whose cost was not a number keeps it: this migration refused to
  -- store that figure, and destroying it instead would be worse than
  -- leaving it where the only people who can see it already could.
  perform pg_temp.want('an unreadable cost was left alone',
    (select data->'items'->0 ? 'cost' from public.quotes where id = 'q2'), true);

  perform pg_temp.want('the unreadable cost was not imported as a number',
    (select count(*) from public.line_costs where doc_id = 'q2'), 1::bigint);
end $$;

\echo '== 2. an Admin of this company sees them =='
begin;
  set local role authenticated;
  set local "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
  set local "request.jwt.claim.role" = 'authenticated';
  do $$ begin
    perform pg_temp.want('admin sees the costs',
      (select count(*) from public.line_costs), 3::bigint);
  end $$;
commit;

\echo '== 3. THE SALESPERSON WHO OWNS THE DOCUMENT SEES NOTHING =='
begin;
  set local role authenticated;
  set local "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  set local "request.jwt.claim.role" = 'authenticated';
  do $$ begin
    -- They read their own quotations. That is correct and unchanged — and
    -- it is exactly why hiding the figure on screen would have been empty.
    perform pg_temp.want('sales still reads its own quotes',
      (select count(*) from public.quotes), 2::bigint);

    perform pg_temp.want('sales sees no costs',
      (select count(*) from public.line_costs), 0::bigint);

    perform pg_temp.want('sales sees no cost even naming the document',
      (select count(*) from public.line_costs where doc_id = 'q1'), 0::bigint);

    -- Nor by asking for an aggregate instead of the rows, which is how
    -- somebody would actually try to learn a total.
    perform pg_temp.want('sales cannot total them either',
      (select coalesce(sum(unit_cost), 0) from public.line_costs), 0::numeric);
  end $$;
commit;

\echo '== 4. nor a Manager, nor Accounts =='
begin;
  set local role authenticated;
  set local "request.jwt.claim.sub" = '33333333-3333-3333-3333-333333333333';
  set local "request.jwt.claim.role" = 'authenticated';
  do $$ begin
    perform pg_temp.want('manager sees no costs',
      (select count(*) from public.line_costs), 0::bigint);
  end $$;
commit;

begin;
  set local role authenticated;
  set local "request.jwt.claim.sub" = '44444444-4444-4444-4444-444444444444';
  set local "request.jwt.claim.role" = 'authenticated';
  do $$ begin
    perform pg_temp.want('accounts sees no costs',
      (select count(*) from public.line_costs), 0::bigint);
  end $$;
commit;

\echo '== 5. nor an Admin of a DIFFERENT company =='
begin;
  set local role authenticated;
  set local "request.jwt.claim.sub" = '55555555-5555-5555-5555-555555555555';
  set local "request.jwt.claim.role" = 'authenticated';
  do $$ begin
    perform pg_temp.want('a rival admin sees no costs',
      (select count(*) from public.line_costs), 0::bigint);
  end $$;
commit;

\echo '== 6. a non-Admin cannot WRITE one either =='
/* Reading is the headline, but a Sales user who could insert a cost row
   could read it back. A policy that guarded only select would be a door
   locked on one side. */
begin;
  set local role authenticated;
  set local "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
  set local "request.jwt.claim.role" = 'authenticated';
  savepoint s;
  do $$
  begin
    insert into public.line_costs (company_id, doc_type, doc_id, line_id, unit_cost)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'quote', 'q1', 'zzz', 1);
    raise exception 'FAILED: a Sales user was able to write a cost';
  exception
    when insufficient_privilege then raise notice 'ok: sales insert refused';
  end $$;
  rollback to savepoint s;
commit;

\echo '== 7. the browser cannot put a cost back onto a document =='
/* An old tab, a cached bundle or a replayed save can still carry a cost
   key on a line. If that landed, the secret would be back inside a row
   every owner can read. */
update public.quotes
   set data = jsonb_set(data, '{items}',
         '[{"id":"a","rate":1000,"cost":777},{"id":"b","rate":2000}]'::jsonb)
 where id = 'q1';

do $$ begin
  perform pg_temp.want('a replayed save did not restore cost',
    (select data->'items'->0 ? 'cost' from public.quotes where id = 'q1'), false);
end $$;

\echo '== 8. deleting the document takes its costs with it =='
delete from public.quotes where id = 'q1';
do $$ begin
  perform pg_temp.want('costs left behind for a deleted document',
    (select count(*) from public.line_costs where doc_id = 'q1'), 0::bigint);
end $$;

\echo '== PROOF PASSED =='
