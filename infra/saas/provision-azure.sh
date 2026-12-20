#!/usr/bin/env bash
#
# Build (or check) the subscription edition's Azure resources inside the
# EXISTING resource group techzoid-saas. Run by the deploy workflow on every
# push; each step skips itself when already done, so after the first run
# this takes seconds.
#
# The owner did the two things only an Azure admin can do, once, by hand
# (20 Dec 2026): created the resource group, and let the GitHub deploy
# identity ("TechZoid CRM Deploy") be Contributor on it and deploy from
# branch claude/saas-edition. This script needs nothing more than that.
#
# SECRETS: the database password and the master signing key are generated
# here and written straight into the Function App's settings. They are
# masked in the log and never stored anywhere else.

set -euo pipefail

RG="${RG:-techzoid-saas}"
LOCATION="${LOCATION:-centralindia}"
PREFIX="${PREFIX:-tzsaas}"
OWNER_EMAIL="${OWNER_EMAIL:-abhinav.jain@techzoidtechnologies.com}"
SUPPORT_EMAIL="${SUPPORT_EMAIL:-$OWNER_EMAIL}"
PRODUCT_NAME="${PRODUCT_NAME:-Nexora CRM}"

SUB="$(az account show --query id -o tsv)"
SFX="$(echo "$SUB" | tr -dc 'a-z0-9' | cut -c1-6)"
ST="${PREFIX}st${SFX}"
FA="${PREFIX}-fn-${SFX}"
WEB="${PREFIX}-web"

