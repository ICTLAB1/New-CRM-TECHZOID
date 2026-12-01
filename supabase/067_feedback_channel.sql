/*
 * A review request can go by WhatsApp as well as by email.
 *
 * WHY THE COLUMN IS RENAMED RATHER THAN REUSED. 066 called it
 * `contact_email`, because at the time that is all it could hold. A row
 * recording a WhatsApp message would have put a phone number in a column
 * called contact_email, and the next person to read this table would have
 * believed it — in a query, in a mail merge, or in a support answer to a
 * customer asking where we wrote to them. The table is a day old and holds
 * nothing worth keeping, so the honest name is cheap now and expensive
 * later.
 *
 * WHY THE NINETY-DAY RULE SPANS BOTH CHANNELS and does not count them
 * separately: a customer emailed on Monday and messaged on WhatsApp on
 * Tuesday has been asked twice. That they arrived by different routes is
 * our business, not theirs. `channel` is recorded so the screen can say
 * which, never so the guard can be dodged.
 *
 * Idempotent: safe to run twice.
 */

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'feedback_requests'
       and column_name = 'contact_email'
  ) then
    alter table public.feedback_requests rename column contact_email to sent_to;
  end if;
end $$;

/* email | whatsapp. Defaulted rather than back-filled: every row written
   before this migration went by email, because that was the only way to
   send one. */
alter table public.feedback_requests
  add column if not exists channel text not null default 'email';

/* A value outside the two the application writes is a bug that should stop
   at the database rather than reach a screen that has no idea how to
   describe it. */
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'feedback_requests_channel_check'
       and conrelid = 'public.feedback_requests'::regclass
  ) then
    alter table public.feedback_requests
      add constraint feedback_requests_channel_check
      check (channel in ('email', 'whatsapp'));
  end if;
end $$;
