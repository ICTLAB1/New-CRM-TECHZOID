-- 040 — closing the company-isolation gap 033 left outside its own ten
-- tables.
--
-- WHAT WAS WRONG. 033 replaced is_privileged() with is_privileged_in(company_id)
-- on ten tables and said so in its own header: "is_privileged() means Admin or
-- Manager, and an Admin of the second company would see the first company's
-- customers, quotations and invoices." Everything built on outreach, shared
-- mailboxes, broadcasts and customer portal links — built both before and
-- after 033 — kept using the bare, company-blind is_privileged(): the exact
-- hole 033 closed on ten tables, left open on every other one that checks
-- privilege at all. Found by reading every remaining use of is_privileged()
-- in the schema and tracing what each one actually gates.
--
-- CONFIRMED, NOT SUSPECTED, for three of these:
--   · email_accounts holds the raw OAuth refresh_token for a connected
--     mailbox in a table with no column-level security — "readable by...
--     Admins/Managers" (023's own words) meant ANY company's Admin/Manager,
--     full read access to the token included.
--   · may_manage_customer() (behind portal_tokens) queries public.customers
--     directly as its own security-definer owner, which bypasses that
--     table's own company-scoped RLS entirely — so an Admin anywhere could
--     mint, read or revoke a portal link exposing another company's
--     customer's quotations and invoices.
--   · outreach_campaigns/_sequences/_prospects/_lists/_imports put prospect
--     lists and marketing campaigns within reach of any privileged user
--     system-wide, not just their own company's.
--
-- WHAT STAYS AS IT IS, DELIBERATELY:
--   · outreach_verifications and outreach_suppressions are keyed by email
--     address, not by owner, and already read by everyone signed in, by
--     design — so two companies sharing this CRM never cold-email the same
--     bounced or suppressed address twice. Scoping these per company would
--     be a new bug, not a fix.
--   · webhook_secrets/_deliveries/_received and website_sync_state/
--     website_quote_sync are a single outbound/inbound integration with one
--     external website, not a per-company resource — there is one webhook
--     endpoint and one sync cursor regardless of how many companies use
--     this CRM. Left on is_privileged()/is_admin() on purpose.
--   · outreach_prospects' email uniqueness stays GLOBAL (lower(email), not
--     per company) — it already was, by explicit design in 022, and
--     widening it here would be a product decision about whether two
--     companies in one CRM may independently court the same contact, not a
--     security fix. One real consequence of leaving it global: once this
--     migration's RLS lands, a company trying to import a prospect address
--     already held by another, invisible-to-them company will see a plain
--     "already exists" conflict with no row to explain it. Rare — it only
--     fires when two companies in the SAME CRM instance target the exact
--     same address — and a worse failure mode (a vague error) is preferable
--     to leaking the colliding company's prospect to explain it.
--
-- SCHEMA CHANGE: company_id added to seven tables, backfilled from their
-- owner's/connector's default company exactly as 033 backfilled its ten —
-- oldest membership, falling back to the single existing company. Every
-- policy on these tables, and every dependent table's policy that inlined
-- the same owner-or-privileged check against one of them, is rewritten the
-- same two ways 033 established. Nothing dropped, nothing renamed, no row
-- deleted. Safe to re-run.

-- ── company_id on the tables that need their own ───────────────────────
do $$
declare
  t text;
begin
  foreach t in array array[
    'email_accounts', 'email_domains', 'outreach_prospects', 'outreach_imports',
    'outreach_lists', 'outreach_campaigns', 'broadcasts'
  ] loop
    execute format('alter table public.%I add column if not exists company_id uuid references public.companies(id)', t);
  end loop;
end $$;

-- ── backfill, each from the signal the table already carries ───────────
-- The same rule 033 used: the person's oldest membership, so somebody in two
-- companies keeps their existing rows under the company they were in first.

update public.email_accounts a
   set company_id = coalesce(
         (select cm.company_id from public.company_members cm
           where cm.user_id = a.connected_by order by cm.created_at limit 1),
         (select id from public.companies order by created_at limit 1))
 where a.company_id is null;

-- A domain inherits the company of whichever connected mailbox uses it —
-- there is normally exactly one. One with no account yet (health-checked
-- before anybody connected a mailbox on it) falls back to the one company
-- that exists at the time this runs, same as everything in 033.
update public.email_domains d
   set company_id = (
         select a.company_id from public.email_accounts a
          where a.domain_id = d.id and a.company_id is not null
          order by a.created_at limit 1)
 where d.company_id is null;
update public.email_domains
   set company_id = (select id from public.companies order by created_at limit 1)
 where company_id is null;

