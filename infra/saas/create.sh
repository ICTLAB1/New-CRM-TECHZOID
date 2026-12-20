#!/usr/bin/env bash
#
# Build the Azure home of the SUBSCRIPTION EDITION — once.
#
# Paste into Azure Cloud Shell (portal.azure.com → the >_ icon → Bash):
#
#   git clone -b claude/saas-edition https://github.com/ICTLAB1/New-CRM-TECHZOID saas && bash saas/infra/saas/create.sh
#
# WHAT IT MAKES, all in a NEW resource group so nothing of TechZoid's own
# CRM (resource group techzoid-crm) is touched or even listed:
#
#   techzoid-saas            resource group, Central India
#   <prefix>-pg              PostgreSQL flexible server, smallest size —
#                            one database per customer plus `crm_control`
#   <prefix>-fn              Function App (Node 22, consumption) — the API
#   <prefix>st…              storage the Function App needs
#   <prefix>-web             Static Web App (Standard) — the app + /console
#
# and lets the existing GitHub deploy identity ("TechZoid CRM Deploy")
# deploy to this group from the claude/saas-edition branch, so every push
# there goes live with no keys stored anywhere.
#
# SECRETS: the database password and the master signing key are generated
# here and written straight into the Function App's settings. They are
# never printed and never stored in GitHub.
#
# Safe to re-run: every step checks whether it is already done.

set -euo pipefail

RG="${RG:-techzoid-saas}"
LOCATION="${LOCATION:-centralindia}"
PREFIX="${PREFIX:-tzsaas}"
OWNER_EMAIL="${OWNER_EMAIL:-abhinav.jain@techzoidtechnologies.com}"
SUPPORT_EMAIL="${SUPPORT_EMAIL:-$OWNER_EMAIL}"      # where new tickets are emailed
EMAIL_FROM="${EMAIL_FROM:-}"                         # e.g. "Nexora CRM Support <support@yourbrand.in>" — a Resend-verified domain
PRODUCT_NAME="${PRODUCT_NAME:-Nexora CRM}"
REPO="ICTLAB1/New-CRM-TECHZOID"
BRANCH="claude/saas-edition"
DEPLOY_APP_NAME="TechZoid CRM Deploy"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
rand() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c "$1"; }

SUB="$(az account show --query id -o tsv)"
say "Subscription: $(az account show --query name -o tsv)"

# ── resource group ──────────────────────────────────────────────────
say "1/7 resource group $RG"
az group create -n "$RG" -l "$LOCATION" -o none

# ── database server ─────────────────────────────────────────────────
PG="${PREFIX}-pg-$(echo "$SUB" | cut -c1-6)"
say "2/7 PostgreSQL server $PG (a few minutes the first time)"
if ! az postgres flexible-server show -g "$RG" -n "$PG" -o none 2>/dev/null; then
  PG_PASS="$(rand 32)"
  az postgres flexible-server create -g "$RG" -n "$PG" -l "$LOCATION" \
    --tier Burstable --sku-name Standard_B1ms --storage-size 32 --version 16 \
    --admin-user crmadmin --admin-password "$PG_PASS" \
    --public-access 0.0.0.0 --yes -o none
  # 0.0.0.0 = "allow Azure services": the Function App can connect, the internet cannot.
  az postgres flexible-server db create -g "$RG" -s "$PG" -d crm_control -o none
else
  PG_PASS=""   # already set on the Function App from the first run
fi
PG_HOST="$(az postgres flexible-server show -g "$RG" -n "$PG" --query fullyQualifiedDomainName -o tsv)"

# ── function app ────────────────────────────────────────────────────
ST="${PREFIX}st$(echo "$SUB" | tr -dc 'a-z0-9' | cut -c1-8)"
FA="${PREFIX}-fn-$(echo "$SUB" | cut -c1-6)"
say "3/7 storage $ST and Function App $FA"
az storage account show -g "$RG" -n "$ST" -o none 2>/dev/null || \
  az storage account create -g "$RG" -n "$ST" -l "$LOCATION" --sku Standard_LRS --min-tls-version TLS1_2 -o none
az functionapp show -g "$RG" -n "$FA" -o none 2>/dev/null || \
  az functionapp create -g "$RG" -n "$FA" --storage-account "$ST" --consumption-plan-location "$LOCATION" \
    --runtime node --runtime-version 22 --functions-version 4 --os-type Linux -o none

# ── static web app ──────────────────────────────────────────────────
WEB="${PREFIX}-web"
say "4/7 Static Web App $WEB"
az staticwebapp show -g "$RG" -n "$WEB" -o none 2>/dev/null || \
  az staticwebapp create -g "$RG" -n "$WEB" -l eastasia --sku Standard -o none
