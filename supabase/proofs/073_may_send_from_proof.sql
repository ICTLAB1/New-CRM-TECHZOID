-- Proof for 073_may_send_from.sql. Raises on anything untrue.
--
-- Run on a throwaway copy of the schema, never on the live database: it
-- writes fixtures.
--
-- 073 moved one rule — "may this person send mail from that mailbox" — out
-- of the function the BROWSER calls and into a function the SERVER can call
-- too. Two things therefore have to hold, and both are below: the rule
-- itself must still say what it always said, and the picker's list must
-- still be exactly the mailboxes the rule allows. If those two drift the
-- symptom is either a mailbox nobody can use or one everybody can.
--
-- RUNNABLE TWICE: fixtures are cleared first. A proof that dies on a
-- primary key has not tested anything, and a mutation run against it comes
-- back "caught" when it was never reached.

\set ON_ERROR_STOP on

delete from public.email_account_grants where profile_id::text like '70000000-%';
delete from public.email_accounts where email like 'proof-%';
delete from public.profiles where id::text like '70000000-%';

insert into public.profiles(id, role) values
  ('70000000-0000-0000-0000-000000000001', 'Sales'),
  ('70000000-0000-0000-0000-000000000002', 'Sales'),
  ('70000000-0000-0000-0000-000000000003', 'Admin')
on conflict (id) do update set role = excluded.role;

insert into public.email_accounts(id, email, connected_by, disabled_at) values
  ('70000000-0000-0000-0000-0000000000aa', 'proof-mine@example.invalid',    '70000000-0000-0000-0000-000000000001', null),
  ('70000000-0000-0000-0000-0000000000bb', 'proof-theirs@example.invalid',  '70000000-0000-0000-0000-000000000002', null),
  ('70000000-0000-0000-0000-0000000000cc', 'proof-granted@example.invalid', '70000000-0000-0000-0000-000000000002', null),
  ('70000000-0000-0000-0000-0000000000dd', 'proof-off@example.invalid',     '70000000-0000-0000-0000-000000000001', now())
on conflict (id) do update set connected_by = excluded.connected_by, disabled_at = excluded.disabled_at;

insert into public.email_account_grants(account_id, profile_id)
values ('70000000-0000-0000-0000-0000000000cc', '70000000-0000-0000-0000-000000000001');

do $$
declare
  u1 uuid := '70000000-0000-0000-0000-000000000001';  -- connected "mine", granted "granted"
  u2 uuid := '70000000-0000-0000-0000-000000000002';  -- connected "theirs" and "granted"
  adm uuid := '70000000-0000-0000-0000-000000000003'; -- Admin
  mine uuid := '70000000-0000-0000-0000-0000000000aa';
  theirs uuid := '70000000-0000-0000-0000-0000000000bb';
  granted uuid := '70000000-0000-0000-0000-0000000000cc';
  off_ uuid := '70000000-0000-0000-0000-0000000000dd';
begin
  ------------------------------------------------ the rule, unchanged ----
  if not public.may_send_from(mine, u1) then
    raise exception 'somebody cannot send from the mailbox they connected';
  end if;

  -- THE HOLE THIS CLOSES. Before 073 the browser was the only thing that
  -- checked: the send endpoints took whatever mailbox id arrived and handed
  -- it to the mailer, which uses any row that has a refresh token. A picker
  -- that only OFFERS allowed mailboxes is not a permission check.
  if public.may_send_from(theirs, u1) then
    raise exception 'one person can send from another person''s mailbox';
  end if;

  if not public.may_send_from(granted, u1) then
    raise exception 'a granted mailbox is refused to the person it was granted to';
  end if;

  -- Disabled beats everything, including ownership and Admin: a mailbox is
  -- switched off because it must not be used.
  if public.may_send_from(off_, u1) then
    raise exception 'a disabled mailbox can still be sent from by its owner';
  end if;
  if public.may_send_from(off_, adm) then
    raise exception 'a disabled mailbox can still be sent from by an admin';
  end if;

  if not public.may_send_from(theirs, adm) then
    raise exception 'an admin cannot send from a colleague''s mailbox';
  end if;

  ------------------------------------------- nothing, said as nothing ----
  if public.may_send_from('70000000-0000-0000-0000-0000000000ff', u1) then
    raise exception 'an account id that does not exist is allowed';
  end if;
  if coalesce(public.may_send_from(mine, null), true) then
    raise exception 'a null profile is allowed, or answers null instead of false';
  end if;
  if coalesce(public.may_send_from(null, u1), true) then
    raise exception 'a null account is allowed, or answers null instead of false';
  end if;

  raise notice '073 proof: the rule holds';
end $$;

/*
 * THE PICKER AND THE RULE ARE THE SAME SET.
 *
 * my_sending_accounts() is what fills the From picker in the browser, and
 * it now calls may_send_from rather than repeating its conditions. "Same
 * rule" is a claim, so this counts both sides for each person and compares
 * them. A mismatch either hides a mailbox somebody may use or offers one
 * they may not — and the second is the one that matters.
 */
do $$
declare
  who uuid;
  from_picker integer;
  from_rule integer;
begin
  foreach who in array array[
    '70000000-0000-0000-0000-000000000001'::uuid,
    '70000000-0000-0000-0000-000000000002'::uuid,
    '70000000-0000-0000-0000-000000000003'::uuid
  ] loop
    perform set_config('test.uid', who::text, true);
    select count(*) into from_picker from public.my_sending_accounts();
    select count(*) into from_rule from public.email_accounts a where public.may_send_from(a.id, who);

    if from_picker <> from_rule then
      raise exception 'the picker offers % mailboxes to % but the rule allows %',
        from_picker, who, from_rule;
    end if;
  end loop;

  raise notice '073 proof: the picker and the rule agree';
end $$;

-- ── WHO MAY ASK ─────────────────────────────────────────────────────────
do $$
begin
  if exists (
    select 1 from information_schema.role_routine_grants
     where routine_schema = 'public' and routine_name = 'may_send_from' and grantee = 'anon'
  ) then
    raise exception 'anon can ask which mailboxes somebody may send from';
  end if;

  -- The server asks this as the service role, on behalf of a signed-in
  -- user; without the grant every send that names a mailbox would fail.
  if not exists (
    select 1 from information_schema.role_routine_grants
     where routine_schema = 'public' and routine_name = 'may_send_from' and grantee = 'service_role'
  ) then
    raise exception 'the server cannot ask the question it exists to ask';
  end if;

  -- SECURITY DEFINER, because email_accounts holds refresh tokens and RLS
  -- is per row rather than per column. The function returns one boolean,
  -- so no column of that table can escape through it.
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'may_send_from' and p.prosecdef
  ) then
    raise exception 'may_send_from is not security definer and cannot see the table it must read';
  end if;

  -- A definer function that resolves names through the caller's search path
  -- can be pointed at somebody else's email_accounts.
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'may_send_from'
       and array_to_string(p.proconfig, ',') like '%search_path=public%'
  ) then
    raise exception 'may_send_from does not pin its search_path';
  end if;

  raise notice '073 proof: the grants and the definer settings are as shipped';
end $$;
