/*
 * One answer to "may this person send a renewal reminder for that
 * subscription".
 *
 * ── WHY THIS FUNCTION EXISTS ─────────────────────────────────────────
 *
 * The renewal reminder could only ever be sent by the nightly job, which
 * runs as the service role and answers to nobody: it picks the
 * subscriptions that are exactly 60, 30 or 7 days out and emails those.
 * Sending one on purpose — because a customer asked, or because the
 * renewal is 34 days out and the conversation is happening today — had no
 * route at all.
 *
 * A "send it now" button is a request from a BROWSER, and the service role
 * is what actually sends. So something has to decide whether this
 * particular person may send about this particular subscription, and the
 * answer must be the same one row-level security already gives.
 *
 * ── THE RULE, COPIED FROM THE POLICY AND NOT RESTATED ────────────────
 *
 * `subscriptions_select` in 033 reads:
 *
 *     is_member(company_id)
 *       and (owner_id = auth.uid() or is_privileged_in(company_id))
 *
 * which is: you belong to the company that owns the row, AND it is yours
 * or you are an Admin or Manager IN THAT COMPANY. This is that sentence
 * with the profile passed in rather than read from auth.uid(), because the
 * server asks it while acting as the service role on behalf of somebody
 * signed in, and there is no auth.uid() there to read.
 *
 * It is deliberately NOT re-typed in JavaScript at the endpoint. That is
 * how a security boundary starts drifting — the same argument 073 makes
 * about may_send_from, and the same reason this is a function and not three
 * conditions in a handler. A proof compares both sides against real rows.
 *
 * ── WHY SECURITY DEFINER ─────────────────────────────────────────────
 *
 * It reads `subscriptions` and `company_members` as their owner and returns
 * ONE BOOLEAN. No column of either table can escape through it, and the
 * caller learns nothing it could not learn by pressing the button.
 *
 * `search_path` is pinned for the reason it is pinned on the others: a
 * definer function that resolves names through the caller's search path can
 * be pointed at somebody else's tables.
 */

create or replace function public.may_remind_renewal(p_subscription text, p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.subscriptions s
     where s.id = p_subscription
       /* A member of the company that owns the row. */
       and exists (
         select 1 from public.company_members m
          where m.user_id = p_profile and m.company_id = s.company_id
       )
       /* ...and it is theirs, or they are privileged IN THAT COMPANY.
          Privileged anywhere is the wrong question: it is what would let
          one company's Admin mail the other's customers. */
       and (
         s.owner_id = p_profile
         or exists (
           select 1 from public.company_members m
            where m.user_id = p_profile
              and m.company_id = s.company_id
              and m.role in ('Admin', 'Manager')
         )
       )
  );
$$;

revoke all on function public.may_remind_renewal(text, uuid) from public, anon;
grant execute on function public.may_remind_renewal(text, uuid) to authenticated, service_role;

/*
 * ── A THIRD KIND OF ROW: ONE SOMEBODY SENT ON PURPOSE ────────────────
 *
 * 071 allowed two kinds, 'customer' and 'owner-digest', and said a third
 * meaning for subject_id must not be introduced by accident. This is that
 * third meaning introduced on purpose: 'manual' is a reminder a person sent
 * from the screen, about one subscription, exactly like 'customer' — the
 * difference is who decided to send it.
 */
alter table public.renewal_reminders drop constraint if exists renewal_reminders_kind_check;
alter table public.renewal_reminders
  add constraint renewal_reminders_kind_check
  check (kind in ('customer', 'owner-digest', 'manual'));

/*
 * ── A MANUAL SEND IS HISTORY, NOT A CLAIM ────────────────────────────
 *
 * The unique index is what stops the JOB sending twice: it asks for the row
 * before it sends, and the database refusing it is the refusal to send.
 * That guarantee is untouched here — 'customer' and 'owner-digest' are
 * still one row per subject, per step, per channel, per day.
 *
 * 'manual' is excluded from it. A person who sends a reminder twice in one
 * day has usually just watched the first one go to the wrong address, and
 * the second send must not be refused — nor must its history row be
 * swallowed, which is what would happen with the index in the way: the mail
 * leaves, the insert fails, and the record of it is a line in a log.
 *
 * Sending twice is also already governed, by the rate limit on the
 * endpoint. An index is the wrong place to say "not too often".
 */
drop index if exists public.renewal_reminders_once_idx;
create unique index renewal_reminders_once_idx
  on public.renewal_reminders (company_id, kind, subject_id, step, channel, sent_on)
  where status <> 'failed' and kind <> 'manual';
