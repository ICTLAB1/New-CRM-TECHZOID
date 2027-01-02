-- The support desk, made into one.
--
-- RE-RUNNABLE. infra/migrate.sh applies every file on every deploy, so
-- every statement here is `if not exists`, `create or replace`, or a
-- drop-then-create. A bare `create function` would fail on the second
-- deploy and take the whole release with it.
--
-- ── WHAT 092 LEFT OUT ────────────────────────────────────────────────
--
-- 092 gave a ticket a subject, a body, a category, a priority and a
-- status. That is enough to record that somebody asked for help and not
-- much else. It cannot say who is working on it, when a reply is owed,
-- what was actually done about it, or what the customer sent us. So:
--
--   1. priority, type and product — WHAT IT IS. Priority existed;
--      type and product are new, and together they are what makes the
--      queue sortable into work rather than a list.
--   2. SLA clocks — WHEN A REPLY IS OWED. Two of them: one for the
--      first response, one for resolution. Computed by the database
--      from the priority, so the promise is the same wherever a ticket
--      is raised from.
--   3. assignment, internal notes, resolution codes — WHO AND WHAT
--      CAME OF IT. Internal notes live in the events table below,
--      behind a flag the portal never selects.
--   4. attachments and reopen — WHAT THEY SENT, AND THE SECOND ROUND.
--      A reopen is counted rather than hidden: a ticket closed three
--      times is a ticket that was never fixed, and the count is how
--      anybody would ever know.

-- ── 1. THE NEW COLUMNS ON THE TICKET ─────────────────────────────────

alter table public.support_tickets
  -- WHAT KIND OF THING this is, which is not the same as what it is
  -- about. "My licence is wrong" and "please add five licences" are
  -- both category=licence, and one is a fault while the other is an
  -- order. Sorting a queue by category mixes them; type separates them.
  add column if not exists ticket_type text not null default 'question',

  -- The product the customer is stuck on. Null where they could not
  -- say — an empty dropdown is better than a guess on a record that
  -- gets reported on.
  add column if not exists product text,

  -- Who owns it. set null rather than cascade: a person leaving must
  -- not delete the support history, it must make the ticket unassigned
  -- so the queue shows it needs somebody.
  add column if not exists assigned_to uuid references public.profiles (id) on delete set null,
  add column if not exists assigned_at timestamptz,

  -- The two clocks. Filled by the trigger below, never by a caller:
  -- a promise the customer can set is not a promise.
  add column if not exists respond_by timestamptz,
  add column if not exists resolve_by timestamptz,

  -- When we actually first replied. Set once and never moved, so the
  -- "did we answer in time" question has an answer that does not
  -- change when somebody replies again a week later.
  add column if not exists first_response_at timestamptz,

  add column if not exists resolved_at timestamptz,
  add column if not exists closed_at timestamptz,

  -- WHAT CAME OF IT. Free text alone makes a support desk unreportable
  -- — you cannot count "we fixed it" against "it was never our fault"
  -- if both are prose. The code is for counting, the note for reading.
  add column if not exists resolution_code text,
  add column if not exists resolution_note text not null default '',

  -- How many times this came back after being resolved. See the note
  -- at the top: this is the number that tells you a fix did not hold.
  add column if not exists reopen_count integer not null default 0,
  add column if not exists reopened_at timestamptz,

  -- Where it came in. The portal is only one door; the desk also takes
  -- tickets raised by staff on a customer's behalf after a phone call.
  add column if not exists source text not null default 'portal',

  -- Who to reply to, captured at the time. Read from the customer
  -- record when a portal ticket is filed, NEVER accepted from the
  -- request — a ticket that can name its own reply address is a way to
  -- make our support team email a stranger on our letterhead.
  add column if not exists contact_name text not null default '',
  add column if not exists contact_email text not null default '',
  add column if not exists contact_phone text not null default '',

  add column if not exists updated_at timestamptz not null default now();

-- The vocabularies. Dropped and recreated rather than `if not exists`,
-- because a re-run must be able to WIDEN a list — adding a product next
-- month should not need a new migration file.
--
-- NOT NULL is deliberate on type and absent on product: every ticket is
-- some kind of thing, and not every ticket is about a product.
alter table public.support_tickets drop constraint if exists support_tickets_type_ck;
alter table public.support_tickets add constraint support_tickets_type_ck
  check (ticket_type in ('question', 'incident', 'request', 'complaint', 'change', 'billing_query'));

