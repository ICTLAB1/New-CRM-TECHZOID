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
