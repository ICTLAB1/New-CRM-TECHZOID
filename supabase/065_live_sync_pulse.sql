-- LIVE SYNC BETWEEN THE PHONE AND THE DESKTOP.
--
-- Until now the two agreed within forty-five seconds, because that is how
-- often useWorkspace refetched everything. Supabase's change feed used to
-- make it immediate; Azure Postgres has no equivalent, so the subscription
-- became a no-op and the timer was all that was left. Forty-five seconds is
-- not "live" when two people are working the same deal, and a full refetch
-- of every table is far too heavy to simply run more often.
--
-- SO ASK A MUCH CHEAPER QUESTION, MUCH MORE OFTEN. This returns two numbers
-- that together change whenever anything the caller can see changes. The
-- client keeps the last pair, asks every few seconds, and only when the pair
-- moves does it do the real refetch. The expensive call happens exactly when
-- there is something to fetch.
--
-- WHY TWO NUMBERS AND NOT ONE. The timestamp alone misses deletes: removing
-- a row does not raise max(updated_at), so a deleted quotation would sit on
-- the other person's screen until something unrelated happened to move the
-- clock. The row count catches exactly that case. Neither is sufficient
-- alone — a count alone misses every edit — and together they miss only a
-- delete and an insert landing between two polls, which leaves the count
-- equal while the timestamp moves. That the timestamp catches.
--
-- SECURITY INVOKER, DELIBERATELY. The pulse must be the caller's own view of
-- the workspace, not the database's. A salesperson sees their own rows under
-- row-level security, so their pulse must move when THEIR rows move —
-- otherwise they would either refresh constantly for changes they cannot
-- see, or sit still while their own work went stale. Running as the invoker
-- makes row-level security do that for free, and means this function can
-- never show anyone a row they could not already read.

-- The max(updated_at) lookups are the hot half; an index turns each into a
-- single backwards index scan rather than a walk of the table. count(*)
-- still scans, which is why the client is told to ask at a human interval
-- and not as fast as it can.
create index if not exists customers_updated_at_idx on public.customers (updated_at desc);
create index if not exists quotes_updated_at_idx on public.quotes (updated_at desc);
create index if not exists orders_updated_at_idx on public.orders (updated_at desc);
create index if not exists challans_updated_at_idx on public.challans (updated_at desc);
create index if not exists proformas_updated_at_idx on public.proformas (updated_at desc);
create index if not exists subscriptions_updated_at_idx on public.subscriptions (updated_at desc);
create index if not exists purchase_orders_updated_at_idx on public.purchase_orders (updated_at desc);
create index if not exists invoices_updated_at_idx on public.invoices (updated_at desc);

create or replace function public.workspace_pulse()
returns table (latest timestamptz, rows bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with parts as (
    select max(updated_at) as m, count(*) as c from public.customers
    union all select max(updated_at), count(*) from public.quotes
    union all select max(updated_at), count(*) from public.orders
    union all select max(updated_at), count(*) from public.challans
    union all select max(updated_at), count(*) from public.proformas
    union all select max(updated_at), count(*) from public.subscriptions
    union all select max(updated_at), count(*) from public.purchase_orders
    union all select max(updated_at), count(*) from public.invoices
    -- Settings are workspace-wide and change the screen as much as a row
    -- does: a changed GST rate or company address must reach the other
    -- device as promptly as a changed quotation.
    union all select max(updated_at), count(*) from public.settings
  )
  select max(m), coalesce(sum(c), 0)::bigint from parts;
$$;

-- Signed-in staff only. `anon` is the public registration form and the
-- customer portal; neither has a workspace to watch, and the row counts of
-- a company's pipeline are not something an unauthenticated caller should
-- be able to size up.
revoke all on function public.workspace_pulse() from public, anon;
grant execute on function public.workspace_pulse() to authenticated;
