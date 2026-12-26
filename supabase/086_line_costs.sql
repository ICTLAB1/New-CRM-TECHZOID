-- 086 — what a line cost us, where only an Admin can read it.
--
-- ASKED FOR: "Only admin can enter the cost per item before GST. And only
-- admin can see the profit or cost, no one else can see the actual profit
-- made on a deal."
--
-- WHY THIS IS A TABLE AND NOT A COLUMN ON THE DOCUMENT.
--
-- Cost already existed. It sat on each line inside the document's own
-- `data` jsonb, and the editor showed the margin it produced in the footer
-- — to everyone. Hiding that footer from non-Admins would have looked like
-- the thing that was asked for and been worth nothing: a salesperson owns
-- their own quotations, the select policy on `quotes` admits the owner, so
-- the whole row — cost on every line — is already in their browser. The
-- figure would have been one devtools panel away, and the CRM would have
-- been telling the company a secret was kept when it was not.
--
-- A secret has to be refused by the thing that holds it. So cost moves to
-- its own table, and the only policy on that table names Admin. Nobody
-- else's query returns a row: not the screen, not the page's data, not a
-- crafted request. The document keeps the selling price, which is what the
-- customer is told anyway.
--
-- "BEFORE GST" IS THE WHOLE POINT, and it is why this is a unit cost and
-- never a total. What a thing cost us is a pre-tax fact: the tax on top is
-- the government's, not the vendor's, and it is reclaimed. A profit figure
-- that subtracted a tax-inclusive cost from a tax-exclusive revenue would
-- understate every deal by the GST rate and would be wrong in the
-- direction that makes a healthy deal look like a bad one.
--
-- ONE ROW PER LINE, not one per document. A document's lines each have an
-- id already, and costing is done line by line as the prices come back
-- from different distributors. A single jsonb blob per document would have
-- had to be rewritten whole on every edit, which is how two admins costing
-- the same quotation lose each other's work.

create table if not exists public.line_costs (
  company_id uuid not null default public.default_company_id() references public.companies(id) on delete cascade,

  -- WHICH DOCUMENT. Text, matching the id type of quotes/proformas/orders,
  -- and deliberately NOT a foreign key: the three live in three tables, and
  -- a constraint could only point at one of them. The document being gone
  -- is handled by the cleanup at the bottom rather than by a cascade that
  -- can only exist for a third of the rows.
  doc_type text not null check (doc_type in ('quote', 'proforma', 'order', 'invoice')),
  doc_id text not null,
  line_id text not null,

  -- WHAT IT COST US, per unit, before tax. Not null: a row here means
  -- somebody costed this line. A line nobody has costed has NO ROW, which
  -- is "unknown" and must never read as "free" — the margin domain already
  -- draws that distinction and this keeps it drawable.
  unit_cost numeric(14, 4) not null check (unit_cost >= 0),

  -- The currency the cost was entered in. A UAE order is bought in USD and
  -- sold in AED often enough that assuming the document's currency would
  -- quietly turn a 12% margin into a 300% one.
  currency text not null default 'INR',

  -- WHO SAID SO. A cost figure is an assertion by a person, and when a
  -- deal's profit is questioned months later the first question is who
  -- entered it.
  entered_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  primary key (doc_type, doc_id, line_id)
);

create index if not exists line_costs_doc_idx on public.line_costs (doc_type, doc_id);
create index if not exists line_costs_company_idx on public.line_costs (company_id);

alter table public.line_costs enable row level security;

-- ── THE ONLY POLICY ─────────────────────────────────────────────────────
--
-- Admin, in this company, for every operation. There is deliberately no
-- select policy for anyone else — not Manager, not Accounts, not the
-- salesperson who owns the document the cost belongs to. The company asked
-- for Admin and nothing in this table is any use in halves: seeing the cost
-- IS seeing the profit, since the selling price is on the document.
--
-- Written as one `for all` policy rather than four, because four policies
-- that must say the same thing are four chances for one of them to drift
-- into saying something else.
drop policy if exists "line_costs_admin" on public.line_costs;
create policy "line_costs_admin" on public.line_costs
  for all
  using (public.is_admin_in(company_id))
  with check (public.is_admin_in(company_id));

-- Nothing is granted to anon. `authenticated` gets the table, and the
-- policy above is what decides which of them see anything.
grant select, insert, update, delete on public.line_costs to authenticated;

