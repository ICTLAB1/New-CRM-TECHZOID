-- Subscription edition: applied to every customer's database AFTER
-- supabase/*.sql.
--
-- Customers sign in with email + password (043_local_auth.sql), not
-- Microsoft. Checking a password and issuing a session runs as the API's
-- service role, which 043 never granted on its token tables — TechZoid's
-- own CRM signs in through Entra ID, so that path never ran there. Found by
-- the end-to-end test (api/lib/saas/endToEnd.test.mjs).
--
-- service_role only. `anon` and `authenticated` stay with no grant at all.

grant usage on schema auth to service_role;
grant select, insert, update on auth.refresh_tokens to service_role;
grant select, insert, update on auth.recovery_tokens to service_role;
grant select, update on auth.users to service_role;
grant usage, select on all sequences in schema auth to service_role;
