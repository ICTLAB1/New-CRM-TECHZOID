-- Proof for 066_feedback_requests.sql. Raises on anything untrue.
--
-- Reads `sent_to`, which 067 renamed from `contact_email` once a request
-- could also go by WhatsApp. Proofs are run against the schema as it ends
-- up, not as each migration left it.
--
-- Run on a throwaway copy of the schema, never on the live database: it
-- writes a fixture.
--
-- The table's job is to stop a customer being asked twice, and its policies
-- decide whether the answer it gives can be trusted. Each case below is one
-- of those two claims.

\set ON_ERROR_STOP on
set request.jwt.claim.role = 'service_role';

-- RUNNABLE TWICE. The fixture rows below survive the run, and the second
-- pass then died on the primary key rather than on anything it was testing
-- — which is how a mutation came back "caught" when the proof had simply
-- failed to start. Clearing them first makes the result mean what it says.
delete from public.feedback_requests where id like 'fbreq-%';

insert into auth.users(id, email, raw_user_meta_data) values
  ('f0000000-0000-0000-0000-00000000fb01', 'fbsales1@t', '{"name":"FB Sales One"}'::jsonb),
  ('f0000000-0000-0000-0000-00000000fb02', 'fbsales2@t', '{"name":"FB Sales Two"}'::jsonb),
  ('f0000000-0000-0000-0000-00000000fb03', 'fbother@t',  '{"name":"FB Outsider"}'::jsonb)
on conflict (id) do nothing;

insert into public.profiles(id, name, email, role) values
  ('f0000000-0000-0000-0000-00000000fb01', 'FB Sales One', 'fbsales1@t', 'Sales'),
  ('f0000000-0000-0000-0000-00000000fb02', 'FB Sales Two', 'fbsales2@t', 'Sales'),
  ('f0000000-0000-0000-0000-00000000fb03', 'FB Outsider',  'fbother@t',  'Sales')
on conflict (id) do update set role = excluded.role;

insert into public.companies(id, name) values
  ('f0000000-0000-0000-0000-0000000000c1', 'Feedback Co'),
  ('f0000000-0000-0000-0000-0000000000c2', 'Another Co')
on conflict (id) do nothing;

insert into public.company_members(company_id, user_id, role) values
  ('f0000000-0000-0000-0000-0000000000c1', 'f0000000-0000-0000-0000-00000000fb01', 'Sales'),
  ('f0000000-0000-0000-0000-0000000000c1', 'f0000000-0000-0000-0000-00000000fb02', 'Sales'),
  ('f0000000-0000-0000-0000-0000000000c2', 'f0000000-0000-0000-0000-00000000fb03', 'Sales')
on conflict (company_id, user_id) do update set role = excluded.role;

do $$
declare
  n int;
  failed boolean;
begin
  ------------------------------------------------------------- shape ----
  if not exists (select 1 from pg_tables where schemaname='public' and tablename='feedback_requests') then
    raise exception 'feedback_requests was not created';
  end if;

  if not exists (
    select 1 from pg_class where relname = 'feedback_requests' and relrowsecurity
  ) then
    raise exception 'row-level security is not enabled on feedback_requests';
  end if;

  -- NO DELETE POLICY, deliberately: "we already asked this customer" must
  -- not be something a sender can take back to get another go.
  if exists (
    select 1 from pg_policies
     where tablename = 'feedback_requests' and cmd = 'DELETE'
  ) then
    raise exception 'feedback_requests has a DELETE policy; history must not be erasable';
  end if;

  if has_table_privilege('authenticated', 'public.feedback_requests', 'delete') then
    raise exception 'authenticated may delete feedback_requests';
  end if;
  if has_table_privilege('anon', 'public.feedback_requests', 'select') then
    raise exception 'anon may read feedback_requests';
  end if;
end $$;

-- ─────────────────────────────────────────────────────────── as a user --
-- Everything below runs as a real signed-in member, so the policies are
-- doing the judging rather than the proof asserting what they would say.

do $$
declare n int; blocked boolean;
begin
  --------------------------------------- a member files in their own name
  set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-00000000fb01';
  set local request.jwt.claim.role = 'authenticated';
  set local role authenticated;

  insert into public.feedback_requests
    (id, company_id, customer_id, sent_to, sent_by, product, status)
  values
    ('fbreq-1', 'f0000000-0000-0000-0000-0000000000c1', 'cust-1',
     'someone@example.invalid', 'f0000000-0000-0000-0000-00000000fb01',
     'software licences', 'sending');

  select count(*) into n from public.feedback_requests where id = 'fbreq-1';
  if n <> 1 then raise exception 'a member could not record their own request'; end if;

  -- and may move it on from `sending`
  update public.feedback_requests set status = 'sent' where id = 'fbreq-1';

  ----------------------------------- NOT in somebody else's name --------
  -- The screen prints "requested by <name>" to the whole team, so a name
  -- there has to mean something.
  blocked := false;
  begin
    insert into public.feedback_requests
      (id, company_id, customer_id, sent_to, sent_by, status)
    values
      ('fbreq-forged', 'f0000000-0000-0000-0000-0000000000c1', 'cust-1',
       'someone@example.invalid', 'f0000000-0000-0000-0000-00000000fb02', 'sent');
  exception when insufficient_privilege or check_violation then blocked := true;
  end;
  if not blocked then
    raise exception 'a member filed a feedback request under a colleague''s name';
  end if;

  reset role;
end $$;

do $$
declare n int; blocked boolean;
begin
  ------------------------------ a COLLEAGUE sees it, which is the point --
  set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-00000000fb02';
  set local request.jwt.claim.role = 'authenticated';
  set local role authenticated;

  select count(*) into n from public.feedback_requests where customer_id = 'cust-1';
  if n < 1 then
    raise exception 'a colleague cannot see that this customer was already asked; they will ask again';
  end if;

  -------------------- and cannot rewrite somebody else's history ---------
  update public.feedback_requests set status = 'failed' where id = 'fbreq-1';
  if found then
    raise exception 'a colleague rewrote the status of a request they did not send';
  end if;

  reset role;
end $$;

do $$
declare n int;
begin
  ------------------------- ANOTHER COMPANY SEES NOTHING ------------------
  set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-00000000fb03';
  set local request.jwt.claim.role = 'authenticated';
  set local role authenticated;

  select count(*) into n from public.feedback_requests;
  if n <> 0 then
    raise exception 'a member of another company read % feedback requests', n;
  end if;

  reset role;
  raise notice '066 proof passed';
end $$;
