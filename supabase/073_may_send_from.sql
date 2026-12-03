/*
 * One answer to "may this person send mail from that mailbox".
 *
 * ── WHY THIS FUNCTION EXISTS ─────────────────────────────────────────
 *
 * The rule was written once, inside `my_sending_accounts()`, which is what
 * the BROWSER calls to fill the From picker. Nothing on the server asked
 * the same question: the send endpoints took whatever mailbox id arrived
 * and handed it to the mailer, which looks the row up by id and uses it if
 * it has a refresh token. A member of one company could therefore send
 * mail out of another company's shared mailbox by naming its id — not by
 * guessing one, but the moment an id leaked anywhere, nothing stood in the
 * way.
 *
 * A picker that only OFFERS allowed mailboxes is not a permission check.
 * The browser decides what to show; the server decides what may happen.
 *
 * The obvious fix is to re-type the three conditions in JavaScript at each
 * send endpoint, which is how a security boundary starts drifting: the
 * list the browser shows and the check the server makes stop agreeing, and
 * the symptom is either a mailbox nobody can use or one everybody can.
 * So the rule lives here, `my_sending_accounts()` is rewritten to call it,
 * and there is exactly one definition to change.
 *
 * ── THE RULE, UNCHANGED ──────────────────────────────────────────────
 *
 * You may send from a mailbox when you connected it, or you are an admin
 * or manager, or somebody granted it to you — and never when it has been
 * disabled. That is precisely what `my_sending_accounts()` has always
 * returned; this is a move, not a loosening.
 *
 * ── WHY SECURITY DEFINER, AND WHY THAT IS SAFE ───────────────────────
 *
 * `email_accounts` holds refresh tokens, and RLS is per row rather than
 * per column — so a policy wide enough to let a granted user read the row
 * would hand them the token with it. This reads the table as its owner and
 * returns ONE BOOLEAN. No column of that table can escape through it.
 *
 * `search_path` is pinned for the same reason it is pinned on the others:
 * a definer function that resolves names through the caller's search path
 * can be made to call somebody else's `email_accounts`.
 *
 * ── WHOSE PERMISSION IS BEING ASKED ABOUT ────────────────────────────
 *
 * The profile is a PARAMETER rather than auth.uid(), because the server
 * asks this question while acting as the service role on behalf of a
 * signed-in user — there is no auth.uid() there to read. The browser's own
 * call passes auth.uid() and gets the same answer.
 *
 * THAT MAKES IT ANSWERABLE ABOUT SOMEBODY ELSE, which is deliberate and is
 * why it returns nothing but true or false: knowing whether a colleague
 * may send from accounts@ tells you nothing you could not learn by asking
 * them, and it is what lets the server check the real sender rather than
 * the caller.
 */

/*
 * `is_privileged()` reads auth.uid(); this needs the same answer about a
 * NAMED profile, for the service-role path above. Created only if the
 * database does not already have one.
 */
create or replace function public.is_privileged_profile(p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_profile and p.role in ('Admin', 'Manager')
  );
$$;

revoke all on function public.is_privileged_profile(uuid) from public, anon;
grant execute on function public.is_privileged_profile(uuid) to authenticated, service_role;

create or replace function public.may_send_from(p_account uuid, p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.email_accounts a
     where a.id = p_account
       and a.disabled_at is null
       and (
         a.connected_by = p_profile
         or public.is_privileged_profile(p_profile)
         or exists (select 1 from public.email_account_grants g
                     where g.account_id = a.id and g.profile_id = p_profile)
       )
  );
$$;

revoke all on function public.may_send_from(uuid, uuid) from public, anon;
grant execute on function public.may_send_from(uuid, uuid) to authenticated, service_role;

/*
 * The picker's list, now built from the one rule above.
 *
 * SAME ROWS AS BEFORE. It returned the safe view filtered by three
 * conditions written inline; it now returns the safe view filtered by the
 * function that holds those three conditions. A test compares the two
 * against real rows, because "same rule" is a claim and not a guarantee.
 */
create or replace function public.my_sending_accounts()
returns setof public.email_accounts_safe
language sql
stable
security definer
set search_path = public
as $$
  select v.*
    from public.email_accounts_safe v
   where public.may_send_from(v.id, auth.uid());
$$;

revoke all on function public.my_sending_accounts() from public, anon;
grant execute on function public.my_sending_accounts() to authenticated;