-- ── MOVING WHAT IS ALREADY THERE ────────────────────────────────────────
--
-- Costs captured from the catalog are sitting in every document's jsonb
-- right now. They are copied here FIRST and stripped from the documents
-- SECOND, in that order and in one transaction, so that a failure halfway
-- cannot lose a figure that nobody can reconstruct — the catalog price has
-- moved on since, which is the entire reason the cost was captured onto the
-- line at the time.
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('quote', 'quotes'), ('proforma', 'proformas'), ('order', 'orders')
    ) as v(doc_type, tbl)
  loop
    if to_regclass('public.' || t.tbl) is null then continue; end if;

    execute format($f$
      insert into public.line_costs (company_id, doc_type, doc_id, line_id, unit_cost, currency, created_at, updated_at)
      select
        -- WHOSE COMPANY THIS DOCUMENT BELONGS TO. Not auth.uid()'s: a
        -- migration runs with no signed-in user, so default_company_id()
        -- is null and every row would fail the not-null check, taking the
        -- deploy down with it. The document's owner is a fact recorded on
        -- the row itself and is true whoever is running the statement.
        coalesce(
          (d.data->>'companyId')::uuid,
          (select cm.company_id from public.company_members cm
            where cm.user_id = d.owner_id
            order by cm.created_at, cm.company_id limit 1)),
        %L,
        d.id,
        item->>'id',
        (item->>'cost')::numeric,
        coalesce(nullif(d.data->>'currency', ''), 'INR'),
        d.created_at,
        d.updated_at
      from public.%I d
      cross join lateral jsonb_array_elements(coalesce(d.data->'items', '[]'::jsonb)) as item
      where item->>'id' is not null
        -- A DOCUMENT WHOSE OWNER IS IN NO COMPANY IS SKIPPED, not forced
        -- into one. There is nowhere correct to put its cost, and a guess
        -- would hand it to whoever the guess landed on.
        and exists (select 1 from public.company_members cm where cm.user_id = d.owner_id)
        and item->>'cost' is not null
        and item->>'cost' <> ''
        -- A cost that is not a number is not a cost. Rows like that are
        -- left in the document rather than imported as a wrong figure.
        and (item->>'cost') ~ '^[0-9]+(\.[0-9]+)?$'
        and (item->>'cost')::numeric >= 0
      on conflict (doc_type, doc_id, line_id) do nothing
    $f$, t.doc_type, t.tbl);

    -- NOW strip it, so the browsers that download these documents stop
    -- receiving it. Only from lines whose cost actually landed above: a
    -- line whose cost failed the number check keeps it, because removing
    -- a figure this migration refused to store would destroy it.
    execute format($f$
      update public.%I d
         set data = jsonb_set(
               d.data,
               '{items}',
               (
                 select coalesce(jsonb_agg(
                          case
                            when exists (
                              select 1 from public.line_costs c
                               where c.doc_type = %L and c.doc_id = d.id and c.line_id = item->>'id'
                            )
                            then item - 'cost'
                            else item
                          end
                          order by ord
                        ), '[]'::jsonb)
                 from jsonb_array_elements(coalesce(d.data->'items', '[]'::jsonb)) with ordinality as e(item, ord)
               )
             )
       where d.data ? 'items'
         and exists (
           select 1 from public.line_costs c where c.doc_type = %L and c.doc_id = d.id
         )
    $f$, t.tbl, t.doc_type, t.doc_type);
  end loop;
end $$;

-- ── KEEPING IT OUT ──────────────────────────────────────────────────────
--
-- The browser still sends whole documents back on save, and an older tab,
-- a cached bundle or a replayed request can carry a `cost` key on a line
-- long after this migration ran. Stripping it on write is what stops one
-- of those quietly putting the secret back into a row every owner can
-- read — and it costs nothing, because the figure has a home now.
create or replace function public.strip_line_cost()
returns trigger language plpgsql as $$
begin
  if new.data ? 'items' then
    new.data = jsonb_set(
      new.data,
      '{items}',
      (
        select coalesce(jsonb_agg(item - 'cost' order by ord), '[]'::jsonb)
        from jsonb_array_elements(coalesce(new.data->'items', '[]'::jsonb)) with ordinality as e(item, ord)
      )
    );
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['quotes', 'proformas', 'orders'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists strip_line_cost_trg on public.%I', t);
    execute format(
      'create trigger strip_line_cost_trg before insert or update on public.%I
       for each row execute function public.strip_line_cost()', t);
  end loop;
end $$;

-- ── WHEN THE DOCUMENT GOES ──────────────────────────────────────────────
--
-- No foreign key can do this, because the costs point at three tables. A
-- cost row outliving its document is not dangerous — nothing can reach it
-- but an Admin, and it names a document that no longer exists — but it is
-- untidy and it would make the profit reports count deleted deals.
create or replace function public.drop_line_costs_for_document()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.line_costs
   where doc_type = tg_argv[0] and doc_id = old.id;
  return old;
end $$;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('quote', 'quotes'), ('proforma', 'proformas'), ('order', 'orders')
    ) as v(doc_type, tbl)
  loop
    if to_regclass('public.' || t.tbl) is null then continue; end if;
    execute format('drop trigger if exists drop_line_costs_trg on public.%I', t.tbl);
    execute format(
      'create trigger drop_line_costs_trg after delete on public.%I
       for each row execute function public.drop_line_costs_for_document(%L)', t.tbl, t.doc_type);
  end loop;
end $$;
