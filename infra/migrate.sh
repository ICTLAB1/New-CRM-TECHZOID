#!/usr/bin/env bash
#
# Apply every database change in supabase/NNN_*.sql that the Azure database
# has not had yet, in order, each exactly once.
#
# The ledger is public.schema_migrations. The first time it is created it is
# seeded with everything up to BASELINE, which was applied by hand during the
# move to Azure. Everything after that is applied here, from the deploy
# workflow, so the database can never fall behind the code again.
#
# Every file from 043 on is idempotent ("if not exists", "create or replace",
# revoke/grant), so a file that was in fact already applied by hand is
# harmless to run once more.
#
# Usage:  DB="postgresql://…" bash infra/migrate.sh
set -euo pipefail

BASELINE=42
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${DB:?DB connection string required}"

# ── reaching the database ────────────────────────────────────────────────
#
# THREE DEPLOYS IN A ROW DIED HERE, on runs 151, 159 and 161, every one of
# them with the same message and none of them with a fault in the SQL:
#
#   psql: error: connection to server at "techzoid-pg-….postgres.database
#   .azure.com" (4.213.127.116), port 5432 failed: Connection timed out
#
# About one deploy in four. A migration that was ready to apply did not,
# the API deploy after it was skipped, and the change sat unreleased until
# somebody noticed — once it went a whole run unnoticed, which is the real
# cost: the deploy is red for a reason that has nothing to do with the
# commit, so a red deploy stops meaning anything.
#
# ONLY A CONNECTION FAILURE IS RETRIED. psql exits 2 when "connection to
# the server went bad", 3 when a statement failed under ON_ERROR_STOP, and
# 1 on a fault of its own such as a missing file. Retrying 3 would run a
# broken migration again and again and report the same error more slowly;
# retrying 1 would do it with no connection at all. So 2, and nothing else.
#
# EXIT 2 ALSO COVERS BEING REFUSED AT THE DOOR, which is worth knowing
# before someone reads the line above and expects a wrong password to fail
# fast. It does not: psql reports FATAL: role "x" does not exist as exit 2
# like any other connection failure, and I watched that retry all four
# times before giving up — about 95 seconds to tell you a credential is
# wrong. psql's exit code cannot tell the two apart, so the choice is that
# or no retry at all, and the timeouts are the failure we actually have.
#
# RETRYING THE APPLY IS SAFE because -1 wraps each file in one transaction:
# a connection that dies mid-file takes the whole file's work with it, so
# the next attempt starts from the same place the first did.
#
# PGCONNECT_TIMEOUT bounds each attempt. Without it libpq waited about 145
# seconds before giving up, so even one retry would have doubled the time
# a genuinely unreachable database takes to be reported. Four attempts at
# 15 seconds, with 5s/10s/20s between them, is about 95 seconds in total —
# still less than the single attempt this replaces.
PSQL_TRIES="${PSQL_TRIES:-4}"
PSQL_BACKOFF="${PSQL_BACKOFF:-5}"
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-15}"

# SQL GOES IN WITH -c OR -f, NEVER ON STDIN. A heredoc is a single file
# offset shared by every attempt: whichever attempt reads it leaves the
# next one at EOF, and psql given an empty script exits 0 having done
# nothing — a retry that "succeeds" without running anything.
#
# Whether that can actually bite depends on how the connection fails, and
# the one we have been seeing cannot: a connect timeout gives up before
# psql reads a byte of stdin, which I checked, and the heredoc survived.
# A connection lost AFTER the script was read is the case that would, and
# I could not reproduce it here to say so from evidence rather than from
# reading the manual. -c and -f are re-read in full by every attempt, so
# the question does not arise — which is the reason to use them.
run_psql() {
  local attempt=1 delay="$PSQL_BACKOFF" rc=0
  while :; do
    set +e
    psql "$@"
    rc=$?
    set -e
    [ "$rc" -ne 2 ] && return "$rc"
    [ "$attempt" -ge "$PSQL_TRIES" ] && {
      echo "could not reach the database after $PSQL_TRIES attempts" >&2
      return "$rc"
    }
    # To stderr: these calls are read through $( ) and their stdout is data.
    echo "could not reach the database (attempt $attempt of $PSQL_TRIES); retrying in ${delay}s" >&2
    sleep "$delay"
    attempt=$((attempt + 1))
    delay=$((delay * 2))
  done
}

