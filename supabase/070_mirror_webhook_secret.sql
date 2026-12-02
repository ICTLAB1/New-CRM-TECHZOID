/*
 * One signing secret for both directions of the website link.
 *
 * WHAT THE TWO ROWS ARE. `main` is what this CRM signs with when it SENDS to
 * the website; `inbound` is what it verifies with when the website sends
 * here. They are separate rows because they are separate keys, and the
 * Settings screen says so in as many words: rotating one is not meant to
 * break the other direction.
 *
 * WHY THEY ARE BEING MADE EQUAL ANYWAY. The website admin has one box per
 * direction and the business wants one value to paste into both, so the two
 * rows have to agree. That is a deliberate trade and it costs something
 * real: one leak compromises both directions, and one rotation breaks both
 * at once. It is recorded here rather than left as a surprise for whoever
 * next reads the two rows and finds them identical.
 *
 * TO GO BACK TO TWO KEYS, delete this file and press "Generate receiving
 * secret" in Settings. Nothing else depends on them matching.
 *
 * ── WHY IT IS SHAPED THIS WAY ────────────────────────────────────────
 *
 * NO-OP WHEN THERE IS NOTHING TO COPY. `select ... where id = 'main'`
 * returns no rows before anybody has pressed Generate, and an insert of no
 * rows changes nothing. The migration runs on every deploy from the first
 * one, long before the link is configured.
 *
 * AND NO-OP WHEN `main` IS EMPTY, which is the case worth spelling out:
 * `secret` is `not null default ''`, so a row can exist and hold nothing at
 * all. Without `secret <> ''` a deploy would copy that emptiness over a
 * working `inbound` key and silently stop the website being able to talk to
 * this CRM — verifySignature reads an empty secret as "unconfigured" and
 * answers 500. The guard is the whole reason the real column definition was
 * checked rather than assumed.
 *
 * IT RUNS EVERY DEPLOY, by design, and that is the one thing to know before
 * changing `inbound` by hand: the next deploy will put it back. The
 * invariant this file states is "both rows hold the `main` value", and a
 * migration that only acted once would let that quietly stop being true.
 *
 * ALREADY APPLIED ON PRODUCTION, under this filename, by run 180 —
 * infra/migrate.sh records each file in public.schema_migrations and skips
 * anything already there, so neither this version nor the one it replaced
 * will run again on that database. What is below therefore matters for a
 * database built from scratch, and the `secret <> ''` guard is kept for
 * exactly that case.
 *
 * NOTHING HERE READS THE SECRET OUT. The value moves from row to row inside
 * the database and is never selected into a result, a notice or a log.
 */

insert into public.webhook_secrets (id, secret, rotated_at)
select 'inbound', secret, now()
  from public.webhook_secrets
 where id = 'main'
   and secret <> ''
on conflict (id) do update
   set secret = excluded.secret,
       rotated_at = excluded.rotated_at;
