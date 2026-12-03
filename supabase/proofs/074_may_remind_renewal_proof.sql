-- Proof for 074_may_remind_renewal.sql. Raises on anything untrue.
--
-- Run on a throwaway copy of the schema, never on the live database: it
-- writes fixtures.
--
-- The claim 074 makes is that it gives the SAME answer as the row-level
-- security policy on subscriptions. That is a claim and not a guarantee, so
-- the second block below counts both sides against the same rows and
-- compares them. If they drift, the symptom is either a renewal nobody can
-- send or one anybody can — and the second is the one that matters.
--
-- RUNNABLE TWICE: fixtures are cleared first. A proof that dies on a primary
-- key has not tested anything, and a mutation run against it comes back
-- "caught" when it was never reached.

\set ON_ERROR_STOP on

delete from public.subscriptions where id like 'proof-sub-%';
delete from public.company_members where user_id::text like '80000000-%';
delete from public.profiles where id::text like '80000000-%';
delete from public.companies where id::text like '80000000-0000-4000-8000-00000000c%';

insert into public.companies(id, name) values
  ('80000000-0000-4000-8000-00000000c001', 'Proof Company One'),
  ('80000000-0000-4000-8000-00000000c002', 'Proof Company Two')
on conflict (id) do update set name = excluded.name;

insert into public.profiles(id, role) values
  ('80000000-0000-0000-0000-000000000001', 'Sales'),   -- owns the sub
  ('80000000-0000-0000-0000-000000000002', 'Sales'),   -- colleague, same company
  ('80000000-0000-0000-0000-000000000003', 'Admin'),   -- admin in company one
  ('80000000-0000-0000-0000-000000000004', 'Admin'),   -- admin in company TWO
  /* Belongs to BOTH: Sales here, Admin there. The one fixture that can
     tell "privileged in that company" apart from "privileged anywhere". */
  ('80000000-0000-0000-0000-000000000005', 'Admin'),
  /* Owns a subscription in company one and is NOT a member of it: somebody
     who left. Their records do not leave with them. */
  ('80000000-0000-0000-0000-000000000006', 'Sales')
on conflict (id) do update set role = excluded.role;

insert into public.company_members(company_id, user_id, role) values
  ('80000000-0000-4000-8000-00000000c001', '80000000-0000-0000-0000-000000000001', 'Sales'),
  ('80000000-0000-4000-8000-00000000c001', '80000000-0000-0000-0000-000000000002', 'Sales'),
  ('80000000-0000-4000-8000-00000000c001', '80000000-0000-0000-0000-000000000003', 'Admin'),
  ('80000000-0000-4000-8000-00000000c002', '80000000-0000-0000-0000-000000000004', 'Admin'),
  ('80000000-0000-4000-8000-00000000c001', '80000000-0000-0000-0000-000000000005', 'Sales'),
  ('80000000-0000-4000-8000-00000000c002', '80000000-0000-0000-0000-000000000005', 'Admin')
on conflict do nothing;

insert into public.subscriptions(id, owner_id, company_id, data) values
  ('proof-sub-1', '80000000-0000-0000-0000-000000000001',
   '80000000-0000-4000-8000-00000000c001', '{"product":"Proof Suite"}'::jsonb),
  ('proof-sub-2', '80000000-0000-0000-0000-000000000006',
   '80000000-0000-4000-8000-00000000c001', '{"product":"Proof Suite"}'::jsonb)
on conflict (id) do update set owner_id = excluded.owner_id, company_id = excluded.company_id;

do $$
declare
  mine uuid := '80000000-0000-0000-0000-000000000001';
  colleague uuid := '80000000-0000-0000-0000-000000000002';
  admin_here uuid := '80000000-0000-0000-0000-000000000003';
  admin_elsewhere uuid := '80000000-0000-0000-0000-000000000004';
  sales_here_admin_there uuid := '80000000-0000-0000-0000-000000000005';
  left_the_company uuid := '80000000-0000-0000-0000-000000000006';
begin
  if not public.may_remind_renewal('proof-sub-1', mine) then
    raise exception 'the account owner cannot remind their own customer';
  end if;

  -- A salesperson in the same company who does not own the record. The
  -- select policy hides it from them, so they must not be able to mail
  -- about it either.
  if public.may_remind_renewal('proof-sub-1', colleague) then
    raise exception 'a colleague can mail a customer whose record they cannot even see';
  end if;

  if not public.may_remind_renewal('proof-sub-1', admin_here) then
    raise exception 'an admin in the company cannot remind its customer';
  end if;

  -- THE ONE THAT MATTERS. Privileged ANYWHERE is the wrong question: it is
  -- what would let one company's admin mail another company's customers.
  if public.may_remind_renewal('proof-sub-1', admin_elsewhere) then
    raise exception 'another company''s admin can mail our customer';
  end if;

  -- PRIVILEGED IN THAT COMPANY, not privileged anywhere. This person is a
  -- plain salesperson here and an Admin in the other company, and does not
  -- own the record -- so the answer is no. Reading the rank from the
  -- profile, or from any membership rather than THIS company's, lets them
  -- mail a customer whose record they cannot see.
  if public.may_remind_renewal('proof-sub-1', sales_here_admin_there) then
    raise exception 'being an admin of another company grants rights in this one';
  end if;

  -- OWNING A ROW IS NOT MEMBERSHIP. Somebody who has left still owns the
  -- records they raised -- ownership is how the handover screen finds them
  -- -- and must not be able to mail those customers on the way out. The
  -- select policy already hides the row from them; this says the same.
  if public.may_remind_renewal('proof-sub-2', left_the_company) then
    raise exception 'somebody who left the company can still mail its customers';
  end if;

  ------------------------------------------- nothing, said as nothing ----
  if public.may_remind_renewal('proof-sub-does-not-exist', mine) then
    raise exception 'a subscription that does not exist is allowed';
  end if;
  if coalesce(public.may_remind_renewal('proof-sub-1', null), true) then
    raise exception 'a null profile is allowed, or answers null instead of false';
  end if;
  if coalesce(public.may_remind_renewal(null, mine), true) then
    raise exception 'a null subscription is allowed, or answers null instead of false';
  end if;

  raise notice '074 proof: the rule holds';
