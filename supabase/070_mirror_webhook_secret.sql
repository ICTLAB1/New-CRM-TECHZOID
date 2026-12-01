/*
 * One webhook secret for both directions.
 *
 * The website link uses two rows of public.webhook_secrets: 'main' signs what
 * this CRM sends to the website, and 'inbound' verifies what the website sends
 * here. Both are meant to hold the same value, so the website needs only one
 * secret pasted into both of its fields.
 *
 * Copies 'main' into 'inbound'. Idempotent, and a no-op when there is no 'main'
 * row (nothing to copy). Never selects or prints the value.
 */
insert into public.webhook_secrets (id, secret, rotated_at)
select 'inbound', secret, now()
  from public.webhook_secrets where id = 'main'
on conflict (id) do update
  set secret = excluded.secret, rotated_at = now();
