-- Does a cost follow the deal, without the person moving it ever seeing it?
--
-- Run with 086's fixture first:
--   psql -f supabase/proofs/086_line_costs_fixture.sql
--   psql -f supabase/086_line_costs.sql
--   psql -f supabase/087_carry_line_costs.sql
--   psql -f supabase/proofs/087_carry_line_costs_proof.sql
--
-- It RAISES on a wrong answer rather than printing one. A proof that
-- reports "want 0" beside a 3 and exits cleanly proves nothing.

create or replace function pg_temp.want(label text, got text, expected text)
returns void language plpgsql as $$
begin
  if got is distinct from expected then
    raise exception 'FAILED: % — got %, wanted %', label, coalesce(got,'<null>'), expected;
  end if;
  raise notice 'ok: % (%)', label, got;
end $$;

-- ---------------------------------------------------------------------------
-- A salesperson wins q1 and raises the proforma from it.
-- ---------------------------------------------------------------------------
begin;
  set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

insert into public.proformas (id, owner_id, data) values (
  'aaaaaaaa-0000-0000-0000-000000000001',
  '22222222-2222-2222-2222-222222222222',
  jsonb_build_object(
    'quoteId', 'qqqqqqqq-0000-0000-0000-000000000001',
    'items', jsonb_build_array(
      jsonb_build_object('id', 'pf-line-a', 'sourceLineId', 'a', 'qty', 10, 'rate', 1000),
      jsonb_build_object('id', 'pf-line-b', 'sourceLineId', 'b', 'qty', 5,  'rate', 2000)
    )
  )
);