# ── reaching the database (2): THE FIREWALL ──────────────────────────────
#
# WHAT THE RETRY ABOVE COULD NOT FIX. Run 162 spent all four attempts on
# the same message:
#
#   psql: error: connection to server at "techzoid-pg-….postgres.database
#   .azure.com" (4.213.127.116), port 5432 failed: timeout expired
#
# A TIMEOUT, not "connection refused" and not an authentication error.
# Packets dropped in silence is what an Azure Postgres server does to an
# address its firewall does not list, and the server itself was up — three
# runs in four connect. GitHub's hosted runners come from a changing pool
# of public addresses, so a run lands on one the allow list does not cover
# about a quarter of the time, which is the rate we have been seeing.
#
# So the runner puts itself on the list, migrates, and takes itself off
# again. The rule is ONE ADDRESS WIDE and lives just under three minutes —
# measured on run 165, opened 20:09:28 and closed 20:12:23, most of it the
# two ARM calls rather than the migration. An earlier draft of this comment
# guessed "about a minute"; it is written down now because a number nobody
# has measured is the kind that quietly becomes wrong. It is still the
# narrowest hole that lets this work: the alternative, "allow public access
# from any Azure service", is one checkbox and a far wider door on a
# database holding customer and pricing data.
#
# infra/apply-all.sh has opened the firewall this way since the move to
# Azure. This is the same two az commands, the same one-address rule and
# the same exit trap, moved to the one place the DEPLOY reaches the
# database from — apply-all.sh is run by hand, and never runs here.
#
# BEST EFFORT, NEVER FATAL. No az CLI, not signed in, or a deploy identity
# that may not write firewall rules: it says so and carries on to try the
# connection anyway, which is exactly what happens today. This can turn a
# deploy that would have failed into one that succeeds; it cannot turn a
# deploy that would have succeeded into one that fails. A database that is
# not an Azure flexible server — localhost, a test cluster — is skipped by
# the host check, so running this script locally is unchanged.
FIREWALL_RULE="${FIREWALL_RULE:-migrate-$(date -u +%Y%m%d%H%M%S)-$$}"
RULE_ADDED=0
PG_SERVER=""

# The host out of the connection string, rather than a second place to
# state it that could disagree with the first. Handles the forms that reach
# us: with and without userinfo, with and without a port, and with query
# parameters after the database name.
DB_HOST="$(printf %s "$DB" | sed -E 's#^[a-zA-Z+]+://##; s#^[^@/]*@##; s#[:/?].*$##')"

# WHICH FLAG NAMES THE SERVER, AND WHICH NAMES THE RULE. Run 164 was
# refused before it reached Azure at all:
#
#   ERROR: the following arguments are required: --server-name/-s
#   Examples … --server-name testserver --name allowiprange …
#
# So on the CLI the runner has, --server-name is the server and --name is
# the RULE. The form written first — -n for the server, -r for the rule —
# is what infra/apply-all.sh has always used, and was right for the CLI of
# its day; it is not right for this one. Both are tried, newest first,
# because this script runs on whatever az a runner or a laptop happens to
# have and a flag rename is not worth a broken deploy either way.
#
# NOTE, UNFIXED: infra/apply-all.sh still carries the old form in its own
# open_firewall, so provisioning will hit this same wall on a current CLI.
# Left alone deliberately — that script creates and deletes real
# infrastructure and there is no way to exercise it from here.
FW_ERR=""
fw_rule() {
  local action="$1"; shift
  local e1
  if e1="$(az postgres flexible-server firewall-rule "$action" \
             --resource-group "$RG" --server-name "$PG_SERVER" --name "$FIREWALL_RULE" \
             "$@" -o none 2>&1)"; then return 0; fi
  if az postgres flexible-server firewall-rule "$action" \
       -g "$RG" -n "$PG_SERVER" -r "$FIREWALL_RULE" "$@" -o none >/dev/null 2>&1; then return 0; fi
  FW_ERR="$e1"
  return 1
}

close_firewall() {
  [ "$RULE_ADDED" = 1 ] || return 0
  RULE_ADDED=0
  if fw_rule delete --yes; then
    echo "firewall: closed $FIREWALL_RULE again" >&2
  else
    # Worth shouting about: a rule left behind is a hole left open.
    echo "::warning::firewall rule $FIREWALL_RULE on $PG_SERVER in $RG could not be removed — delete it by hand. az said: $(printf %s "$FW_ERR" | tr '\n' ' ' | cut -c1-300)" >&2
  fi
}
# ONE TRAP, installed before the rule exists, so it runs however the script
# ends: the last line, a failed command under set -e, or a cancelled job.
# Closing next to the thing that opened it does not survive set -e — the
# line after the failing command is the line that does not run.
trap close_firewall EXIT INT TERM

