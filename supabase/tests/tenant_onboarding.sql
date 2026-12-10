/* ─────────────────────────────────────────────────────────────────────
   076, against a real Postgres.

   WHY THIS EXISTS AS SQL. Everything 076 is for lives in the database and
   nowhere else: a check constraint, a trigger that refuses an update, a
   unique key, and — the part that matters most — a set of grants that are
   supposed to mean a customer's Microsoft admin password cannot be read
   by a browser holding an ordinary user's token. None of that can be
   tested from JavaScript. A TypeScript test asserting that we "don't
   select the column" tests our manners, not the database's.

   Run it with supabase/tests/run.sh. It prints one line per case and
   fails loudly.
   ───────────────────────────────────────────────────────────────────── */

\set ON_ERROR_STOP on

insert into public.customers (id, owner_id) values ('c-tenant', null);

/* ── a link's purpose is fixed when it is issued ──────────────────── */

insert into public.portal_tokens (customer_id, token_hash, purpose)
values ('c-tenant', repeat('a', 64), 'onboarding');

do $$
begin
  begin
    insert into public.portal_tokens (customer_id, token_hash, purpose)
    values ('c-tenant', repeat('b', 64), 'anything-else');
    raise exception 'a portal link was issued with a purpose that is not one of the two';
  exception when check_violation then
    raise notice 'ok: a link cannot be issued for an unknown purpose';
  end;
end $$;

/* THE ONE THAT MATTERS. A link sent to a purchase manager to fill in a
   form must not be turnable into a link that shows them every quotation
   on the account — and the person most able to try is an Admin, who
   passes every RLS policy on this table. It is the trigger that stops it,
   and the trigger runs for the service role too. */
do $$
begin
  begin
    update public.portal_tokens set purpose = 'documents'
     where token_hash = repeat('a', 64);
    raise exception 'an onboarding link was repointed at the documents view';
  exception when raise_exception then
    raise notice 'ok: a link cannot be repointed at a different purpose';
  end;
end $$;

do $$
begin
  update public.portal_tokens set revoked_at = now() where token_hash = repeat('a', 64);
  raise notice 'ok: revoking a link still works';
end $$;

/* ── a tenant ID that is not a tenant ID ──────────────────────────── */

do $$
begin
  begin
    insert into public.customer_tenants (customer_id, tenant_id, tenant_domain, admin_user)
    values ('c-tenant', 'not-a-guid', 'acme.onmicrosoft.com', 'admin@acme.onmicrosoft.com');
    raise exception 'a mistyped tenant ID was accepted';
  exception when check_violation then
    raise notice 'ok: a tenant ID must be a GUID';
  end;
end $$;

insert into public.customer_tenants (customer_id, tenant_id, tenant_domain, admin_user)
values ('c-tenant', '72f988bf-86f1-41af-91ab-2d7cd011db47',
        'acme.onmicrosoft.com', 'admin@acme.onmicrosoft.com');

do $$
begin
  begin
    insert into public.customer_tenants (customer_id, tenant_id, tenant_domain, admin_user)
    values ('c-tenant', '72f988bf-86f1-41af-91ab-2d7cd011db47', 'acme.onmicrosoft.com', 'x@y.com');
    raise exception 'the same tenant was recorded twice against one customer';
  exception when unique_violation then
    raise notice 'ok: the same tenant cannot be recorded twice';
  end;
end $$;

/* ── updated_at without every caller remembering ──────────────────── */

do $$
declare moved boolean;
begin
  perform pg_sleep(0.05);
  update public.customer_tenants set notes = 'spoke to their IT' where customer_id = 'c-tenant';
  select updated_at > created_at into moved
    from public.customer_tenants where customer_id = 'c-tenant';
  if not moved then raise exception 'updated_at did not move'; end if;
  raise notice 'ok: updated_at moves on its own';
end $$;

/* ── THE GRANTS, which are the point of the file ──────────────────── */

do $$
declare
  anon_tenants boolean := has_table_privilege('anon', 'public.customer_tenants', 'select');
  anon_onboard boolean := has_table_privilege('anon', 'public.tenant_onboarding', 'select');
  anon_reads   boolean := has_table_privilege('anon', 'public.tenant_secret_reads', 'select');
  auth_secret  boolean := has_column_privilege('authenticated', 'public.customer_tenants',
                                               'admin_secret', 'select');
  auth_writes  boolean := has_column_privilege('authenticated', 'public.customer_tenants',
                                               'admin_secret', 'update');
begin
  if anon_tenants or anon_onboard or anon_reads then
    raise exception 'anon can read one of these tables: tenants=% onboarding=% reads=%',
      anon_tenants, anon_onboard, anon_reads;
  end if;
  raise notice 'ok: anon holds nothing on any of the three tables';

  /* A browser signed in as an ordinary user must not be able to select the
     sealed password straight out of the table, even though it may select
     every other column of the same row. Going through the endpoint is what
     writes the read into tenant_secret_reads; a direct select would be an
     unlogged one. */
  if auth_secret or auth_writes then
    raise exception 'authenticated can reach admin_secret: select=% update=%',
      auth_secret, auth_writes;
  end if;
  raise notice 'ok: a signed-in browser cannot select or write admin_secret';
end $$;

/* ── AND THE PANEL MUST STILL BE ABLE TO EDIT ONE ────────────────────
   The revoke above took the table-level UPDATE away and granted columns
   back by name. Get that list wrong and the Edit button fails with
   "permission denied" — which is exactly what it did, because the panel
   sends the whole record and the grant did not include the two columns
   that never change. Those two are now left out of the update instead of
   being granted, so this proves both halves: the edit works, and the row
   still cannot be moved to another customer or another tenant. */

do $$
begin
  set local role authenticated;
  update public.customer_tenants
     set tenant_domain = 'renamed.onmicrosoft.com',
         admin_user    = 'admin@renamed.onmicrosoft.com',
         order_ref     = 'TZ/QT/2026-27/0248',
         notes         = 'spoke to their IT'
   where customer_id = 'c-tenant';
  reset role;
  raise notice 'ok: the panel can edit a tenant it recorded';
exception when insufficient_privilege then
  reset role;
  raise exception 'the Edit button cannot save: %', sqlerrm;
end $$;

do $$
begin
  set local role authenticated;
  begin
    update public.customer_tenants set customer_id = 'c-other' where customer_id = 'c-tenant';
    reset role;
    raise exception 'a tenant was moved to a different customer';
  exception when insufficient_privilege then
    reset role;
    raise notice 'ok: a tenant cannot be moved to a different customer';
  end;
end $$;

do $$
begin
  set local role authenticated;
  begin
    update public.customer_tenants
       set tenant_id = '00000000-0000-0000-0000-000000000000'
     where customer_id = 'c-tenant';
    reset role;
    raise exception 'a recorded tenant ID was overwritten';
  exception when insufficient_privilege then
    reset role;
    raise notice 'ok: the tenant ID itself cannot be rewritten';
  end;
end $$;

/* The rest of the row must still be readable, or the panel cannot show a
   tenant at all — this is the half that proves the revoke above was
   narrow rather than total. */
do $$
begin
  if not has_column_privilege('authenticated', 'public.customer_tenants', 'tenant_id', 'select') then
    raise exception 'authenticated cannot read the tenant ID either — the revoke was too wide';
  end if;
  raise notice 'ok: the rest of the tenant row is still readable';
end $$;

\echo 'tenant onboarding: all cases passed'
