/*
 * Where the one-minute pull from the website has got to.
 *
 * One row. `cursor` is the opaque marker the website gave back after the last
 * event this CRM applied; asking for events "after" it returns only what is new.
 * `last_*` exist so Settings can say "last checked 40 seconds ago, 3 new" — or,
 * when the link is down, say so, instead of showing nothing at all.
 *
 * Service-role only. No policy is created for authenticated users on purpose:
 * the cursor is plumbing, not data a salesperson reads.
 */
create table if not exists public.website_sync_state (
  id text primary key,
  cursor text,
  last_run_at timestamptz,
  last_ok_at timestamptz,
  last_applied integer not null default 0,
  last_error text
);

alter table public.website_sync_state enable row level security;

drop policy if exists "website_sync_state_select_privileged" on public.website_sync_state;
create policy "website_sync_state_select_privileged" on public.website_sync_state for select
  using (public.is_privileged());

/* ── WHO MAY TOUCH THIS TABLE ─────────────────────────────────────────
 *
 * SERVICE ROLE ONLY. The bootstrap carries
 *   alter default privileges in schema public grant all on tables to
 *   anon, authenticated, service_role
 * so a new table arrives with INSERT, UPDATE and DELETE already granted to
 * every signed-in user and to anonymous callers. Row-level security does
 * block them — a command with no policy is denied — but that leaves one
 * mistake between a stranger and the pull's cursor:
 * disable RLS for a moment, or add a permissive policy, and the grants are
 * already open. Privileges are checked before policies, so revoking is the
 * outer lock and RLS the inner one.
 *
 * THE SELECT POLICY BELOW IS NOW UNREACHABLE and is kept deliberately.
 * `authenticated` has no table privilege at all, so an Admin reading this
 * table gets "permission denied" rather than rows — which means Settings
 * cannot show how the link is doing. If that display is wanted, the policy
 * is already correct and the whole change is one line:
 *   grant select on public.website_sync_state to authenticated;
 */
revoke all on public.website_sync_state from anon;
revoke all on public.website_sync_state from authenticated;