open_firewall() {
  case "$DB_HOST" in
    *.postgres.database.azure.com) ;;
    *) return 0 ;;
  esac
  command -v az >/dev/null 2>&1 || { echo "firewall: no az CLI here; trying the connection as it is" >&2; return 0; }
  PG_SERVER="${DB_HOST%%.*}"

  # THE SERVER'S OWN RESOURCE GROUP, LOOKED UP, NOT ASSUMED. The first cut
  # of this preferred $RG from the deploy workflow and only looked up when
  # it was unset — and $RG there names the group the FUNCTION APP is in,
  # which is not necessarily where the database lives. Run 163 reported
  # "could not add a rule (permission, or no such server)" from an identity
  # that holds Contributor on that group and had just written Function App
  # settings with it, so permission was not the likely half.
  #
  # Matching on the full hostname also settles what kind of server it is:
  # if it is not a flexible server, nothing comes back and we leave it
  # alone rather than issuing commands to the wrong API. $RG stays as the
  # fallback for an identity that may write but not list.
  local rg_found
  rg_found="$(az postgres flexible-server list \
                --query "[?fullyQualifiedDomainName=='$DB_HOST'].resourceGroup | [0]" -o tsv 2>/dev/null || true)"
  rg_found="$(printf %s "$rg_found" | tr -d '[:space:]')"
  if [ -n "$rg_found" ] && [ "$rg_found" != "None" ]; then
    [ -n "${RG:-}" ] && [ "$rg_found" != "$RG" ] && \
      echo "firewall: the database is in $rg_found, not $RG" >&2
    RG="$rg_found"
  else
    echo "firewall: could not find $DB_HOST among this subscription's flexible servers; falling back to RG=${RG:-unset}" >&2
  fi
  [ -n "${RG:-}" ] || { echo "firewall: could not work out the resource group; trying the connection as it is" >&2; return 0; }

  local ip="${RUNNER_IP:-}"
  for url in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    [ -n "$ip" ] && break
    ip="$(curl -fsS --max-time 10 "$url" 2>/dev/null | tr -d '[:space:]' || true)"
  done
  case "$ip" in
    *[!0-9.]*|"") echo "firewall: could not work out this runner's public address; trying the connection as it is" >&2; return 0 ;;
  esac

  # SAY WHAT AZ SAID. The first cut sent this to /dev/null and guessed in
  # the message — "(permission, or no such server)" — which is precisely
  # the thing a reader needs told, not guessed at. Both halves of that
  # guess were wrong: az was rejecting the command's own flags and never
  # reached Azure. Nothing secret goes to az here; the connection string is
  # never passed to it, so its message is safe to print.
  if fw_rule create --start-ip-address "$ip" --end-ip-address "$ip"; then
    RULE_ADDED=1
    echo "firewall: opened $FIREWALL_RULE on $PG_SERVER for this runner only" >&2
  else
    echo "firewall: could not add a rule on $PG_SERVER in $RG; trying the connection as it is" >&2
    echo "firewall: az said: $(printf %s "$FW_ERR" | tr '\n' ' ' | cut -c1-400)" >&2
  fi
}

open_firewall

run_psql "$DB" -v ON_ERROR_STOP=1 -q -c "
create table if not exists public.schema_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);
revoke all on public.schema_migrations from public;
"

if [ "$(run_psql "$DB" -tAc "select count(*) from public.schema_migrations")" = "0" ]; then
  for f in "$ROOT"/supabase/[0-9][0-9][0-9]_*.sql; do
    n=$((10#$(basename "$f" | cut -c1-3)))
    [ "$n" -le "$BASELINE" ] && run_psql "$DB" -qc "insert into public.schema_migrations(name) values ('$(basename "$f")') on conflict do nothing"
  done
  echo "ledger created; baseline up to $(printf %03d $BASELINE)"
fi

applied=0
for f in "$ROOT"/supabase/[0-9][0-9][0-9]_*.sql; do
  name="$(basename "$f")"
  done_already="$(run_psql "$DB" -tAc "select 1 from public.schema_migrations where name = '$name'")"
  [ "$done_already" = "1" ] && continue
  echo "applying $name"
  run_psql "$DB" -v ON_ERROR_STOP=1 -q -1 -f "$f"
  run_psql "$DB" -qc "insert into public.schema_migrations(name) values ('$name')"
  applied=$((applied + 1))
done
echo "database up to date ($applied applied this run)"
