/*
 * Every renewal reminder this CRM has sent, and every one it could not.
 *
 * ── WHY THIS TABLE HAS TO EXIST ──────────────────────────────────────
 *
 * THE DATABASE IS WHAT STOPS A CUSTOMER BEING EMAILED TWICE. The daily job
 * can run more than once on the same morning — a timer that fires twice, a
 * redeploy mid-run, somebody pressing "run now" after it has already gone
 * out — and a second "your licences expire in 7 days" on the same day is
 * worse than none at all: it tells the customer nobody here is watching.
 * The WhatsApp side already had this guarantee, from
 * whatsapp_messages_once_idx; email had nowhere to record what it had done,
 * so it gets the same guarantee here rather than a check in the job that
 * two concurrent runs would both pass.
 *
 * AND IT IS WHERE A FAILURE BECOMES VISIBLE. A reminder that reached nobody
 * because the customer has no email address on file is invisible otherwise
 * — the job logs to a console nobody reads at 10am. Refusals are written
 * here with the reason, so the account owner's digest can say "NOT TOLD —
 * no email address on the customer", which is a thing only they can fix.
 *
 * ── THE SHAPE, AND THE ONE COMPROMISE IN IT ──────────────────────────
 *
 * `subject_id` IS NOT ALWAYS A SUBSCRIPTION. For a customer reminder it is
 * the subscription's id. For the account owner's morning digest it is the
 * owner's user id, and `step` is 0, because a digest covers several steps at
 * once and belongs to a person rather than to one licence. That is one
 * column carrying two kinds of key, which is not free: it is why `kind` is
 * part of the unique index and why there is no foreign key on this column.
 * The alternative was a second table and a second index for one row a day,
 * and a reader who had to know both. `kind` is checked, so a third meaning
 * cannot be added by accident.
 *
 * NO CUSTOMER DATA. The reminder's words are not stored — they are
 * regenerated from renewalMessages.mjs — and nor is the customer's name.
 * `address` holds the email or number it went to, which is the one fact
 * needed to answer "where did that go"; nothing here needs the body.
 *
 * SERVICE ROLE ONLY FOR WRITING. Every row is written by the daily job.
 * A browser that could insert here could silence a customer's reminder by
 * claiming it had already been sent.
 */

create table if not exists public.renewal_reminders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,

  /* 'customer' — a reminder to the customer about one subscription.
     'owner-digest' — the account owner's summary of their morning. */
  kind text not null default 'customer',

  /* The subscription, or the owner's user id for a digest. See above. */
  subject_id text not null,

  /* 60, 30 or 7 — or 0 for a digest, which spans them. Not constrained to
     the three on purpose: if the business adds a 90-day step, old rows must
     stay readable and this table must not need a migration to accept it. */
  step integer not null default 0,

  /* 'email' or 'whatsapp'. */
  channel text not null,

  /* India's date, decided by the job, not by the server's clock — the job
     runs in UTC and the business works in IST, so a row written at 10:00
     IST would otherwise be dated the previous day for four and a half
     hours. See todayInIndia in netlify/lib/whatsappSchedule.mjs. */
  sent_on date not null,

  /* 'sent' or 'failed'. A refusal is a row, not a silence. */
  status text not null default 'sent',

  /* Where it went: an email address or a WhatsApp number. Empty on a
     refusal that had nowhere to send to. */
  address text not null default '',

  /* Why it did not go, in the words the owner's digest shows. */
  error text not null default '',

  created_at timestamptz not null default now()
);

/* A third meaning for subject_id cannot be introduced by accident. */
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'renewal_reminders_kind_check'
  ) then
    alter table public.renewal_reminders
      add constraint renewal_reminders_kind_check
      check (kind in ('customer', 'owner-digest'));
  end if;
end $$;

/*
 * ONCE PER THING PER DAY. Same company, same subject, same step, same
 * channel, same day = one row. A second run of the job asks for the row,
 * the database refuses it, and nothing is sent.
 *
 * `where status <> 'failed'` so that a refusal does NOT block the real
 * send: a reminder that could not go out this morning because the mailbox
 * was briefly disconnected must still go out when somebody reruns the job
 * ten minutes later. This mirrors whatsapp_messages_once_idx exactly, and
 * for the same reason.
 *
 * SCOPED BY THE DAY rather than for all time, because the three steps are
 * three different days and a resent reminder after a genuine problem is
 * legitimate. The step is in the key as well, so the 30-day notice is never
 * suppressed by the 60-day one having gone out.
 */
create unique index if not exists renewal_reminders_once_idx
  on public.renewal_reminders (company_id, kind, subject_id, step, channel, sent_on)
  where status <> 'failed';

/* "What has this subscription been told, and when" — the question the
   Subscriptions screen will ask once this is on a screen at all. */
create index if not exists renewal_reminders_subject_idx
  on public.renewal_reminders (company_id, subject_id, sent_on desc);

alter table public.renewal_reminders enable row level security;

/*
 * ANY MEMBER MAY READ IT. A salesperson about to ring a customer needs to
 * know what that customer was told this morning; hiding it would mean
 * ringing to ask what the CRM already knows. Reading is all they get —
 * there is no insert, update or delete policy, so those commands are denied
 * for want of one.
 */
drop policy if exists "renewal_reminders_select" on public.renewal_reminders;
create policy "renewal_reminders_select" on public.renewal_reminders for select
  to authenticated
  using (public.is_member(company_id));

/* ── WHO MAY TOUCH THIS TABLE ─────────────────────────────────────────
 *
 * The bootstrap carries
 *   alter default privileges in schema public grant all on tables to
 *   anon, authenticated, service_role
 * so this table arrived with INSERT, UPDATE and DELETE already granted to
 * every signed-in user and to anonymous callers. RLS does block them today
 * — a command with no policy is denied — but that leaves exactly one
 * mistake between a stranger and this log: disable RLS for a moment, or add
 * a permissive policy, and the grants are already open. Privileges are
 * checked before policies, so revoking is the outer lock and RLS the inner
 * one.
 *
 * Revoked in full and then granted back only SELECT, so the read policy
 * above is reachable and the write commands are refused twice over.
 */
revoke all on public.renewal_reminders from anon;
revoke all on public.renewal_reminders from authenticated;
grant select on public.renewal_reminders to authenticated;
