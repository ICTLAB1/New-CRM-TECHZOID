-- Proof for 071_renewal_reminders.sql. Raises on anything untrue.
--
-- Run on a throwaway copy of the schema, never on the live database: it
-- writes fixtures.
--
-- 071 exists for ONE REASON — the database, not the job, is what stops a
-- customer being emailed the same renewal notice twice on the same morning.
-- Everything below tests that claim and the three things that qualify it:
-- a different step or channel or day is still allowed, a FAILED attempt
-- must not block the retry that finally works, and the owner's digest is
-- once per owner per day.
--
-- RUNNABLE TWICE: the fixtures are cleared first. A proof that dies on a
-- primary key has not tested anything, and a mutation run against it comes
-- back "caught" when it was never reached.

\set ON_ERROR_STOP on
set request.jwt.claim.role = 'service_role';

delete from public.renewal_reminders where subject_id like 'rr-%';

insert into public.companies(id, name) values
  ('f0000000-0000-0000-0000-0000000000d1', 'Renewal Co')
on conflict (id) do nothing;

do $$
declare
  co uuid := 'f0000000-0000-0000-0000-0000000000d1';
  n  integer;
  ok boolean;
begin
  ------------------------------------------- once per thing per day ----
  -- The whole point. A timer that fires twice, a redeploy mid-run, or
  -- somebody pressing "run now" after the batch has gone out must not
  -- produce a second "your licences expire in 7 days" on the same day.
  insert into public.renewal_reminders
    (company_id, subject_id, step, channel, sent_on, address)
  values (co, 'rr-sub-1', 7, 'email', '2026-12-02', 'buyer@example.invalid');

  ok := false;
  begin
    insert into public.renewal_reminders
      (company_id, subject_id, step, channel, sent_on, address)
    values (co, 'rr-sub-1', 7, 'email', '2026-12-02', 'buyer@example.invalid');
  exception when unique_violation then ok := true;
  end;
  if not ok then
    raise exception 'the same reminder went out twice on the same day';
  end if;

  ----------------------------------- and only the SAME thing is barred ----
  -- Each of these is a legitimately different message. If the index were
  -- scoped more loosely, the 30-day notice would be suppressed by the
  -- 60-day one having already gone, and the customer would hear once
  -- instead of three times.
  insert into public.renewal_reminders (company_id, subject_id, step, channel, sent_on)
  values (co, 'rr-sub-1', 30, 'email',    '2026-12-02'),   -- another step
         (co, 'rr-sub-1',  7, 'whatsapp', '2026-12-02'),   -- the other channel
         (co, 'rr-sub-1',  7, 'email',    '2026-12-03'),   -- another day
         (co, 'rr-sub-2',  7, 'email',    '2026-12-02');   -- another licence

  select count(*) into n from public.renewal_reminders
   where company_id = co and subject_id like 'rr-sub-%';
  if n <> 5 then
    raise exception 'expected 5 distinct reminders, found %', n;
  end if;

  --------------------------------- a failure must not swallow the send ----
  -- `where status <> 'failed'` on the index. A reminder that could not go
  -- out because the mailbox was briefly disconnected has to go out when the
  -- job is rerun — otherwise one transient fault silences that step for
  -- good, and the next one is thirty days later.
  insert into public.renewal_reminders
    (company_id, subject_id, step, channel, sent_on, status, error)
  values (co, 'rr-sub-9', 60, 'email', '2026-12-02', 'failed', 'mailbox disconnected');

  -- Two failures in a morning are two rows: each is a thing that happened.
  insert into public.renewal_reminders
    (company_id, subject_id, step, channel, sent_on, status, error)
  values (co, 'rr-sub-9', 60, 'email', '2026-12-02', 'failed', 'mailbox disconnected again');

  -- And then the one that works is accepted.
  insert into public.renewal_reminders
    (company_id, subject_id, step, channel, sent_on, address)
  values (co, 'rr-sub-9', 60, 'email', '2026-12-02', 'buyer@example.invalid');

  select count(*) into n from public.renewal_reminders
   where subject_id = 'rr-sub-9' and status = 'sent';
  if n <> 1 then
    raise exception 'the retry after a failure did not send exactly once (found %)', n;
  end if;

  -- But a SECOND success on that day is still refused.
  ok := false;
  begin
    insert into public.renewal_reminders
      (company_id, subject_id, step, channel, sent_on)
    values (co, 'rr-sub-9', 60, 'email', '2026-12-02');
  exception when unique_violation then ok := true;
  end;
  if not ok then
    raise exception 'a failed attempt left the day permanently open to repeats';
  end if;

  ------------------------------------------ the owner digest, once ----
  -- One email per owner per morning, however many of their renewals were
  -- told. `step` is 0 and `subject_id` is the owner's user id — see the
  -- migration's note on that column carrying two kinds of key.
  insert into public.renewal_reminders
    (company_id, kind, subject_id, step, channel, sent_on)
  values (co, 'owner-digest', 'rr-user-abc', 0, 'email', '2026-12-02');

  ok := false;
  begin
    insert into public.renewal_reminders
      (company_id, kind, subject_id, step, channel, sent_on)
    values (co, 'owner-digest', 'rr-user-abc', 0, 'email', '2026-12-02');
  exception when unique_violation then ok := true;
  end;
  if not ok then
    raise exception 'the account owner would be sent two digests in one morning';
  end if;

  -- A customer reminder and a digest do not collide even on the same id,
  -- because `kind` is in the key. Contrived, but it is what makes the
  -- shared column safe rather than merely convenient.
  insert into public.renewal_reminders
    (company_id, kind, subject_id, step, channel, sent_on)
  values (co, 'customer', 'rr-user-abc', 0, 'email', '2026-12-02');

  ------------------------------------------ no third meaning for kind ----
  ok := false;
  begin
    insert into public.renewal_reminders
      (company_id, kind, subject_id, step, channel, sent_on)
    values (co, 'something-else', 'rr-x', 0, 'email', '2026-12-02');
  exception when check_violation then ok := true;
  end;
  if not ok then
    raise exception 'kind accepted a value nothing in the product understands';
  end if;

  raise notice '071 proof: all cases hold';