alter table public.support_tickets drop constraint if exists support_tickets_product_ck;
alter table public.support_tickets add constraint support_tickets_product_ck
  check (product is null or product in (
    'microsoft_365', 'azure', 'windows_server', 'adobe', 'google_workspace',
    'antivirus', 'tally', 'autodesk', 'hardware', 'networking', 'website', 'email', 'other'));

alter table public.support_tickets drop constraint if exists support_tickets_resolution_ck;
alter table public.support_tickets add constraint support_tickets_resolution_ck
  check (resolution_code is null or resolution_code in (
    'fixed', 'workaround', 'configuration', 'user_error', 'no_fault_found',
    'duplicate', 'withdrawn', 'out_of_scope', 'vendor_issue'));

alter table public.support_tickets drop constraint if exists support_tickets_source_ck;
alter table public.support_tickets add constraint support_tickets_source_ck
  check (source in ('portal', 'email', 'phone', 'whatsapp', 'crm'));

-- A RESOLVED TICKET MUST SAY WHY. Not enforced as a column default,
-- because a ticket is resolved by an update and the code is chosen at
-- that moment; enforced here so it cannot be skipped by any route.
--
-- BACKFILLED FIRST, OR THE DEPLOY DIES. Tickets resolved before this
-- migration ran have no code, and adding a constraint that existing
-- rows violate fails outright and takes the whole release with it.
-- They get 'fixed' — it is what closing one meant at the time, and
-- guessing anything more specific would be inventing history.
update public.support_tickets
   set resolution_code = 'fixed'
 where status in ('resolved', 'closed')
   and resolution_code is null;

alter table public.support_tickets drop constraint if exists support_tickets_resolved_needs_code_ck;
alter table public.support_tickets add constraint support_tickets_resolved_needs_code_ck
  check (status not in ('resolved', 'closed') or resolution_code is not null);

-- The queue's own index: open work, soonest promise first. Partial, so
-- it stays small however long the closed history grows.
create index if not exists support_tickets_due_idx
  on public.support_tickets (resolve_by)
  where status in ('open', 'in_progress');

create index if not exists support_tickets_assigned_idx
  on public.support_tickets (assigned_to)
  where status in ('open', 'in_progress');

-- ── 2. THE SLA CLOCKS ────────────────────────────────────────────────

-- How long each priority gets. ONE DEFINITION, in the database, because
-- the CRM, the portal and any report must agree about what was promised
-- — a target that differs between two screens is not a target.
--
-- Hours rather than business hours, deliberately: business-hours
-- arithmetic needs a holiday calendar nobody maintains, and a wrong
-- calendar makes every figure wrong in a way nobody notices. Plain
-- elapsed hours are honest and slightly harsh.
create or replace function public.ticket_sla_hours(p_priority text)
returns table (respond_hours integer, resolve_hours integer)
language sql
immutable
as $$
  select
    case p_priority
      when 'urgent' then 1
      when 'high'   then 4
      when 'normal' then 8
      else 24
    end,
    case p_priority
      when 'urgent' then 4
      when 'high'   then 24
      when 'normal' then 72
      else 120
    end
$$;

revoke all on function public.ticket_sla_hours(text) from public, anon, authenticated;

-- Fill the clocks, keep updated_at honest, and stamp the lifecycle
-- times. A trigger rather than application code because tickets are
-- written from three places — the portal, the CRM and the desk's own
-- screen — and the clocks must be identical from all three.
create or replace function public.touch_support_ticket()
returns trigger
language plpgsql
as $$
declare
  sla record;
begin
  new.updated_at := now();

  -- The clocks follow the priority, on insert and whenever the
  -- priority is changed. Raising a ticket to urgent must move its due
  -- time, or the escalation means nothing.
  if tg_op = 'INSERT'
     or new.priority is distinct from old.priority
     or new.respond_by is null then
    select * into sla from public.ticket_sla_hours(new.priority);
    new.respond_by := coalesce(new.created_at, now()) + make_interval(hours => sla.respond_hours);
    new.resolve_by := coalesce(new.created_at, now()) + make_interval(hours => sla.resolve_hours);
  end if;

  if tg_op = 'UPDATE' then
    -- Assignment time, set when it changes to somebody and cleared
    -- when it changes to nobody.
    if new.assigned_to is distinct from old.assigned_to then
      new.assigned_at := case when new.assigned_to is null then null else now() end;
    end if;

    -- Resolved and closed stamps. Set when entering the state, and
    -- CLEARED when leaving it — a reopened ticket that kept its
    -- resolved_at would report as both open and resolved.
    if new.status in ('resolved', 'closed') and old.status not in ('resolved', 'closed') then
      new.resolved_at := coalesce(new.resolved_at, now());
    elsif new.status not in ('resolved', 'closed') and old.status in ('resolved', 'closed') then
      -- THE REOPEN. Counted here rather than by the caller so it cannot
      -- be forgotten, and so it counts however the ticket was reopened.
      new.reopen_count  := old.reopen_count + 1;
      new.reopened_at   := now();
      new.resolved_at   := null;
      new.closed_at     := null;
      new.resolution_code := null;
      -- A reopened ticket gets a fresh clock. The old promise was
      -- against a problem we thought was solved; this is a new one.
      select * into sla from public.ticket_sla_hours(new.priority);
      new.respond_by := now() + make_interval(hours => sla.respond_hours);
      new.resolve_by := now() + make_interval(hours => sla.resolve_hours);
    end if;

    if new.status = 'closed' and old.status <> 'closed' then
      new.closed_at := coalesce(new.closed_at, now());
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists support_tickets_touch on public.support_tickets;
create trigger support_tickets_touch
  before insert or update on public.support_tickets
  for each row execute function public.touch_support_ticket();