end $$;

/*
 * THE FUNCTION AND THE POLICY ARE THE SAME SET.
 *
 * 074 says in a function what subscriptions_select says in a policy. "Same
 * rule" is a claim, so this counts both sides for each person and compares
 * them. A mismatch either hides a renewal somebody may chase or offers one
 * they may not.
 */
do $$
declare
  who uuid;
  from_policy integer;
  from_rule integer;
begin
  foreach who in array array[
    '80000000-0000-0000-0000-000000000001'::uuid,
    '80000000-0000-0000-0000-000000000002'::uuid,
    '80000000-0000-0000-0000-000000000003'::uuid,
    '80000000-0000-0000-0000-000000000004'::uuid,
    '80000000-0000-0000-0000-000000000005'::uuid,
    '80000000-0000-0000-0000-000000000006'::uuid
  ] loop
    perform set_config('test.uid', who::text, true);

    select count(*) into from_policy
      from public.subscriptions s
     where s.id like 'proof-sub-%'
       and public.is_member(s.company_id)
       and (s.owner_id = who or public.is_privileged_in(s.company_id));

    select count(*) into from_rule
      from public.subscriptions s
     where s.id like 'proof-sub-%'
       and public.may_remind_renewal(s.id, who);

    if from_policy <> from_rule then
      raise exception 'the policy gives % subscriptions to % but the rule gives %',
        from_policy, who, from_rule;
    end if;
  end loop;

  raise notice '074 proof: the function and the policy agree';
end $$;

-- ── WHO MAY ASK ─────────────────────────────────────────────────────────
do $$
begin
  if exists (
    select 1 from information_schema.role_routine_grants
     where routine_schema = 'public' and routine_name = 'may_remind_renewal' and grantee = 'anon'
  ) then
    raise exception 'anon can ask who may mail a customer';
  end if;

  if not exists (
    select 1 from information_schema.role_routine_grants
     where routine_schema = 'public' and routine_name = 'may_remind_renewal' and grantee = 'service_role'
  ) then
    raise exception 'the server cannot ask the question it exists to ask';
  end if;

  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'may_remind_renewal' and p.prosecdef
  ) then
    raise exception 'may_remind_renewal is not security definer and cannot read the tables it must';
  end if;

  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'may_remind_renewal'
       and array_to_string(p.proconfig, ',') like '%search_path=public%'
  ) then
    raise exception 'may_remind_renewal does not pin its search_path';
  end if;

  raise notice '074 proof: the grants and the definer settings are as shipped';
end $$;

/*
 * THE THIRD KIND OF ROW, AND WHAT IT MUST NOT COST.
 *
 * 074 lets a person send a reminder from the screen. Two things have to be
 * true at once: that row can be written, and writing it does not weaken the
 * guarantee that stops the JOB sending twice.
 */
delete from public.renewal_reminders where subject_id like 'proof-sub-%';

do $$
declare
  co uuid := '80000000-0000-4000-8000-00000000c001';
  row_one uuid;
begin
  -- A reminder somebody sent on purpose.
  insert into public.renewal_reminders(company_id, kind, subject_id, step, channel, sent_on)
  values (co, 'manual', 'proof-sub-1', 30, 'email', date '2026-12-03');

  -- AND AGAIN, THE SAME DAY. Usually because the first went to the wrong
  -- address. Refusing it would block a send somebody needs; swallowing the
  -- row would leave the record of it in a log file.
  begin
    insert into public.renewal_reminders(company_id, kind, subject_id, step, channel, sent_on)
    values (co, 'manual', 'proof-sub-1', 30, 'email', date '2026-12-03');
  exception when unique_violation then
    raise exception 'a second manual send on the same day cannot be recorded';
  end;

  if (select count(*) from public.renewal_reminders
       where kind = 'manual' and subject_id = 'proof-sub-1') <> 2 then
    raise exception 'both manual sends were not recorded';
  end if;

  ---------------------------------------------------------------------
  -- THE JOB'S GUARANTEE, UNTOUCHED. This is the whole point of the
  -- index: the job asks for the row before it sends, and the database
  -- refusing it IS the refusal to send. A manual row must not have
  -- bought that away.
  insert into public.renewal_reminders(company_id, kind, subject_id, step, channel, sent_on)
  values (co, 'customer', 'proof-sub-1', 30, 'email', date '2026-12-03')
  returning id into row_one;

  begin
    insert into public.renewal_reminders(company_id, kind, subject_id, step, channel, sent_on)
    values (co, 'customer', 'proof-sub-1', 30, 'email', date '2026-12-03');
    raise exception 'the job can now send the same reminder twice in one day';
  exception when unique_violation then
    null;  -- correct: this is the refusal the job reads
  end;

  -- ...and a manual send does NOT suppress the scheduled one, because the
  -- two are different kinds. Reminding somebody today is not a reason to
  -- cancel the reminder they were promised at thirty days.
  if row_one is null then
    raise exception 'the scheduled reminder was blocked by the manual one';
  end if;

  raise notice '074 proof: a manual send records freely and costs the job nothing';
end $$;

delete from public.renewal_reminders where subject_id like 'proof-sub-%';