WEB_HOST="$(az staticwebapp show -g "$RG" -n "$WEB" --query defaultHostname -o tsv)"
FA_ID="$(az functionapp show -g "$RG" -n "$FA" --query id -o tsv)"
if ! az staticwebapp backends show -g "$RG" -n "$WEB" --query "[0].backendResourceId" -o tsv 2>/dev/null | grep -q "$FA"; then
  az staticwebapp backends link -g "$RG" -n "$WEB" --backend-resource-id "$FA_ID" --backend-region "$LOCATION" -o none
fi

# ── settings ────────────────────────────────────────────────────────
say "5/7 server settings (secrets written directly, never shown)"
EXISTING_JWT="$(az functionapp config appsettings list -g "$RG" -n "$FA" --query "[?name=='JWT_SECRET'].value | [0]" -o tsv)"
SETTINGS=(
  SAAS_MODE=on
  "SAAS_APP_URL=https://${WEB_HOST}"
  "SAAS_PRODUCT_NAME=${PRODUCT_NAME}"
  "SAAS_SUPPORT_EMAIL=${SUPPORT_EMAIL}"
  ${EMAIL_FROM:+"SAAS_EMAIL_FROM=${EMAIL_FROM}"}
  "PLATFORM_OWNER_EMAIL=${OWNER_EMAIL}"
  "ALLOWED_ORIGINS=https://${WEB_HOST}"
  JWT_ALG=HS256 JWT_DIRECTORY=supabase
  WEBSITE_RUN_FROM_PACKAGE=1
)
[ -n "$EXISTING_JWT" ] || SETTINGS+=("JWT_SECRET=$(rand 64)")
if [ -n "$PG_PASS" ]; then
  SETTINGS+=(
    "SAAS_PG_URL=postgresql://crmadmin:${PG_PASS}@${PG_HOST}:5432/postgres?sslmode=require"
    "CONTROL_DATABASE_URL=postgresql://crmadmin:${PG_PASS}@${PG_HOST}:5432/crm_control?sslmode=require"
  )
fi
az functionapp config appsettings set -g "$RG" -n "$FA" -o none --settings "${SETTINGS[@]}"

# ── let GitHub deploy here ──────────────────────────────────────────
say "6/7 GitHub deploy access for branch $BRANCH"
APP="$(az ad app list --display-name "$DEPLOY_APP_NAME" --query "[0].appId" -o tsv)"
if [ -z "$APP" ]; then echo "The '$DEPLOY_APP_NAME' identity was not found — run infra/github-deploy-access.sh first."; exit 1; fi
SP="$(az ad sp show --id "$APP" --query id -o tsv)"
for SUBJECT_NAME in saas-branch saas-branch-ids; do
  if [ "$SUBJECT_NAME" = saas-branch ]; then SUBJECT="repo:${REPO}:ref:refs/heads/${BRANCH}";
  else SUBJECT="repo:ICTLAB1@143274384/New-CRM-TECHZOID@1344007576:ref:refs/heads/${BRANCH}"; fi
  az ad app federated-credential list --id "$APP" --query "[?name=='$SUBJECT_NAME']" -o tsv | grep -q . || \
    az ad app federated-credential create --id "$APP" --parameters "{
      \"name\": \"$SUBJECT_NAME\", \"issuer\": \"https://token.actions.githubusercontent.com\",
      \"subject\": \"$SUBJECT\", \"audiences\": [\"api://AzureADTokenExchange\"] }" -o none
done
RG_ID="$(az group show -n "$RG" --query id -o tsv)"
az role assignment create --assignee-object-id "$SP" --assignee-principal-type ServicePrincipal \
  --role Contributor --scope "$RG_ID" -o none 2>/dev/null || true

# ── done ────────────────────────────────────────────────────────────
say "7/7 done"
cat <<EOF

  Customers sign in at:   https://${WEB_HOST}/
  Your console:           https://${WEB_HOST}/console/

  Next: push (or re-run) the "deploy the subscription edition" workflow on
  branch ${BRANCH}. When it is green, open the console and choose
  "First time here? Set up" with ${OWNER_EMAIL}.

  Ticket emails: add RESEND_API_KEY (your Resend key) and SAAS_EMAIL_FROM
  on Function App ${FA} → Environment variables. Until then tickets still
  arrive in the console; only the email alerts wait.

  Later, for your own domain (e.g. app.yourbrand.in): Static Web App ${WEB}
  → Custom domains → Add, then set SAAS_APP_URL and ALLOWED_ORIGINS to it.
EOF
