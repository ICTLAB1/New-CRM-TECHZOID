# Proofs

These are not unit tests. They start a real PostgreSQL, apply a migration to a
fixture built to match production's shape, and then ask the database questions
*as each kind of user* — through row-level security, the way a request arrives.

They are run by hand. CI does not run them, because CI has no database.

## Running them

    service postgresql start
    su postgres -c "createdb -T template0 proof"
    su postgres -c "psql -q -d proof -v ON_ERROR_STOP=1 \
      -f supabase/proofs/086_line_costs_fixture.sql \
      -f supabase/086_line_costs.sql \
      -f supabase/087_carry_line_costs.sql"
    su postgres -c "psql -q -t -A -d proof -v ON_ERROR_STOP=1 \
      -f supabase/proofs/086_line_costs_proof.sql"

Give each proof a database of its own: 086's proof deletes rows as part of
what it checks, so a later proof sharing the database starts from a world
that proof has already dismantled.

## Two rules, learned the hard way

**A proof asserts; it does not print.** The first version of 086's printed
`(want 0)` beside a 3 and exited 0. Use `pg_temp.want(label, got, expected)`,
which raises.

**Switch roles inside an explicit transaction.** `set local role` lasts only
for the surrounding transaction, and psql wraps each statement in its own. A
check written without `begin; … commit;` runs as the superuser, which bypasses
row-level security entirely — so it passes whatever the policy says, and
proves nothing. Both mistakes have happened here.

**The fixture must match production's shape.** 086's fixture gave the document
tables a `company_id` column that production does not have, so the proof
exercised a lookup the live migration never performs — and the real one would
have failed the deploy.