update public.outreach_prospects p
   set company_id = coalesce(
         (select cm.company_id from public.company_members cm
           where cm.user_id = p.owner_id order by cm.created_at limit 1),
         (select id from public.companies order by created_at limit 1))
 where p.company_id is null;

update public.outreach_imports i
   set company_id = coalesce(
         (select cm.company_id from public.company_members cm
           where cm.user_id = i.imported_by order by cm.created_at limit 1),
         (select id from public.companies order by created_at limit 1))
 where i.company_id is null;

update public.outreach_lists l
   set company_id = coalesce(
         (select cm.company_id from public.company_members cm
           where cm.user_id = l.owner_id order by cm.created_at limit 1),
         (select id from public.companies order by created_at limit 1))
 where l.company_id is null;

update public.outreach_campaigns c
   set company_id = coalesce(
         (select cm.company_id from public.company_members cm
           where cm.user_id = c.owner_id order by cm.created_at limit 1),
         (select id from public.companies order by created_at limit 1))
 where c.company_id is null;

update public.broadcasts b
   set company_id = coalesce(
         (select cm.company_id from public.company_members cm
           where cm.user_id = b.from_id order by cm.created_at limit 1),
         (select id from public.companies order by created_at limit 1))
 where b.company_id is null;

-- ── lock the column down, exactly as 033 did ────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'email_accounts', 'email_domains', 'outreach_prospects', 'outreach_imports',
    'outreach_lists', 'outreach_campaigns', 'broadcasts'
  ] loop
    execute format('alter table public.%I alter column company_id set default public.default_company_id()', t);
    execute format('alter table public.%I alter column company_id set not null', t);
    execute format('create index if not exists %I on public.%I (company_id)', t || '_company_idx', t);
  end loop;
end $$;

-- ── an Admin check with the same company awareness as is_privileged_in ─
-- broadcasts_delete_own used the old, bare is_admin(). Everything else here
-- needed is_privileged_in, which already existed; deleting somebody else's
-- broadcast is the one spot that was Admin-only specifically, so it gets the
-- matching company-scoped version rather than being loosened to Manager too.
create or replace function public.is_admin_in(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.company_members
     where user_id = auth.uid() and company_id = p_company and role = 'Admin'
  );
$$;
grant execute on function public.is_admin_in(uuid) to authenticated;

-- ── email_domains / email_accounts ──────────────────────────────────────
drop policy if exists "email_domains_read" on public.email_domains;
create policy "email_domains_read" on public.email_domains for select
  to authenticated using (public.is_member(company_id));

drop policy if exists "email_domains_write" on public.email_domains;
create policy "email_domains_write" on public.email_domains for all
  to authenticated
  using (public.is_member(company_id) and public.is_privileged_in(company_id))
  with check (public.is_member(company_id) and public.is_privileged_in(company_id));

drop policy if exists "email_accounts_read_own" on public.email_accounts;
create policy "email_accounts_read_own" on public.email_accounts for select
  to authenticated
  using (public.is_member(company_id)
         and (connected_by = auth.uid() or public.is_privileged_in(company_id)));

drop policy if exists "email_accounts_manage_own" on public.email_accounts;
create policy "email_accounts_manage_own" on public.email_accounts for all
  to authenticated
  using (public.is_member(company_id)
         and (connected_by = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id)
              and (connected_by = auth.uid() or public.is_privileged_in(company_id)));

-- Reads company_id straight off email_accounts, so the safe view and
-- my_sending_accounts() need no change themselves — they run with the
-- caller's own rights (security_invoker / the policy above) and simply see
-- fewer rows now.

-- 024's may_manage_email_account(): the refresh token stays unreadable to
-- everyone but the owner and now ONLY Admins/Managers IN THAT MAILBOX'S OWN
-- company.
create or replace function public.may_manage_email_account(p_account_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.email_accounts a
    where a.id = p_account_id
      and public.is_member(a.company_id)
      and (a.connected_by = auth.uid() or public.is_privileged_in(a.company_id))
  );
$$;

-- ── portal_tokens, via the function it was built around ─────────────────
-- customers already carries company_id (033). This is the one that matters
-- most: it is what let an Admin anywhere mint a live link to another
-- company's customer's documents.
create or replace function public.may_manage_customer(p_customer_id text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.customers c
    where c.id = p_customer_id
      and public.is_member(c.company_id)
      and (c.owner_id = auth.uid() or public.is_privileged_in(c.company_id))
  );
$$;

-- ── outreach: prospects, imports, lists, rejects, campaigns, sequences,
--    sends, replies ───────────────────────────────────────────────────────

drop policy if exists "outreach_prospects_rw" on public.outreach_prospects;
create policy "outreach_prospects_rw" on public.outreach_prospects for all
  to authenticated
  using (public.is_member(company_id)
         and (owner_id = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id)
              and (owner_id = auth.uid() or public.is_privileged_in(company_id)));

