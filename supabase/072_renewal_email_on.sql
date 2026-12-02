/*
 * Turn renewal reminder EMAIL on, at the business's instruction.
 *
 * ── WHY A MIGRATION IS TURNING ON A SETTING ──────────────────────────
 *
 * This is a business switch, not a schema change, and it does not belong
 * here on principle: the switch exists precisely so that a person decides,
 * in Settings → Renewal reminders. It is here because the migration runner
 * is the only part of this system that holds the database credentials —
 * everything else reaches the database as a signed-in user — and the
 * instruction was given with no browser to hand.
 *
 * The honest consequence: this file is now the written record that renewal
 * emails to customers were switched on deliberately, on 2 December 2026, and
 * by whose instruction. That is not a bad place for it to be recorded.
 *
 * ── WHAT IT WILL NOT DO ──────────────────────────────────────────────
 *
 * IT IS AN UPDATE, NEVER AN INSERT. A database built from scratch — a
 * staging copy, a restore, a new tenant — has no companies and no settings
 * rows, so this matches nothing and changes nothing. A fresh environment
 * still arrives with every customer-facing switch OFF, which is the whole
 * premise of those switches and must not be quietly undone by a file that
 * runs on every new database.
 *
 * IT TOUCHES ONE KEY. `renewals.emailOn` only. WhatsApp stays off — its
 * approved wording has not been checked at Meta yet — and the account
 * owner's digest keeps its own default. Everything else in the settings
 * blob is preserved exactly, which is why this reads the existing
 * `renewals` object and merges into it rather than replacing it: writing
 * `'{"emailOn":true}'` over the key would silently discard a
 * `whatsappOn` or `ownerDigestOn` somebody had already set.
 *
 * IT RUNS ONCE. infra/migrate.sh records each file in
 * public.schema_migrations and skips anything already there, so switching
 * email back off in Settings afterwards STAYS off — the next deploy will
 * not quietly turn it on again.
 *
 * IT SENDS NOTHING BY ITSELF. renewal-reminders-run.mjs next runs at 04:40
 * UTC (10:10 in India) and sends only to subscriptions exactly 60, 30 or 7
 * days from expiry. On most mornings that is nobody.
 *
 * ── WHAT TO EXPECT IN THE DEPLOY LOG ─────────────────────────────────
 *
 * The notice below says how many companies were switched on. On this
 * installation that should be 1. More than that means this workspace holds
 * several companies and every one of them now emails its customers about
 * renewals, which is worth knowing at the moment it happens rather than
 * from a customer.
 */

do $$
declare
  touched integer;
begin
  update public.settings
     set data = jsonb_set(
           coalesce(data, '{}'::jsonb),
           '{renewals}',
           coalesce(data -> 'renewals', '{}'::jsonb) || '{"emailOn": true}'::jsonb,
           true
         ),
         updated_at = now()
   where company_id is not null;

  get diagnostics touched = row_count;
  raise notice 'renewal reminder email switched ON for % company row(s)', touched;

  if touched = 0 then
    /* Not an error: a database with no companies is a fresh one, and this
       file is meant to do nothing there. Said out loud so that a deploy
       against the LIVE database which touches nothing is not mistaken for
       success. */
    raise notice 'no company settings rows found — nothing was changed (expected on a fresh database)';
  end if;
end $$;
