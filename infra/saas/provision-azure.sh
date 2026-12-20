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
PRODUCT_NAME="${PRODUCT_NAME:-Sales CRM}"

SUB="$(az account show --query id -o tsv)"
SFX="$(echo "$SUB" | tr -dc 'a-z0-9' | cut -c1-6)"
PG="${PREFIX}-pg-${SFX}"
ST="${PREFIX}st${SFX}"
FA="${PREFIX}-fn-${SFX}"
WEB="${PREFIX}-web"

rand() { openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
say() { echo "::group::$*"; }
done_() { echo "::endgroup::"; }

say "database server $PG"
PG_PASS=""
fa_setting() { az functionapp config appsettings list -g "$RG" -n "$FA" --query "[?name=='$1'].value | [0]" -o tsv 2>/dev/null || true; }
STATE="$(az postgres flexible-server show -g "$RG" -n "$PG" --query state -o tsv 2>/dev/null || true)"
HAVE_URL="$(fa_setting CONTROL_DATABASE_URL)"
if [ -n "$STATE" ] && [ "$STATE" != "Ready" ] && [ -z "$HAVE_URL" ]; then
  # A server left half-made by an earlier failed attempt: start it again.
  echo "server is in state '$STATE' and was never used: removing it"
  [ "$STATE" = "Dropping" ] || az postgres flexible-server delete -g "$RG" -n "$PG" --yes -o none 2>/dev/null || true
  for i in $(seq 1 40); do
    az postgres flexible-server show -g "$RG" -n "$PG" -o none 2>/dev/null || break
    sleep 15
  done
  STATE=""
fi
if [ -n "$STATE" ] && [ -z "$HAVE_URL" ]; then
  # Exists, but its password never reached the app: set a fresh one.
  PG_PASS="$(rand 32)"; echo "::add-mask::$PG_PASS"
  az postgres flexible-server update -g "$RG" -n "$PG" --admin-password "$PG_PASS" -o none
  az postgres flexible-server db show -g "$RG" -s "$PG" -d crm_control -o none 2>/dev/null || \
    az postgres flexible-server db create -g "$RG" -s "$PG" -d crm_control -o none
fi
if [ -z "$STATE" ]; then
  PG_PASS="$(rand 32)"; echo "::add-mask::$PG_PASS"
  # Azure sometimes has no capacity for a size in a region for a given
  # subscription ("SkuNotAvailable"). Ask Azure which sizes each nearby
  # region offers this subscription, and use the first that fits.
  made=""
  for loc in centralindia southindia westindia southeastasia eastasia uaenorth; do
    az postgres flexible-server list-skus -l "$loc" -o json > /tmp/skus.json 2>/dev/null || echo '[]' > /tmp/skus.json
    offered="$(python3 - <<'PY'
import json
d = json.load(open("/tmp/skus.json"))
out = set()
def walk(x, inside=False):
    if isinstance(x, dict):
        name = x.get("name")
        here = inside or name == "Burstable"
        if inside and isinstance(name, str) and name.startswith("Standard_B"):
            st = str(x.get("status") or "available").lower()
            if st in ("available", "default", "visible") and str(x.get("restricted") or "").lower() != "enabled":
                out.add(name)
        for v in x.values(): walk(v, here)
    elif isinstance(x, list):
        for v in x: walk(v, inside)
walk(d)
print(" ".join(sorted(out)))
PY
)"
    [ -n "$offered" ] || python3 -c 'import json,re;t=open("/tmp/skus.json").read();print(sorted(set(re.findall(r"\"(Standard_B[0-9a-z]+)\"",t)))[:8]); i=t.find("Burstable"); print(t[i-200:i+900] if i>=0 else "no Burstable in list")'
    echo "$loc offers Burstable: ${offered:-none}"
    for sku in Standard_B1ms Standard_B2s; do
      case " $offered " in *" $sku "*) ;; *) continue ;; esac
      echo "creating $sku in $loc"
      if az postgres flexible-server create -g "$RG" -n "$PG" -l "$loc" \
           --tier Burstable --sku-name "$sku" --storage-size 32 --version 16 \
           --admin-user crmadmin --admin-password "$PG_PASS" \
           --public-access 0.0.0.0 --backup-retention 7 --yes -o none 2>/tmp/pgerr; then
        made="$sku in $loc"; break 2
      fi
      grep -v "^WARNING" /tmp/pgerr | head -5
      # Clear any half-made server before trying elsewhere.
      az postgres flexible-server delete -g "$RG" -n "$PG" --yes -o none 2>/dev/null || true
      for i in $(seq 1 40); do
        az postgres flexible-server show -g "$RG" -n "$PG" -o none 2>/dev/null || break
        sleep 15
      done
    done
  done
  [ -n "$made" ] || { echo "::error::no PostgreSQL size was available in any nearby region"; exit 1; }
  echo "database server created: $made"
  az postgres flexible-server db create -g "$RG" -s "$PG" -d crm_control -o none
else
  echo "exists"
fi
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
