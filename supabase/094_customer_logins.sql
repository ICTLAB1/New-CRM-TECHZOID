/* ═══════════════════════════════════════════════════════════════════════
   A CUSTOMER CAN SIGN IN WITH A USER ID AND A PASSWORD
   ═══════════════════════════════════════════════════════════════════════

   Asked for: "make a webpage to login for customer with user id and
   password instead of link and as a admin we can reset the password and
   user id".

   ── ONE LOGIN PER COMPANY, NOT PER PERSON ────────────────────────────

   Chosen deliberately. It means the portal cannot say WHO raised a
   ticket, only which company did, and that a departing employee keeps
   working credentials until somebody changes them. Both are accepted:
   the customers here are small teams who already share a mailbox, and a
   per-person directory is a thing to administer that nobody asked for.

   The table is keyed on customer_id with a unique constraint, so "one
   per company" is enforced by the database rather than by whoever
   writes the next insert.

   ── THE LINKS KEEP WORKING ───────────────────────────────────────────

   portal_tokens is untouched. A link in a quotation still opens the
   portal exactly as it did, and the secure link on the quotation email
   still does its deliverability job. A login is the richer way in, not
   a replacement, and nothing already in a customer's inbox breaks.

   ── WHAT IS STORED IS NOT THE PASSWORD ───────────────────────────────

   password_hash holds a scrypt digest with its own random salt and its
   parameters written into the string. It is NOT reversible and nothing
   in this system can tell an admin what a customer's password is — only
   set a new one. That is the difference between this and the tenant
   passwords in 063, which are ENCRYPTED because a technician has to
   read them back to log into a Microsoft tenant. A password somebody
   chose and types is hashed. There is no key that unlocks these.

   ── WHY A SEPARATE SESSION TABLE ─────────────────────────────────────

   A signed-in browser holds a session token, not the password. Sessions
   expire on their own, can be revoked one at a time when a shared
   password leaks, and are stored as hashes for the same reason portal
   tokens are: a copy of this database is not a set of live sessions.

   Re-runnable: create if not exists throughout, no data touched.
   ═══════════════════════════════════════════════════════════════════ */

create table if not exists public.customer_logins (
  id            uuid primary key default gen_random_uuid(),

  /* ONE ROW PER CUSTOMER. The unique constraint is the "one shared
     login per company" decision, written where it cannot be bypassed. */
  customer_id   text not null unique
                  references public.customers (id) on delete cascade,

  /* What they type. Case-insensitive in practice: the server lowercases
     before storing and before looking up, so "Meridian" and "meridian"
     are the same account and cannot both be created. Unique across
     every company — two customers cannot claim the same name. */
  user_id       text not null unique
                  check (user_id = lower(btrim(user_id)) and length(user_id) between 3 and 64),

  /* scrypt, as "scrypt$N$r$p$<salt base64>$<key base64>". The
     parameters travel WITH the hash so they can be raised later without
     invalidating every existing password: a login that verifies against
     an older cost silently rehashes at the new one. */
  password_hash text not null,

  /* Set when an admin turns the login off without deleting it, so the
     history of who signed in is kept. A disabled login refuses every
     password, including the right one. */
  disabled_at   timestamptz,

  /* Brute force, counted on the server. Cleared on any success. */
  failed_count  int not null default 0,
  locked_until  timestamptz,

  last_login_at timestamptz,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists customer_logins_user_idx
  on public.customer_logins (user_id);

/* ── sessions ───────────────────────────────────────────────────────── */

create table if not exists public.customer_sessions (
  id            uuid primary key default gen_random_uuid(),

  login_id      uuid not null
                  references public.customer_logins (id) on delete cascade,

  /* SHA-256 of the session secret, never the secret. Same reasoning as
     portal_tokens: what is stored cannot be used to sign in. */
  token_hash    text not null unique,

  expires_at    timestamptz not null,
  revoked_at    timestamptz,

  /* For the customer's own "you are signed in on these devices" line and
     for an admin looking at a suspicious session. Truncated by the
     server to a coarse description — never a full user agent string,
     which is a fingerprint. */
  user_agent    text not null default '',

  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz
);

create index if not exists customer_sessions_login_idx
  on public.customer_sessions (login_id);

/* Expired and revoked sessions are swept rather than left to grow. */
create index if not exists customer_sessions_expiry_idx
  on public.customer_sessions (expires_at);

/* ── nobody reaches these from a browser ────────────────────────────── */

/* THE WHOLE POINT. These tables are read and written ONLY by the
   service-role functions that check a password. A browser that could
   select from customer_logins could read every hash in the company and
   attack them offline at its leisure; one that could select from
   customer_sessions could read a live session's hash. There is no
   policy that makes either safe, so there are no policies and RLS is on
   — which denies everything that is not the service role. */
alter table public.customer_logins   enable row level security;
alter table public.customer_sessions enable row level security;

revoke all on public.customer_logins   from anon, authenticated;
revoke all on public.customer_sessions from anon, authenticated;

/* ── keeping updated_at honest ──────────────────────────────────────── */

create or replace function public.touch_customer_login()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists customer_logins_touch on public.customer_logins;
create trigger customer_logins_touch
  before update on public.customer_logins
  for each row execute function public.touch_customer_login();
