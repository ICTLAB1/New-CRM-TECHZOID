-- Proof for 067_feedback_channel.sql. Raises on anything untrue.
--
-- Run on a throwaway copy of the schema, never on the live database: it
-- writes fixtures.
--
-- 067 makes one claim: a review request can be recorded as having gone by
-- WhatsApp, and the table says which route it took without lying about it.
-- Three things have to hold for that, and each is a case below.
--
-- RUNNABLE TWICE, like the 066 proof: the fixtures below are cleared first,
-- because a proof that dies on a primary key has not tested anything, and a
-- mutation run against it comes back "caught" when it was never reached.

\set ON_ERROR_STOP on
set request.jwt.claim.role = 'service_role';

delete from public.feedback_requests where id like 'fbch-%';

insert into auth.users(id, email, raw_user_meta_data) values
  ('f0000000-0000-0000-0000-00000000fc01', 'fbch1@t', '{"name":"FB Channel One"}'::jsonb)
on conflict (id) do nothing;

insert into public.profiles(id, name, email, role) values
  ('f0000000-0000-0000-0000-00000000fc01', 'FB Channel One', 'fbch1@t', 'Sales')
on conflict (id) do update set role = excluded.role;

insert into public.companies(id, name) values
  ('f0000000-0000-0000-0000-0000000000c3', 'Channel Co')
on conflict (id) do nothing;

insert into public.company_members(company_id, user_id, role) values
  ('f0000000-0000-0000-0000-0000000000c3', 'f0000000-0000-0000-0000-00000000fc01', 'Sales')
on conflict (company_id, user_id) do update set role = excluded.role;

do $$
declare
  col record;
begin
  ---------------------------------------------------- the honest name ----
  -- THE OLD NAME IS GONE, not kept beside the new one. A column still
  -- called contact_email, holding a phone number for half its rows, is the
  -- failure 067 exists to prevent: the next person to read this table — in
  -- a query, a mail merge, or an answer to a customer asking where we
  -- wrote to them — would believe the name.
  if exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='feedback_requests'
       and column_name='contact_email'
  ) then
    raise exception 'contact_email still exists; a WhatsApp number would be filed under an email column';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='feedback_requests'
       and column_name='sent_to'
  ) then
    raise exception 'sent_to was not created';
  end if;

  ------------------------------------------------ channel, and its shape --
  select is_nullable, column_default, data_type into col
    from information_schema.columns
   where table_schema='public' and table_name='feedback_requests'
     and column_name='channel';

  if col is null then
    raise exception 'channel was not added';
  end if;

  -- NOT NULL WITH A DEFAULT, so there is no such thing as a request whose
  -- route is unknown. The ninety-day guard counts rows whatever their
  -- channel, but the screen says which one, and "null" is not an answer it
  -- can print.
  if col.is_nullable <> 'NO' then
    raise exception 'channel is nullable; a request with no route could be recorded';
  end if;

  -- Defaulted to email rather than back-filled: every row written before
  -- this migration went by email, because that was the only way to send
  -- one. A row inserted by older code must land on the truth, not on null.
  if col.column_default is null or col.column_default not like '%email%' then
    raise exception 'channel does not default to email, so pre-067 rows lose their route: %', col.column_default;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────── as a user --
-- The rest runs as a real signed-in member: the constraint and the grants
-- do the judging, rather than the proof asserting what they would say.

