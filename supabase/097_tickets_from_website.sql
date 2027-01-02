-- A support ticket raised on techzoidtechnologies.com is the SAME ticket as
-- the one on this desk.
--
-- Until now the website kept its own tickets and this CRM kept its own, and
-- neither knew about the other. A customer who raised a ticket in their
-- account on the website was told we had it, and nobody on this desk ever
-- saw it. That is the gap this closes.
--
-- The website owns the customer's side: who raised it, the subject, the
-- description, the category, and the customer's replies. This desk owns the
-- handling: priority, the SLA clocks, who it is assigned to, internal notes,
-- the resolution code. Each side sends the other only what it owns, so
-- neither can overwrite the other's work.

-- The website's own reference (its "TZ-…" string), so a later push can find
-- the ticket it already created rather than creating a second one.
--
-- UNIQUE, because that is the whole safety property: the website retries a
-- delivery that timed out, and without this the retry becomes a duplicate
-- ticket on the desk, with its own SLA clock, for a customer who asked once.
alter table public.support_tickets
  add column if not exists website_ref text;

create unique index if not exists support_tickets_website_ref_idx
  on public.support_tickets (website_ref)
  where website_ref is not null;

-- Which version of each ticket the website was last told about.
--
-- A SEPARATE TABLE, not a column on the ticket, and the reason is the whole
-- point: 095 put a `touch_support_ticket` trigger on support_tickets that
-- sets `updated_at` on every write. A `pushed_at` column on the ticket would
-- therefore be stamped by the very update that records it, leaving
-- pushed_at < updated_at the instant it was written — so every website
-- ticket would be due again on the next run, and the push would resend the
-- same tickets every minute for ever. Proven on Postgres 16 before this
-- table existed.
--
-- The quotation push already solved this the same way (069). Same shape, so
-- the two read alike.
create table if not exists public.website_ticket_sync (
  ticket_id uuid primary key references public.support_tickets (id) on delete cascade,
  synced_stamp bigint not null,
  synced_at timestamptz not null default now()
);

alter table public.website_ticket_sync enable row level security;

-- Service role only, for the reasons set out at length in 069: the
-- bootstrap's default privileges hand every new table to anon and
-- authenticated, and revoking is the outer lock with RLS as the inner one.
revoke all on public.website_ticket_sync from anon;
revoke all on public.website_ticket_sync from authenticated;

-- A customer's reply, arriving from the website, is an event on the ticket
-- exactly like one of ours. `support_ticket_events` already carries
-- `by_customer` and `internal` for precisely this. What it lacks is a way to
-- recognise a reply it has already stored: the website retries, and a retried
-- reply must not appear twice in the thread a person is reading.
alter table public.support_ticket_events
  add column if not exists website_event_id text;

create unique index if not exists support_ticket_events_website_id_idx
  on public.support_ticket_events (website_event_id)
  where website_event_id is not null;

-- A ticket that came from the website is not "portal": it is the website's
-- account area, which is a different front door with a different sign-in, and
-- when a figure says where tickets come from the two should not be added
-- together. Widened rather than replaced, so every existing row stays valid.
alter table public.support_tickets
  drop constraint if exists support_tickets_source_ck;

alter table public.support_tickets
  add constraint support_tickets_source_ck
  check (source in ('portal', 'website', 'email', 'phone', 'whatsapp', 'crm'));