end $$;

-- ── WHO MAY TOUCH IT ────────────────────────────────────────────────────
--
-- MEASURED, NOT ASSUMED. Both locks were tested on a real cluster and each
-- catches what the other misses:
--
--   With the revokes removed and RLS left on, `authenticated` running
--   UPDATE or DELETE gets NO ERROR and changes NOTHING — a command with no
--   policy silently matches no rows. So RLS is the effective lock, and a
--   test that only checks for an error message would report "allowed" and
--   be wrong.
--
--   With RLS disabled and the revokes in place, the same DELETE fails with
--   "permission denied for table renewal_reminders". So the revokes are the
--   lock that survives RLS being switched off for a moment, which is
--   exactly the mistake they exist to cover.
--
-- Below is the part a SQL proof can state: that the grants are as shipped.
do $$
declare
  has_write boolean;
  has_read boolean;
begin
  select bool_or(privilege_type in ('INSERT', 'UPDATE', 'DELETE')) into has_write
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'renewal_reminders'
     and grantee in ('anon', 'authenticated');
  if coalesce(has_write, false) then
    raise exception 'anon or authenticated can still write to the reminder log';
  end if;

  select bool_or(privilege_type = 'SELECT') into has_read
    from information_schema.role_table_grants
   where table_schema = 'public' and table_name = 'renewal_reminders'
     and grantee = 'authenticated';
  if not coalesce(has_read, false) then
    -- Not a nicety: without it the read policy is unreachable and a
    -- salesperson cannot see what their customer was told this morning.
    raise exception 'authenticated cannot read the log, so the select policy is dead';
  end if;

  if not exists (
    select 1 from pg_class where relname = 'renewal_reminders' and relrowsecurity
  ) then
    raise exception 'row-level security is off on the reminder log';
  end if;

  raise notice '071 proof: privileges and RLS are as shipped';
end $$;