-- ── 3. THE THREAD ────────────────────────────────────────────────────

-- Every reply, note and state change on a ticket, in one table.
--
-- ONE TABLE AND NOT TWO, with a flag, because the alternative — a
-- public table and a private table — means every screen that shows a
-- conversation has to merge two queries in the right order, and the one
-- that gets it wrong shows an internal note to a customer. Here the
-- portal's query carries `where internal = false` and that is the whole
-- of the rule.
create table if not exists public.support_ticket_events (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.support_tickets (id) on delete cascade,

  -- 'reply' is a message either side can read. 'note' is ours alone.
  -- 'status', 'assign' and 'priority' are the record of what changed,
  -- written by the same code that changed it.
  kind        text not null default 'reply'
                check (kind in ('reply', 'note', 'status', 'assign', 'priority', 'reopen')),

  -- THE FLAG THE PORTAL FILTERS ON. Defaulting to true is deliberate:
  -- a row written by code that forgot to think about it is hidden from
  -- the customer, which is the safe direction to be wrong in.
  internal    boolean not null default true,

  body        text not null default '',

  -- Who wrote it. A staff author has a profile; a customer author has
  -- none and is recorded by name instead, because they have no row in
  -- profiles and never will.
  author_id   uuid references public.profiles (id) on delete set null,
  author_name text not null default '',
  by_customer boolean not null default false,

  created_at  timestamptz not null default now()
);

create index if not exists support_ticket_events_ticket_idx
  on public.support_ticket_events (ticket_id, created_at);

alter table public.support_ticket_events enable row level security;
revoke all on public.support_ticket_events from anon, authenticated;

-- ── 4. ATTACHMENTS ───────────────────────────────────────────────────

-- What the customer sent us: a screenshot of the error, the licence
-- report, the invoice they are querying.
--
-- METADATA ONLY. The bytes live in storage, as every other attachment
-- in this CRM does; this table is what a ticket knows about them.
create table if not exists public.support_ticket_files (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.support_tickets (id) on delete cascade,

  name        text not null,
  -- The storage path. Never a URL: a URL in a column outlives the
  -- bucket it points at and nobody notices until a customer clicks it.
  path        text not null,
  mime        text not null default '',
  bytes       bigint not null default 0,

  uploaded_by uuid references public.profiles (id) on delete set null,
  by_customer boolean not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists support_ticket_files_ticket_idx
  on public.support_ticket_files (ticket_id);

alter table public.support_ticket_files enable row level security;
revoke all on public.support_ticket_files from anon, authenticated;

-- ── 5. THE QUEUE'S NUMBERS ───────────────────────────────────────────

-- What the desk is actually facing, as one row. A view rather than four
-- counts computed in the browser, so the figure on the dashboard and
-- the figure in a report cannot disagree.
create or replace view public.support_queue_summary as
select
  count(*) filter (where status in ('open', 'in_progress'))                      as open_count,
  count(*) filter (where status in ('open', 'in_progress')
                     and assigned_to is null)                                    as unassigned_count,
  count(*) filter (where status in ('open', 'in_progress')
                     and resolve_by < now())                                     as overdue_count,
  count(*) filter (where status in ('open', 'in_progress')
                     and first_response_at is null
                     and respond_by < now())                                     as response_overdue_count,
  count(*) filter (where status in ('open', 'in_progress')
                     and priority = 'urgent')                                    as urgent_count,
  count(*) filter (where resolved_at >= now() - interval '7 days')               as resolved_this_week
from public.support_tickets;

revoke all on public.support_queue_summary from anon;
