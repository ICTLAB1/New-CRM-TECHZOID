-- What the GST register said about a GSTIN, kept for 30 days.
--
-- NEW TABLE. Nothing existing is altered, no policy is loosened, and the
-- table is re-runnable: infra/migrate.sh applies every file on every
-- deploy, so this must survive being run again.
--
-- ── WHY CACHE AT ALL ─────────────────────────────────────────────────
--
-- Every lookup is a call against TechZoid's own Clear IRP credentials,
-- and the same few hundred GSTINs are looked up over and over: the same
-- customer is quoted, then invoiced, then quoted again next quarter,
-- and each of those screens wants the same answer. Without a cache a
-- busy Monday is a few hundred identical calls to a government portal.
--
-- ── WHY THE ROW IS NOT SCOPED TO A COMPANY ───────────────────────────
--
-- A GST registration is a PUBLIC FACT. 27AAPFU0939F1ZV is registered to
-- the same firm whoever asks, so the answer is not anybody's private
-- data and scoping it per company would mean re-fetching the same
-- public record once per tenant. The GSTIN is the key.
--
-- This is also why the table is not a customer record and must not grow
-- into one: it holds what the register published, never what the CRM
-- thinks, never a note, never a price.
--
-- ── WHY 30 DAYS, AND WHY THE COLUMN NOT A TTL ────────────────────────
--
-- A registration changes rarely, but the change that matters —
-- cancellation — matters a great deal, because invoicing a cancelled
-- GSTIN gets the invoice rejected. 30 days is the brief's figure and a
-- fair trade: stale enough to save nearly every call, fresh enough that
-- a cancellation surfaces within a month.
--
-- Expiry is computed from fetched_at at read time rather than stored as
-- an expires_at, so the window can be changed in one place in code
-- without a migration rewriting every row — and so a row that has gone
-- stale is still VISIBLE. That matters: when the IRP is unreachable, a
-- month-old answer shown as "from <date>, could not be refreshed" is
-- far more use to a salesperson than an empty form.

create table if not exists public.gstin_cache (
  gstin       text primary key,
  -- The register's answer, adapted to the shape the CRM's own parser
  -- reads. Stored whole rather than as columns: the register has fields
  -- this CRM does not use yet, and throwing them away at write time
  -- means a re-fetch to get them back.
  payload     jsonb not null,
  -- Denormalised out of the payload purely so a human can read the
  -- table. Nothing branches on these two; the payload is the truth.
  legal_name  text,
  status      text,
  fetched_at  timestamptz not null default now()
);

comment on table public.gstin_cache is
  'GST register lookups, cached 30 days. Public facts keyed by GSTIN, not customer data; see gstin-lookup.';

create index if not exists gstin_cache_fetched_idx
  on public.gstin_cache (fetched_at);

-- ── WHO MAY READ IT ──────────────────────────────────────────────────
--
-- Nobody through this table. RLS is on with no policy, so anon and
-- authenticated see nothing. The only reader is the service role in
-- gstin-lookup.mjs, which has already checked who is asking.
--
-- The contents are public facts, so this is not about secrecy. It is
-- that a table the browser can read directly is a table the browser can
-- enumerate: the full list of every GSTIN TechZoid has ever looked up
-- is a list of its customers and prospects, which is not public at all.

alter table public.gstin_cache enable row level security;

-- ── THE SWEEP ────────────────────────────────────────────────────────
--
-- Rows older than a year are past any use: the 30-day window has long
-- gone and even the offline fallback would not show them. Called on the
-- way past by a lookup, like purge_wa_documents, so there is no
-- scheduled job to forget about.
--
-- Note the year, not 30 days. Deleting at 30 days would throw away the
-- stale-but-showable answer that makes an IRP outage survivable.

create or replace function public.purge_gstin_cache()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  gone integer;
begin
  delete from public.gstin_cache where fetched_at < now() - interval '1 year';
  get diagnostics gone = row_count;
  return gone;
end;
$$;

comment on function public.purge_gstin_cache() is
  'Delete GST register lookups older than a year. Never removes a row inside the 30-day fresh window.';

revoke all on function public.purge_gstin_cache() from public;
revoke all on function public.purge_gstin_cache() from anon;
revoke all on function public.purge_gstin_cache() from authenticated;
