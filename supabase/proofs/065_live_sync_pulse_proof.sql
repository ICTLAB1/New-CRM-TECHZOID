-- Proof for 065_live_sync_pulse.sql. Raises on anything untrue.
--
-- The point of the pulse is that it MOVES when the workspace moves. A
-- function that compiles and returns a constant would pass a test that only
-- called it, and would leave every phone showing yesterday's pipeline while
-- looking perfectly healthy. So each case below changes the data and insists
-- the pair changed with it.

\set ON_ERROR_STOP on

-- Run on a throwaway copy of the schema, never on the live database: it
-- writes a fixture. An owner has to exist because customers.owner_id is a
-- foreign key to profiles, which is itself one to auth.users.
set request.jwt.claim.role = 'service_role';

insert into auth.users(id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000aa', 'pulse@t', '{"name":"Pulse Owner"}'::jsonb)
on conflict (id) do nothing;

insert into public.profiles(id, name, email, role) values
  ('00000000-0000-0000-0000-0000000000aa', 'Pulse Owner', 'pulse@t', 'Admin')
on conflict (id) do update set role = excluded.role;

do $$
declare
  kind "char";
  cols text[];
  before_latest timestamptz;
  before_rows bigint;
  after_latest timestamptz;
  after_rows bigint;
  owner uuid := '00000000-0000-0000-0000-0000000000aa';
  victim text;   -- customers.id is text, not uuid
begin
  ---------------------------------------------------------------- shape --
  select p.prokind, array_agg(u.name order by u.i)
    into kind, cols
    from pg_proc p,
         unnest(p.proallargtypes, p.proargmodes, p.proargnames)
           with ordinality as u(typ, mode, name, i)
   where p.proname = 'workspace_pulse'
     and p.pronamespace = 'public'::regnamespace
     and u.mode = 't'
   group by p.prokind;

  if cols is null then
    raise exception 'workspace_pulse was not found to inspect';
  end if;
  if cols <> array['latest', 'rows'] then
    raise exception 'workspace_pulse returns %, expected {latest,rows}', cols;
  end if;

  -- SECURITY INVOKER IS THE WHOLE SECURITY MODEL HERE. As definer it would
  -- run as its owner and report the pulse of the entire company to every
  -- caller, including rows row-level security exists to keep from them.
  -- That is a quiet leak: nobody sees a row, but everybody learns how many
  -- there are and when they last changed.
  if exists (
    select 1 from pg_proc
     where proname = 'workspace_pulse'
       and pronamespace = 'public'::regnamespace
       and prosecdef
  ) then
    raise exception 'workspace_pulse is SECURITY DEFINER; it must run as the caller';
  end if;

  ------------------------------------------------------------- grants ----
  if has_function_privilege('anon', 'public.workspace_pulse()', 'execute') then
    raise exception 'anon can execute workspace_pulse';
  end if;
  if not has_function_privilege('authenticated', 'public.workspace_pulse()', 'execute') then
    raise exception 'authenticated cannot execute workspace_pulse';
  end if;

  ------------------------------------------------- it moves on an insert --
  select latest, rows into before_latest, before_rows from public.workspace_pulse();

  insert into public.customers (id, owner_id, data)
  values (gen_random_uuid()::text, owner, '{"company":"Pulse Test"}'::jsonb);

  select latest, rows into after_latest, after_rows from public.workspace_pulse();
  if after_rows <> before_rows + 1 then
    raise exception 'inserting a customer did not move the row count (% -> %)', before_rows, after_rows;
  end if;

  ------------------------------------------------- it moves on an update --
  before_latest := after_latest;
  before_rows := after_rows;
  -- updated_at has a default of now() but is not touched by a bare update,
  -- so set it as the application does when it writes a record.
  update public.customers
     set data = data || '{"company":"Pulse Test 2"}'::jsonb,
         updated_at = now() + interval '1 second'
   where data->>'company' = 'Pulse Test';

  select latest, rows into after_latest, after_rows from public.workspace_pulse();
  if after_latest <= before_latest then
    raise exception 'updating a customer did not move the timestamp (% -> %)', before_latest, after_latest;
  end if;
  if after_rows <> before_rows then
    raise exception 'updating a customer changed the row count, which it must not';
  end if;

  ------------------------------------------------- it moves on a DELETE --
  -- THE CASE THE TIMESTAMP ALONE CANNOT SEE, and the reason the count is
  -- carried at all. Deleting a row that is NOT the most recently touched
  -- one leaves max(updated_at) exactly where it was, so without the count
  -- a quotation deleted on the desktop would stay on the phone until
  -- something unrelated happened to move the clock.
  insert into public.customers (id, owner_id, data, updated_at)
  values (gen_random_uuid()::text, owner, '{"company":"Pulse Old"}'::jsonb, now() - interval '1 hour');

  select latest, rows into before_latest, before_rows from public.workspace_pulse();

  select id into victim from public.customers where data->>'company' = 'Pulse Old';
  delete from public.customers where id = victim;

  select latest, rows into after_latest, after_rows from public.workspace_pulse();
  if after_rows <> before_rows - 1 then
    raise exception 'deleting a customer did not move the row count (% -> %)', before_rows, after_rows;
  end if;
  if after_latest is distinct from before_latest then
    raise exception 'deleting an OLD row moved the timestamp; this case no longer proves the count is needed';
  end if;

  --------------------------------------- and the trap that found itself --
  -- DELETING THE NEWEST ROW MOVES THE TIMESTAMP BACKWARDS. An earlier
  -- version of this proof asserted the timestamp simply would not move on
  -- a delete, and it failed — because the row being deleted was the one
  -- holding the maximum, so max(updated_at) fell back to an earlier value.
  --
  -- That is not a fault in the pulse; it is a fact about it, and it
  -- decides how the client must read it. A client asking "is the latest
  -- GREATER than the one I hold?" would see the number go down and
  -- conclude nothing had happened, missing the deletion entirely. The
  -- comparison has to be inequality, which is what src/data/livePulse.ts
  -- does and what its own tests pin.
  before_latest := after_latest;
  before_rows := after_rows;

  select id into victim from public.customers
   where updated_at = (select max(updated_at) from public.customers) limit 1;
  delete from public.customers where id = victim;

  select latest, rows into after_latest, after_rows from public.workspace_pulse();
  if after_rows <> before_rows - 1 then
    raise exception 'deleting the newest customer did not move the row count';
  end if;
  if after_latest is not null and before_latest is not null and after_latest >= before_latest then
    raise exception 'deleting the newest row did not move the timestamp backwards (% -> %); the inequality comparison in the client may no longer be required', before_latest, after_latest;
  end if;

  ----------------------------------------------- settings count as well --
  before_rows := after_rows;
  before_latest := after_latest;
  insert into public.settings (id, data, updated_at)
  values ('pulse-proof', '{}'::jsonb, now() + interval '2 seconds')
  on conflict (id) do update set updated_at = excluded.updated_at;

  select latest, rows into after_latest, after_rows from public.workspace_pulse();
  if after_latest <= before_latest then
    raise exception 'a settings change did not move the pulse';
  end if;
  delete from public.settings where id = 'pulse-proof';

  raise notice '065 proof passed';
end $$;