drop policy if exists "outreach_imports_rw" on public.outreach_imports;
create policy "outreach_imports_rw" on public.outreach_imports for all
  to authenticated
  using (public.is_member(company_id)
         and (imported_by = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id)
              and (imported_by = auth.uid() or public.is_privileged_in(company_id)));

drop policy if exists "outreach_lists_rw" on public.outreach_lists;
create policy "outreach_lists_rw" on public.outreach_lists for all
  to authenticated
  using (public.is_member(company_id)
         and (owner_id = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id)
              and (owner_id = auth.uid() or public.is_privileged_in(company_id)));

-- outreach_rejects, outreach_sequences, outreach_sends and outreach_replies
-- have no company_id of their own — they inline the same owner-or-privileged
-- check against their parent row instead of relying on the parent table's
-- own policy (a plain subquery still runs under RLS, but the predicate was
-- written out by hand rather than trusting the parent's policy, so the old,
-- company-blind half of it has to be rewritten here too, table by table).

drop policy if exists "outreach_rejects_read" on public.outreach_rejects;
create policy "outreach_rejects_read" on public.outreach_rejects for select
  to authenticated
  using (exists (select 1 from public.outreach_lists l
                  where l.id = outreach_rejects.list_id
                    and public.is_member(l.company_id)
                    and (l.owner_id = auth.uid() or public.is_privileged_in(l.company_id))));

drop policy if exists "outreach_rejects_write" on public.outreach_rejects;
create policy "outreach_rejects_write" on public.outreach_rejects for insert
  to authenticated
  with check (exists (select 1 from public.outreach_lists l
                       where l.id = outreach_rejects.list_id
                         and public.is_member(l.company_id)
                         and (l.owner_id = auth.uid() or public.is_privileged_in(l.company_id))));

drop policy if exists "outreach_campaigns_rw" on public.outreach_campaigns;
create policy "outreach_campaigns_rw" on public.outreach_campaigns for all
  to authenticated
  using (public.is_member(company_id)
         and (owner_id = auth.uid() or public.is_privileged_in(company_id)))
  with check (public.is_member(company_id)
              and (owner_id = auth.uid() or public.is_privileged_in(company_id)));

drop policy if exists "outreach_sequences_rw" on public.outreach_sequences;
create policy "outreach_sequences_rw" on public.outreach_sequences for all
  to authenticated
  using (exists (select 1 from public.outreach_campaigns c
                  where c.id = outreach_sequences.campaign_id
                    and public.is_member(c.company_id)
                    and (c.owner_id = auth.uid() or public.is_privileged_in(c.company_id))))
  with check (exists (select 1 from public.outreach_campaigns c
                       where c.id = outreach_sequences.campaign_id
                         and public.is_member(c.company_id)
                         and (c.owner_id = auth.uid() or public.is_privileged_in(c.company_id))));

drop policy if exists "outreach_sends_read" on public.outreach_sends;
create policy "outreach_sends_read" on public.outreach_sends for select
  to authenticated
  using (exists (select 1 from public.outreach_campaigns c
                  where c.id = outreach_sends.campaign_id
                    and public.is_member(c.company_id)
                    and (c.owner_id = auth.uid() or public.is_privileged_in(c.company_id))));

drop policy if exists "outreach_replies_read" on public.outreach_replies;
create policy "outreach_replies_read" on public.outreach_replies for select
  to authenticated
  using (exists (select 1 from public.outreach_prospects p
                  where p.id = outreach_replies.prospect_id
                    and public.is_member(p.company_id)
                    and (p.owner_id = auth.uid() or public.is_privileged_in(p.company_id))));

-- ── broadcasts ───────────────────────────────────────────────────────────
-- "to_id is null" meant everybody signed in; now means everybody in that
-- broadcast's own company — a notice is still something one company's Admin
-- puts on their own team's screens, never every company sharing this CRM.
drop policy if exists "broadcasts_select_mine" on public.broadcasts;
create policy "broadcasts_select_mine" on public.broadcasts for select
  to authenticated
  using (
    expires_at > now()
    and public.is_member(company_id)
    and (to_id is null or to_id = auth.uid() or from_id = auth.uid())
  );

drop policy if exists "broadcasts_insert_privileged" on public.broadcasts;
create policy "broadcasts_insert_privileged" on public.broadcasts for insert
  to authenticated
  with check (public.is_member(company_id) and public.is_privileged_in(company_id) and from_id = auth.uid());

drop policy if exists "broadcasts_delete_own" on public.broadcasts;
create policy "broadcasts_delete_own" on public.broadcasts for delete
  to authenticated
  using (from_id = auth.uid() or public.is_admin_in(company_id));
