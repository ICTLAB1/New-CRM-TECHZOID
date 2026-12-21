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
PRODUCT_NAME="${PRODUCT_NAME:-ZoidFlow}"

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
# Support-ticket email through Azure Communication Services Email.
#
# Two sending domains:
#  - an Azure-managed one (DoNotReply@<id>.azurecomm.net) that works at once;
#  - techzoidtechnologies.com, which works once TechZoid adds the DNS records
#    printed below. While it is unverified, mail goes from the Azure address.
# The connection string belongs to this group's own resource and goes
# straight into the app settings; it is masked and never printed.
say "support email (Azure Communication Services)"
az extension add -n communication --only-show-errors -o none 2>/dev/null || az extension update -n communication --only-show-errors -o none 2>/dev/null || true
ACS="${PREFIX}-acs-${SFX}"
ECS="${PREFIX}-email-${SFX}"
CUSTOM_DOMAIN="${CUSTOM_DOMAIN:-zoidflow.com}"
OLD_DOMAINS="${OLD_DOMAINS:-techzoidtechnologies.com}"
SENDER_USER="${SENDER_USER:-no-reply}"
DISPLAY="${PRODUCT_NAME} Support"

az communication email show -g "$RG" -n "$ECS" -o none 2>/dev/null || \
  az communication email create -g "$RG" -n "$ECS" --location global --data-location India -o none
az communication show -g "$RG" -n "$ACS" -o none 2>/dev/null || \
  az communication create -g "$RG" -n "$ACS" --location global --data-location India -o none

# Domains no longer used for sending are unlinked and removed.
for old in $OLD_DOMAINS; do
  if az communication email domain show -g "$RG" --email-service-name "$ECS" -n "$old" -o none 2>/dev/null; then
    az communication update -g "$RG" -n "$ACS" --linked-domains $(az communication email domain show -g "$RG" --email-service-name "$ECS" -n AzureManagedDomain --query id -o tsv 2>/dev/null) -o none 2>/dev/null || true
    az communication email domain delete -g "$RG" --email-service-name "$ECS" -n "$old" --yes -o none 2>/dev/null || true
    echo "removed $old from Azure email"
  fi
done

# Azure-managed domain (instant).
az communication email domain show -g "$RG" --email-service-name "$ECS" -n AzureManagedDomain -o none 2>/dev/null || \
  az communication email domain create -g "$RG" --email-service-name "$ECS" -n AzureManagedDomain \
    --location global --domain-management AzureManaged -o none
MANAGED_ID="$(az communication email domain show -g "$RG" --email-service-name "$ECS" -n AzureManagedDomain --query id -o tsv)"
MANAGED_FROM="DoNotReply@$(az communication email domain show -g "$RG" --email-service-name "$ECS" -n AzureManagedDomain --query mailFromSenderDomain -o tsv)"

# TechZoid's own domain (needs DNS records).
az communication email domain show -g "$RG" --email-service-name "$ECS" -n "$CUSTOM_DOMAIN" -o none 2>/dev/null || \
  az communication email domain create -g "$RG" --email-service-name "$ECS" -n "$CUSTOM_DOMAIN" \
    --location global --domain-management CustomerManaged -o none
CUSTOM_ID="$(az communication email domain show -g "$RG" --email-service-name "$ECS" -n "$CUSTOM_DOMAIN" --query id -o tsv)"
az communication email domain sender-username show -g "$RG" --email-service-name "$ECS" --domain-name "$CUSTOM_DOMAIN" -n "$SENDER_USER" -o none 2>/dev/null || \
  az communication email domain sender-username create -g "$RG" --email-service-name "$ECS" --domain-name "$CUSTOM_DOMAIN" \
    -n "$SENDER_USER" --username "$SENDER_USER" --display-name "$DISPLAY" -o none
