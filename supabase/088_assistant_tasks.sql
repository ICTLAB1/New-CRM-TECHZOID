-- What the assistant worked out that a person still owes somebody.
--
-- WHAT THESE ROWS REALLY ARE. Each one is a sentence derived from reading
-- somebody's mailbox. That makes this table more sensitive than almost
-- anything else in the database: a quotation is company information, but
-- "Rajesh is still waiting on the revised price you promised on Tuesday"
-- is a statement about one person's working day, drawn from their private
-- correspondence. It is theirs.
--
-- SO NOBODY ELSE READS IT. Not a manager, not an Admin, not the person
-- who owns the company. There is no policy below that lets anybody see a
-- row that is not their own, and that is deliberate rather than an
-- oversight to be corrected later: a manager who can read the assistant's
-- notes on their team is reading a summary of their team's email, and
-- nobody consented to that by connecting a mailbox to send quotations.
--
-- If a manager's overview is ever wanted, it needs its own conversation
-- with the people whose mail it is, its own consent, and its own table of
-- figures that are not sentences about individuals. Do not widen this one.
--
-- The server writes with the service role, which bypasses all of this.
-- That is the only writer; the browser never inserts here.

begin;

create table if not exists public.assistant_tasks (
  id uuid primary key default gen_random_uuid(),

  /* WHOSE TASK IT IS. Everything below hangs off this column: the policy,
     the index, and the rebuild that replaces a person's list. */
  user_id uuid not null references auth.users(id) on delete cascade,

  /* One line, as it is shown. "Send Al Noor the revised quotation for the
     15 Business Standard licences." */
  title text not null check (length(btrim(title)) between 1 and 300),

  /* THE SAME TASK, HOWEVER IT WAS CAPITALISED. A rebuild runs on every
     new message, and a model quoting the same ask from a later reply
     phrases it identically but not always in the same case.

     A STORED COLUMN RATHER THAN AN EXPRESSION INDEX, and that is not a
     style choice. `on conflict (user_id, title_key)` needs a unique index
     the planner can match to that column list; an index on
     lower(btrim(title)) is an EXPRESSION index and cannot be matched, so
     every upsert in the rebuild would have failed at runtime. That is the
     bug 028_outreach_email_keys.sql exists to fix, and the upsert-key
     test caught this table making it again. */
  title_key text generated always as (lower(btrim(title))) stored,

  /* Why the assistant thinks so, in its own words — the sentence from the
     email it read it from. Shown when somebody asks "why is this here?",
     which they will, and should. */
  reason text not null default '' check (length(reason) <= 1000),

  /* How pressing, as the assistant judged it. Not a date: a date it
     invented would be read as a commitment somebody made. */
  urgency text not null default 'normal'
    check (urgency in ('overdue', 'today', 'normal', 'whenever')),

  /* The customer this is about, when it could be matched to one. Null is
     ordinary and must stay usable: plenty of real work arrives from an
     address nobody has filed yet. */
  customer_id text references public.customers(id) on delete set null,

  /* The document it concerns, when there is one, so the row can open it.
     Deliberately not a foreign key — quotes, proformas and orders are
     three tables and this points at whichever. A stale id opens nothing,
     which is a worse row, not a broken one. */
  doc_type text check (doc_type in ('quote', 'proforma', 'order', 'invoice')),
  doc_id text,

  /* The message it was read from, so "show me the email" is one click.
     A Graph id, opaque to us. */
  message_id text not null default '',
  thread_id text not null default '',

  /* WHEN THE PERSON HAS DEALT WITH IT. Kept rather than deleted: a rebuild
     runs every time new mail lands, and without this the assistant would
     cheerfully raise the same task again an hour after it was ticked off. */
  done_at timestamptz,

  /* AND WHEN THEY SAID IT WAS NEVER A TASK. Different from done, and the
     difference is the only feedback this thing gets about being wrong. */
  dismissed_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

/* The home page asks exactly one question: what is open for me, most
   pressing first. */
create index if not exists assistant_tasks_open_idx
  on public.assistant_tasks (user_id, done_at, dismissed_at, created_at desc);

/* A rebuild must not raise a task it has already raised. Plain columns,
   so `on conflict (user_id, title_key)` can actually use it. */
create unique index if not exists assistant_tasks_dedupe_idx
  on public.assistant_tasks (user_id, title_key);

alter table public.assistant_tasks enable row level security;

/* ONE POLICY, AND IT NAMES THE PERSON. Not a role, not a company — the
   row's own user_id against the signed-in id. */
create policy "assistant_tasks_own" on public.assistant_tasks
  for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, update on public.assistant_tasks to authenticated;
/* No insert and no delete for a person. The server builds the list; a
   person ticks a row off or dismisses it, which is an update. Letting the
   browser insert here would let anybody write themselves a task that
   looks as though the assistant found it in an email. */
revoke insert, delete on public.assistant_tasks from authenticated;
revoke all on public.assistant_tasks from anon;

/* How far the assistant has read, per person. Separate from the tasks so
   that clearing somebody's list does not make the next run re-read a
   month of mail and bill for it. */
create table if not exists public.assistant_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  /* The received time of the newest message already considered. A rebuild
     looks only past this, which is what keeps "rebuild whenever new mail
     arrives" from meaning "re-read everything, every time". */
  read_through timestamptz,
  last_run_at timestamptz,
  /* What went wrong last time, for the screen to show. Empty when the last
     run was fine. */
  last_error text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.assistant_state enable row level security;

create policy "assistant_state_own" on public.assistant_state
  for select using (user_id = auth.uid());

grant select on public.assistant_state to authenticated;
revoke insert, update, delete on public.assistant_state from authenticated;
revoke all on public.assistant_state from anon;

commit;
