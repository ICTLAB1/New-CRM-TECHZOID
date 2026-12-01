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