az communication email domain show -g "$RG" --email-service-name "$ECS" -n "$CUSTOM_DOMAIN" -o json > /tmp/domain.json
VERIFIED="$(python3 - <<'PY'
import json
d = json.load(open("/tmp/domain.json"))
st = d.get("verificationStates") or {}
need = ["Domain", "SPF", "DKIM", "DKIM2"]
ok = all(str((st.get(k) or {}).get("status", "")).lower() == "verified" for k in need)
print("yes" if ok else "no")
if not ok:
    recs = d.get("verificationRecords") or {}
    print("DNS records TechZoid must add for " + d.get("name", "") + ":", file=__import__("sys").stderr)
    for k in need:
        r = recs.get(k) or {}
        s = (st.get(k) or {}).get("status", "")
        print(f"  [{k}] {r.get('type','')}  name: {r.get('name','')}  value: {r.get('value','')}  ttl: {r.get('ttl','')}  (now: {s})", file=__import__("sys").stderr)
PY
)"
if [ "$VERIFIED" != "yes" ]; then
  # Ask Azure to look at the DNS again; harmless if records are missing.
  for k in Domain SPF DKIM DKIM2; do
    az communication email domain initiate-verification -g "$RG" --email-service-name "$ECS" --domain-name "$CUSTOM_DOMAIN" --verification-type "$k" --no-wait -o none || echo "could not start the $k check"
  done
fi

if [ "$VERIFIED" = "yes" ]; then
  LINKED="$CUSTOM_ID"; FROM_ADDR="${SENDER_USER}@${CUSTOM_DOMAIN}"
else
  LINKED="$MANAGED_ID"; FROM_ADDR="$MANAGED_FROM"
fi
az communication update -g "$RG" -n "$ACS" --linked-domains $LINKED -o none
ACS_CONN="$(az communication list-key -g "$RG" -n "$ACS" --query primaryConnectionString -o tsv)"
echo "::add-mask::$ACS_CONN"
az functionapp config appsettings set -g "$RG" -n "$FA" -o none \
  --settings "ACS_CONNECTION_STRING=$ACS_CONN" "SAAS_EMAIL_FROM=${DISPLAY} <${FROM_ADDR}>"
az functionapp config appsettings delete -g "$RG" -n "$FA" --setting-names RESEND_API_KEY -o none 2>/dev/null || true
echo "ticket emails go from: ${FROM_ADDR}"
[ "$VERIFIED" = "yes" ] || echo "::warning::${CUSTOM_DOMAIN} is not verified for Azure email yet; see the DNS records above. Until then emails come from ${MANAGED_FROM}."
done_

# ---------------------------------------------------------------------------
# The CRM's own address: app.zoidflow.com. Azure checks a CNAME
# (app -> this Static Web App) before it will attach the name, so this
# attaches it once the CNAME is in DNS, and then points links and CORS at it.
say "web address"
APP_HOST="${APP_HOST:-app.zoidflow.com}"
STATE_HOST="$(az staticwebapp hostname show -g "$RG" -n "$WEB" --hostname "$APP_HOST" --query status -o tsv 2>/dev/null || true)"
CNAME_NOW="$(dig +short CNAME "$APP_HOST" @8.8.8.8 2>/dev/null | sed 's/\.$//' | head -1)"
echo "CNAME $APP_HOST -> ${CNAME_NOW:-(not set)}; Azure status: ${STATE_HOST:-(not added)}"
if [ -z "$STATE_HOST" ] && [ "$CNAME_NOW" = "$WEB_HOST" ]; then
  az staticwebapp hostname set -g "$RG" -n "$WEB" --hostname "$APP_HOST" --no-wait -o none && echo "attaching $APP_HOST (Azure issues the certificate in a few minutes)"
  STATE_HOST="Validating"
fi
if [ "$STATE_HOST" = "Ready" ]; then
  az functionapp config appsettings set -g "$RG" -n "$FA" -o none \
    --settings "SAAS_APP_URL=https://${APP_HOST}" "ALLOWED_ORIGINS=https://${APP_HOST},https://${WEB_HOST}"
  echo "the CRM's address is now https://${APP_HOST}"
  echo "APP_URL=https://${APP_HOST}" >> "${GITHUB_ENV:-/dev/null}"
elif [ "$CNAME_NOW" != "$WEB_HOST" ]; then
  echo "::warning::add a CNAME record: app -> ${WEB_HOST} in zoidflow.com's DNS"
fi
done_
