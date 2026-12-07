#!/usr/bin/env bash
#
# Let the browser talk to Blob Storage, so attachments work.
#
# ── WHAT THIS FIXES ───────────────────────────────────────────────────
#
# Attaching or opening a file fails with "TypeError: Failed to fetch", and
# NOTHING APPEARS IN ANY SERVER LOG — because no request ever reached a
# server. The API is healthy, the signed URL is issued, the permissions are
# right. Every single thing a person would think to check looks fine.
#
# The cause: attachment bytes do not go through /api. src/data/blobStore.ts
# asks the API for a short-lived signed URL and then has the BROWSER talk to
# <account>.blob.core.windows.net directly, to keep a 20MB upload out of a
# function billed by the second. That second request is cross-origin, and a
# storage account with no CORS rule makes the browser refuse to send it.
#
# The CRM's own docs say "same origin, so no CORS to configure" — true of
# the SPA and /api, which share an origin. The blob account does not, and
# that conclusion quietly carried over to a place it never applied.
#
# ── WHY THIS SCRIPT EXISTS AS WELL AS THE BICEP ──────────────────────
#
# infra/main.bicep now declares these rules, so a full `apply-all.sh` run
# sets them and they cannot drift. This script is for an account that is
# ALREADY running and needs the fix now, without a full infrastructure
# deployment.
#
# Running it twice is harmless: the rule set is replaced, not appended.
#
# ── USAGE ─────────────────────────────────────────────────────────────
#
#   az login
#   SITE_ORIGIN="https://crm.example.com https://example.azurestaticapps.net" \
#   AZURE_STORAGE_ACCOUNT=<account> \
#     infra/fix-blob-cors.sh
#
# MORE THAN ONE ORIGIN, SPACE-SEPARATED, because a CRM reached on both a
# custom domain and its *.azurestaticapps.net address is two origins to the
# browser. Setting only one leaves attachments broken on the other, in the
# same invisible way as setting none — and which one a person is on depends
# on the link they followed.
#
# Find the account name with:
#   az storage account list -g <resource-group> --query "[].name" -o tsv

set -euo pipefail

: "${AZURE_STORAGE_ACCOUNT:?export AZURE_STORAGE_ACCOUNT=<storage account name>}"
: "${SITE_ORIGIN:?export SITE_ORIGIN=https://crm.example.com — every address the CRM is served on, space-separated}"

# A SCHEME IS NOT OPTIONAL, on any of them. Azure matches the Origin header
# exactly, and the browser always sends a scheme — so "crm.example.com"
# without one matches nothing and fails in the same invisible way as no
# rule at all. Checked per origin, because one bad entry in a list would
# otherwise be the one nobody notices.
read -r -a ORIGINS <<< "$SITE_ORIGIN"
for o in "${ORIGINS[@]}"; do
  case "$o" in
    https://*) ;;
    *) echo "every SITE_ORIGIN must start with https:// — got '$o'" >&2; exit 2 ;;
  esac
done

echo "Setting blob CORS on ${AZURE_STORAGE_ACCOUNT} for ${#ORIGINS[@]} origin(s): ${SITE_ORIGIN}"

# GET and HEAD to open an attachment, PUT to upload one, OPTIONS for the
# preflight itself. No DELETE: removals go through /api/blob, which is where
# the permission decision belongs.
#
# x-ms-blob-type IS REQUIRED IN THE ALLOWED HEADERS. Azure demands that
# header on every block-blob PUT, which is exactly what makes the request
# non-simple and forces a preflight. Leaving it out fails the uploads it is
# needed for, while downloads carry on working — which looks like a
# different bug entirely.
az storage cors clear --services b --account-name "$AZURE_STORAGE_ACCOUNT" --auth-mode login
az storage cors add \
  --services b \
  --account-name "$AZURE_STORAGE_ACCOUNT" \
  --auth-mode login \
  --origins "${ORIGINS[@]}" \
  --methods GET HEAD PUT OPTIONS \
  --allowed-headers x-ms-blob-type content-type x-ms-blob-content-type \
  --exposed-headers x-ms-request-id \
  --max-age 3600

echo
echo "Done. Current rules:"
az storage cors list --services b --account-name "$AZURE_STORAGE_ACCOUNT" --auth-mode login -o table

echo
echo "Now reload the CRM and attach a file. If it still fails, the browser"
echo "console's network tab will show the OPTIONS preflight and its answer —"
echo "that is the request to look at, not the PUT."