-- THE POINT OF THE WHOLE EXERCISE: they raised it, and they still cannot
-- see what any of it cost.
select pg_temp.want(
  'the salesperson who raised the proforma sees no costs on it',
  (select count(*)::text from public.line_costs
    where doc_type = 'proforma' and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  '0');

commit;
begin;

-- ---------------------------------------------------------------------------
-- The Admin opens the same proforma.
-- ---------------------------------------------------------------------------
commit;
begin;
  set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

select pg_temp.want(
  'the costs followed the deal onto the proforma',
  (select count(*)::text from public.line_costs
    where doc_type = 'proforma' and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  '2');

select pg_temp.want(
  'and they are the quotation''s figures, not something invented',
  (select unit_cost::text from public.line_costs
    where doc_type = 'proforma'
      and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'
      and line_id = 'pf-line-a'),
  '800.0000');

-- EACH LINE GETS ITS OWN SOURCE'S COST, not whichever cost the query
-- happened to reach first. Both figures are checked: a rule that ignores
-- the lineage and takes any cost in the company can satisfy one of these
-- but not both.
select pg_temp.want(
  'the second line got its own cost, not its neighbour''s',
  (select unit_cost::text from public.line_costs
    where doc_type = 'proforma'
      and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'
      and line_id = 'pf-line-b'),
  '1500.0000');

select pg_temp.want(
  'keyed to the new document''s own line, not the old one',
  (select count(*)::text from public.line_costs
    where doc_type = 'proforma' and line_id = 'a'),
  '0');

-- ---------------------------------------------------------------------------
-- The order is raised from the proforma: a second hop.
-- ---------------------------------------------------------------------------
commit;
begin;
  set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

insert into public.orders (id, owner_id, data) values (
  'bbbbbbbb-0000-0000-0000-000000000001',
  '22222222-2222-2222-2222-222222222222',
  jsonb_build_object(
    'proformaId', 'aaaaaaaa-0000-0000-0000-000000000001',
    'items', jsonb_build_array(
      jsonb_build_object('id', 'so-line-a', 'sourceLineId', 'pf-line-a', 'qty', 10, 'rate', 1000)
    )
  )
);

commit;
begin;
  set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

select pg_temp.want(
  'the cost survived the second hop, quote to proforma to order',
  (select unit_cost::text from public.line_costs
    where doc_type = 'order'
      and doc_id = 'bbbbbbbb-0000-0000-0000-000000000001'
      and line_id = 'so-line-a'),
  '800.0000');

-- ---------------------------------------------------------------------------
-- A line typed fresh on the proforma, with no ancestry, stays uncosted.
-- It must not inherit the cost of whatever line happens to sit beside it.
-- ---------------------------------------------------------------------------
commit;
begin;
  set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

insert into public.proformas (id, owner_id, data) values (
  'aaaaaaaa-0000-0000-0000-000000000002',
  '22222222-2222-2222-2222-222222222222',
  jsonb_build_object(
    'items', jsonb_build_array(
      jsonb_build_object('id', 'pf2-line-a', 'qty', 1, 'rate', 500)))
);

commit;
begin;
  set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

select pg_temp.want(
  'a line with no ancestry inherits nothing',
  (select count(*)::text from public.line_costs
    where doc_type = 'proforma' and doc_id = 'aaaaaaaa-0000-0000-0000-000000000002'),
  '0');

-- ---------------------------------------------------------------------------
-- ANOTHER COMPANY'S DOCUMENT CANNOT PULL OUR COSTS, even if a line id of
-- theirs somehow names one of our lines.
-- ---------------------------------------------------------------------------
commit;
begin;
  set local role authenticated;
set local request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';

insert into public.proformas (id, owner_id, data) values (
  'cccccccc-0000-0000-0000-000000000001',
  '55555555-5555-5555-5555-555555555555',
  jsonb_build_object(
    'items', jsonb_build_array(
      jsonb_build_object('id', 'rival-line-a', 'sourceLineId', 'a', 'qty', 1, 'rate', 1)))
);

select pg_temp.want(
  'a rival company naming our line id gets nothing',
  (select count(*)::text from public.line_costs
    where doc_type = 'proforma' and doc_id = 'cccccccc-0000-0000-0000-000000000001'),
  '0');

commit;
begin;
select pg_temp.want(
  'and nothing of ours leaked to them, checked without a policy in the way',
  (select count(*)::text from public.line_costs
    where company_id = (select company_id from public.company_members
                        where user_id = '55555555-5555-5555-5555-555555555555')),
  '0');

-- ---------------------------------------------------------------------------
-- The document itself still carries no cost: the copy must not put one back.
-- ---------------------------------------------------------------------------
select pg_temp.want(
  'the proforma''s own record holds no buying price',
  (select (data->'items'->0 ? 'cost')::text from public.proformas
    where id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'false');

commit;
-- ---------------------------------------------------------------------------
-- AN ADMIN CORRECTS THE COST ON THE PROFORMA, and the salesperson saves the
-- document again. The correction must stand: the costs travel when a
-- document is raised, not on every write. A rule that re-copies on update
-- would reach back to the quotation and quietly undo the correction, which
-- is worse than never carrying them at all — the figure would be wrong and
-- would look deliberate.
-- ---------------------------------------------------------------------------
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
  update public.line_costs set unit_cost = 777
   where doc_type = 'proforma'
     and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'
     and line_id = 'pf-line-a';
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
  update public.proformas
     set data = jsonb_set(data, '{notes}', '"edited and saved again"')
   where id = 'aaaaaaaa-0000-0000-0000-000000000001';
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
  select pg_temp.want(
    'a corrected cost survives the next save of the document',
    (select unit_cost::text from public.line_costs
      where doc_type = 'proforma'
        and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'
        and line_id = 'pf-line-a'),
    '777.0000');
commit;

-- AND A CLEARED COST STAYS CLEARED. This is the case a conflict clause
-- cannot rescue: correcting a figure leaves a row for the re-copy to
-- collide with, but clearing one leaves nothing, so a rule that also ran
-- on update would find the slot empty and put the quotation's old figure
-- straight back. The Admin deleted it on purpose; a save of the document
-- must not undo that.
begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
  delete from public.line_costs
   where doc_type = 'proforma'
     and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'
     and line_id = 'pf-line-b';
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
  update public.proformas
     set data = jsonb_set(data, '{notes}', '"saved once more"')
   where id = 'aaaaaaaa-0000-0000-0000-000000000001';
commit;

begin;
  set local role authenticated;
  set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
  select pg_temp.want(
    'a cost the Admin cleared does not come back on the next save',
    (select count(*)::text from public.line_costs
      where doc_type = 'proforma'
        and doc_id = 'aaaaaaaa-0000-0000-0000-000000000001'
        and line_id = 'pf-line-b'),
    '0');
commit;

select '== PROOF PASSED ==' as result;
