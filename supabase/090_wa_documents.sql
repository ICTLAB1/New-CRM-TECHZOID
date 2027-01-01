-- Somewhere for a WhatsApp document header to live while Meta fetches it.
--
-- NEW TABLE. Nothing existing is altered, no policy is loosened, and the
-- table is re-runnable: infra/migrate.sh applies every file on every
-- deploy, so this must survive being run again.
--
-- ── WHY THIS EXISTS ──────────────────────────────────────────────────
--
-- Every WhatsApp message now goes through the Sender relay, because the
-- relay logs each one into the admin's chat panel and a direct Meta send
-- appears nowhere internally.
--
-- The relay takes a document header as { link, filename } — a public URL
-- that META ITSELF fetches, from its own servers, after the send is
-- accepted. Minutes later, sometimes hours, with no cookie and no
-- sign-in. It does not take the media id that a direct Graph send uses.
--
-- The tax invoice already had such a link: the file is filed against the
-- bill, so /api/invoice-pdf?t=<token> can find it again. The other four
-- document templates cannot:
--
--   quotation_sent_v2      rendered in the browser, by the same renderer
--   proforma_sent          the customer's own copy comes from, so the
--   receipt_voucher_sent   bytes exist for a moment in one tab and are
--   company_profile        uploaded straight to Meta. Nothing is stored.
--
-- Re-rendering them on the server would mean a second implementation in
-- another language's PDF library, and two renderers that must agree
-- forever is how a customer's copy comes to say something the company's
-- copy does not. So the bytes that were going to Meta are parked here
-- instead, and Meta is pointed at them.
--
-- ── WHY IT IS BASE64 IN A COLUMN ─────────────────────────────────────
--
-- The same reason company_profiles is: it is one PDF of a few hundred
-- kilobytes, written once and read once or twice, and putting it in blob
-- storage would need the storage credential on a code path that does not
-- otherwise touch it. MAX is enforced above this, in the send.
--
-- ── IT IS RUBBISH AFTER TWO DAYS, AND SAYS SO ────────────────────────
--
-- expires_at is the whole lifetime of a row. The token signed against it
-- lasts 48 hours (waDocLink.mjs), Meta has long since fetched the file,
-- and a customer who opens the message next week sees WhatsApp's own
-- cached copy rather than coming back here. Keeping the rows would be
-- accumulating every PDF the company has ever sent, for nothing.
--
-- Nothing in this file deletes anything on its own. purge_wa_documents()
-- is called by the send path, so the sweep happens on the way past and
-- there is no scheduled job to forget about.

create table if not exists public.wa_documents (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  filename    text not null,
  mime        text not null default 'application/pdf',
  bytes       integer not null default 0,
  content     text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '48 hours'
);

comment on table public.wa_documents is
  'Short-lived PDFs that Meta fetches as a WhatsApp template document header. Expired rows are rubbish; see purge_wa_documents().';

create index if not exists wa_documents_expires_idx
  on public.wa_documents (expires_at);

-- ── WHO MAY READ IT ──────────────────────────────────────────────────
--
-- Nobody, through this table. RLS is on and there is no policy, so the
-- anon and authenticated roles see nothing at all. The only reader is
-- the service role in wa-doc.mjs, which bypasses RLS and is handed the
-- row id by a signed token it has verified itself.
--
-- That is deliberate. A row here is a customer's invoice or quotation
-- as a file; the browser has no reason to list them, and a policy that
-- let it would be a policy somebody could get wrong.

alter table public.wa_documents enable row level security;

-- ── THE SWEEP ────────────────────────────────────────────────────────
--
-- Deletes only what has already expired. It cannot touch a row that is
-- still within its 48 hours, so calling it during a send can never
-- remove the document that send is about to point Meta at.

create or replace function public.purge_wa_documents()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  gone integer;
begin
  delete from public.wa_documents where expires_at < now();
  get diagnostics gone = row_count;
  return gone;
end;
$$;

comment on function public.purge_wa_documents() is
  'Delete WhatsApp header documents past their expiry. Safe to call at any time; never removes a live row.';

revoke all on function public.purge_wa_documents() from public;
revoke all on function public.purge_wa_documents() from anon;
revoke all on function public.purge_wa_documents() from authenticated;
