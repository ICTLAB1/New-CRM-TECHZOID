-- Carry what a line cost from the quotation to the proforma to the order.
--
-- THE PROBLEM THIS SOLVES. Costs are keyed by document and line, and every
-- copy in the chain mints fresh line ids. Without this, an Admin enters the
-- same costs on the quotation, again on the proforma, and again on the
-- order — three times for one deal — and after the second time they stop,
-- which means the profit figure on the thing that actually earned the money
-- is the one that is blank.
--
-- WHY THE DATABASE DOES IT AND NOT THE BROWSER. The person who raises the
-- proforma is usually the salesperson who won the deal, and a salesperson
-- cannot read a cost row, let alone write one. A copy attempted from their
-- browser is refused by the policy — correctly. So the copy is made by the
-- system, in a trigger that runs as its owner, and the costs appear on the
-- new document without ever passing through the hands of someone who is not
-- allowed to see them. The salesperson raises the proforma; the costs
-- follow; they still cannot see a single one.
--
-- HOW THE SOURCE LINE IS FOUND. Each copied line carries `sourceLineId`,
-- the id it had on the document it came from (src/domain/tax/types.ts).
-- The trigger looks the cost up by that id alone, without being told which
-- document to look in: line ids are random and belong to exactly one
-- document, so the id identifies the source line on its own. That matters
-- because the four copy paths do not agree on what they record about their
-- source — a proforma names its quotation, an order names its proforma, a
-- duplicated quotation names nothing at all — and a rule that depended on
-- those pointers would quietly work for three of them.

create or replace function public.carry_line_costs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc_type text := tg_argv[0];
  -- THE COMPANY IS IN THE DOCUMENT'S JSON, NOT A COLUMN. quotes, proformas
  -- and orders carry id, owner_id, customer_id and a data blob — there is
  -- no company_id to read, and nothing writes 'companyId' into the blob
  -- either. It is resolved from the document's OWNER, which is a column
  -- and is a fact about the document rather than about whoever happens to
  -- be running the statement. 086's import resolves it the same way, and
  -- the two must agree or a carried cost lands under a company that
  -- cannot see it.
  v_company uuid := coalesce(
    (new.data->>'companyId')::uuid,
    (select cm.company_id from public.company_members cm
      where cm.user_id = new.owner_id
      order by cm.created_at, cm.company_id limit 1));
begin
  if v_company is null then
    return new;
  end if;
  insert into public.line_costs (
    company_id, doc_type, doc_id, line_id, unit_cost, currency, entered_by
  )
  select v_company,
         v_doc_type,
         new.id,
         line.id,
         src.unit_cost,
         src.currency,
         src.entered_by
    from jsonb_array_elements(coalesce(new.data->'items', '[]'::jsonb)) as item
    cross join lateral (
      select item->>'id' as id, item->>'sourceLineId' as source_id
    ) as line
    join public.line_costs src
      on src.line_id = line.source_id
     -- SCOPED TO THE COMPANY. Without this, a line id colliding across two
     -- tenants would hand one company's buying price to another's document,
     -- which is the single worst thing this table could do.
     and src.company_id = v_company
   where line.id is not null
     and line.source_id is not null
  -- The new document's lines are fresh, so there is nothing to conflict
  -- with on an ordinary raise. This makes the trigger harmless if a row is
  -- ever re-inserted with the same id, rather than failing the insert and
  -- taking the whole document down with it.
  on conflict (doc_type, doc_id, line_id) do nothing;

  return new;
end;
$$;

revoke all on function public.carry_line_costs() from public;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('quotes', 'quote'),
      ('proformas', 'proforma'),
      ('orders', 'order')
    ) as v(table_name, doc_type)
  loop
    execute format(
      'drop trigger if exists carry_line_costs on public.%I', t.table_name);
    -- AFTER INSERT, never on update: the costs travel when the document is
    -- raised. Re-running on every save would overwrite a figure an Admin
    -- had deliberately corrected on this document with the stale one from
    -- the quotation it came from.
    execute format(
      'create trigger carry_line_costs after insert on public.%I
         for each row execute function public.carry_line_costs(%L)',
      t.table_name, t.doc_type);
  end loop;
end $$;