rand() { openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
say() { echo "::group::$*"; }
done_() { echo "::endgroup::"; }

say "database server"
PG_PASS=""
fa_setting() { az functionapp config appsettings list -g "$RG" -n "$FA" --query "[?name=='$1'].value | [0]" -o tsv 2>/dev/null || true; }
HAVE_URL="$(fa_setting CONTROL_DATABASE_URL)"
# Use the server already in the group if there is a working one. Each
# region gets its own name: a failed create keeps its name reserved in that
# region for a while, so a retry elsewhere needs a different name.
PG="$(az postgres flexible-server list -g "$RG" --query "[?state=='Ready'].name | [0]" -o tsv 2>/dev/null || true)"
if [ -n "$PG" ]; then
  echo "using $PG"
  if [ -z "$HAVE_URL" ]; then
    # Exists, but its password never reached the app: set a fresh one.
    PG_PASS="$(rand 32)"; echo "::add-mask::$PG_PASS"
    az postgres flexible-server update -g "$RG" -n "$PG" --admin-password "$PG_PASS" -o none
  fi
else
  PG_PASS="$(rand 32)"; echo "::add-mask::$PG_PASS"
  # Central India refuses new PostgreSQL servers for this subscription
  # (SkuNotAvailable, Dec 2026) although it lists the sizes, so it is tried
  # last. South India is the nearest alternative.
  made=""
  for loc in southindia centralindia southeastasia uaenorth eastasia; do
    for sku in Standard_B1ms Standard_B2s; do
      cand="${PREFIX}-pg-${SFX}-$(echo "$loc" | tr -dc 'a-z' | cut -c1-8)"
      echo "trying $sku in $loc as $cand"
      if az postgres flexible-server create -g "$RG" -n "$cand" -l "$loc" \
           --tier Burstable --sku-name "$sku" --storage-size 32 --version 16 \
           --admin-user crmadmin --admin-password "$PG_PASS" \
           --public-access 0.0.0.0 --backup-retention 7 --yes -o none 2>/tmp/pgerr; then
        made="$sku in $loc"; PG="$cand"; break 2
      fi
      grep -E "^(ERROR|Code)" /tmp/pgerr | head -2
      grep -q "SkuNotAvailable" /tmp/pgerr || continue 2
    done
  done
  [ -n "$made" ] || { echo "::error::no PostgreSQL server could be created in any nearby region"; exit 1; }
  echo "database server created: $PG ($made)"
fi
# The CRM's schema uses pgcrypto (password hashing, random ids); Azure
# only lets databases load extensions listed here.
if [ "$(az postgres flexible-server parameter show -g "$RG" -s "$PG" -n azure.extensions --query value -o tsv)" != "PGCRYPTO" ]; then
  az postgres flexible-server parameter set -g "$RG" -s "$PG" -n azure.extensions --value PGCRYPTO -o none
fi
az postgres flexible-server db show -g "$RG" -s "$PG" -n crm_control -o none 2>/dev/null || \
  az postgres flexible-server db create -g "$RG" -s "$PG" -n crm_control -o none
PG_HOST="$(az postgres flexible-server show -g "$RG" -n "$PG" --query fullyQualifiedDomainName -o tsv)"
done_

say "storage $ST"
az storage account show -g "$RG" -n "$ST" -o none 2>/dev/null || \
  az storage account create -g "$RG" -n "$ST" -l "$LOCATION" --sku Standard_LRS \
    --min-tls-version TLS1_2 --allow-blob-public-access false -o none
done_

say "function app $FA (Flex Consumption, Node 24)"
if ! az functionapp show -g "$RG" -n "$FA" -o none 2>/dev/null; then
  az functionapp create -g "$RG" -n "$FA" --storage-account "$ST" \
    --flexconsumption-location "$LOCATION" --runtime node --runtime-version 24 -o none
fi
done_

say "static web app $WEB"
az staticwebapp show -g "$RG" -n "$WEB" -o none 2>/dev/null || \
  az staticwebapp create -g "$RG" -n "$WEB" -l eastasia --sku Standard -o none
WEB_HOST="$(az staticwebapp show -g "$RG" -n "$WEB" --query defaultHostname -o tsv)"
FA_ID="$(az functionapp show -g "$RG" -n "$FA" --query id -o tsv)"
if ! az staticwebapp backends show -g "$RG" -n "$WEB" -o tsv 2>/dev/null | grep -q "$FA"; then
  az staticwebapp backends link -g "$RG" -n "$WEB" --backend-resource-id "$FA_ID" --backend-region "$LOCATION" -o none
fi
done_

say "server settings"
get() { az functionapp config appsettings list -g "$RG" -n "$FA" --query "[?name=='$1'].value | [0]" -o tsv; }
SETTINGS=(
  SAAS_MODE=on
  "SAAS_APP_URL=https://${WEB_HOST}"
  "SAAS_PRODUCT_NAME=${PRODUCT_NAME}"
  "SAAS_SUPPORT_EMAIL=${SUPPORT_EMAIL}"
  "PLATFORM_OWNER_EMAIL=${OWNER_EMAIL}"
  "ALLOWED_ORIGINS=https://${WEB_HOST}"
  JWT_ALG=HS256 JWT_DIRECTORY=supabase
)
if [ -z "$(get JWT_SECRET)" ]; then
  J="$(rand 64)"; echo "::add-mask::$J"; SETTINGS+=("JWT_SECRET=$J")
fi
if [ -n "$PG_PASS" ]; then
  SETTINGS+=(
    "SAAS_PG_URL=postgresql://crmadmin:${PG_PASS}@${PG_HOST}:5432/postgres?sslmode=require"
    "CONTROL_DATABASE_URL=postgresql://crmadmin:${PG_PASS}@${PG_HOST}:5432/crm_control?sslmode=require"
  )
fi
az functionapp config appsettings set -g "$RG" -n "$FA" -o none --settings "${SETTINGS[@]}"
done_

{
  echo "FA=$FA"; echo "WEB=$WEB"; echo "PG=$PG"; echo "WEB_HOST=$WEB_HOST"
} >> "${GITHUB_ENV:-/dev/null}"
echo "Customers: https://${WEB_HOST}/   Console: https://${WEB_HOST}/console/"

# ---------------------------------------------------------------------------
# Support-ticket email: from TechZoid's no-reply address, through Resend.
# The Resend key itself is added once by the owner (Function App >
# Environment variables > RESEND_API_KEY); this only sets the From.
say "support email"
EMAIL_FROM_SAAS="${EMAIL_FROM_SAAS:-${PRODUCT_NAME} Support <no-reply@techzoidtechnologies.com>}"
az functionapp config appsettings set -g "$RG" -n "$FA" -o none --settings "SAAS_EMAIL_FROM=$EMAIL_FROM_SAAS"
if [ -n "$(get RESEND_API_KEY)" ]; then
  echo "ticket emails on, from: $EMAIL_FROM_SAAS"
else
  echo "::warning::RESEND_API_KEY not set on $FA yet; ticket emails stay off (tickets still show in the console)"
fi
done_