do $$
declare n int; blocked boolean;
begin
  set local request.jwt.claim.sub = 'f0000000-0000-0000-0000-00000000fc01';
  set local request.jwt.claim.role = 'authenticated';
  set local role authenticated;

  ------------------------------------------- both routes are recordable --
  insert into public.feedback_requests
    (id, company_id, customer_id, sent_to, channel, sent_by, product, status)
  values
    ('fbch-email', 'f0000000-0000-0000-0000-0000000000c3', 'cust-ch',
     'someone@example.invalid', 'email',
     'f0000000-0000-0000-0000-00000000fc01', 'software licences', 'sent'),
    ('fbch-whatsapp', 'f0000000-0000-0000-0000-0000000000c3', 'cust-ch',
     '+910000000000', 'whatsapp',
     'f0000000-0000-0000-0000-00000000fc01', 'software licences', 'sent');

  select count(*) into n from public.feedback_requests where id like 'fbch-%';
  if n <> 2 then raise exception 'a member could not record both routes (got % rows)', n; end if;

  -------------------------------- AND THE DEFAULT APPLIES TO OLDER CODE --
  -- An insert that names no channel — the shape the browser sent before
  -- this migration — must still land on a real route.
  insert into public.feedback_requests
    (id, company_id, customer_id, sent_to, sent_by, status)
  values
    ('fbch-default', 'f0000000-0000-0000-0000-0000000000c3', 'cust-ch',
     'someone@example.invalid', 'f0000000-0000-0000-0000-00000000fc01', 'sent');

  select count(*) into n from public.feedback_requests
   where id = 'fbch-default' and channel = 'email';
  if n <> 1 then raise exception 'an insert without a channel did not default to email'; end if;

  ------------------------------------- A THIRD VALUE STOPS AT THE DATABASE
  -- A typo, or a channel somebody adds to the UI without adding it here,
  -- must not reach a screen that has no idea how to describe it.
  blocked := false;
  begin
    insert into public.feedback_requests
      (id, company_id, customer_id, sent_to, channel, sent_by, status)
    values
      ('fbch-bogus', 'f0000000-0000-0000-0000-0000000000c3', 'cust-ch',
       'someone@example.invalid', 'sms',
       'f0000000-0000-0000-0000-00000000fc01', 'sent');
  exception when check_violation then blocked := true;
  end;
  if not blocked then
    raise exception 'a channel of "sms" was accepted; the check constraint is not biting';
  end if;

  -- AND THE SAME ON UPDATE, not only on insert. A check that only guarded
  -- the way in would leave the column rewritable to anything afterwards.
  blocked := false;
  begin
    update public.feedback_requests set channel = 'carrier pigeon' where id = 'fbch-email';
  exception when check_violation then blocked := true;
  end;
  if not blocked then
    raise exception 'channel was updated to a value outside the two the application writes';
  end if;

  reset role;
end $$;

do $$
begin
  ------------------------- 066's GRANTS SURVIVED THE NEW COLUMN ----------
  -- `add column` inherits the table's grants, so a column added later is
  -- readable by whoever could read the table. That is the right behaviour
  -- and this is the assertion that it stayed right: the bootstrap's
  -- `alter default privileges ... grant all to anon, authenticated` has
  -- already surprised this table once.
  if has_table_privilege('anon', 'public.feedback_requests', 'select') then
    raise exception 'anon may read feedback_requests after 067';
  end if;
  if has_table_privilege('authenticated', 'public.feedback_requests', 'delete') then
    raise exception 'authenticated may delete feedback_requests after 067';
  end if;
  -- A COLUMN-ONLY GRANT IS INVISIBLE TO THE CHECK ABOVE: given
  -- `grant select (channel) ... to anon`, has_table_privilege answers
  -- false while anon can read the column perfectly well. Measured, not
  -- assumed — so this line guards something the table-level check does
  -- not, and is not a restatement of it.
  if has_column_privilege('anon', 'public.feedback_requests', 'channel', 'select') then
    raise exception 'anon may read the channel column';
  end if;

  /* There is deliberately NO assertion here that `authenticated` may write
     `channel`. It cannot fail: Postgres will not revoke a column privilege
     below a table-level grant (tried — has_column_privilege stays true),
     and revoking the table grant instead makes the insert above fail
     first. An assertion that no mutation can reach proves nothing and
     reads like a guard, which is worse than its absence. The insert of
     both routes, further up, is what actually covers this. */

  raise notice '067 proof passed';
end $$;
