/*
 * Which version of each quotation the website was last told about.
 *
 * `synced_stamp` is the quotation's own last-changed time (ms) at the moment it
 * was sent. The one-minute push compares it with the quotation's current stamp
 * and sends only what differs — so a quotation is sent once per change, a lost
 * delivery is retried by simply not being recorded, and nothing needs a queue.
 *
 * Service-role only; readable by Admin/Manager so Settings can show how many
 * quotations the website is holding.
 */
create table if not exists public.website_quote_sync (
  quote_id text primary key,
  synced_stamp bigint not null,
  synced_at timestamptz not null default now()
);

alter table public.website_quote_sync enable row level security;

drop policy if exists "website_quote_sync_select_privileged" on public.website_quote_sync;
create policy "website_quote_sync_select_privileged" on public.website_quote_sync for select
  using (public.is_privileged());

/* ── WHO MAY TOUCH THIS TABLE ─────────────────────────────────────────
 *
 * SERVICE ROLE ONLY. The bootstrap carries
 *   alter default privileges in schema public grant all on tables to
 *   anon, authenticated, service_role
 * so a new table arrives with INSERT, UPDATE and DELETE already granted to
 * every signed-in user and to anonymous callers. Row-level security does
 * block them — a command with no policy is denied — but that leaves one
 * mistake between a stranger and which quotation version the website holds:
 * disable RLS for a moment, or add a permissive policy, and the grants are
 * already open. Privileges are checked before policies, so revoking is the
 * outer lock and RLS the inner one.
 *
 * THE SELECT POLICY BELOW IS NOW UNREACHABLE and is kept deliberately.
 * `authenticated` has no table privilege at all, so an Admin reading this
 * table gets "permission denied" rather than rows — which means Settings
 * cannot show how the link is doing. If that display is wanted, the policy
 * is already correct and the whole change is one line:
 *   grant select on public.website_quote_sync to authenticated;
 */
revoke all on public.website_quote_sync from anon;
revoke all on public.website_quote_sync from authenticated;
