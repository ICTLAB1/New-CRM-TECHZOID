#!/usr/bin/env bash
#
# Put the application's secrets into Key Vault and point the function app at
# them.
#
# NOTHING IS PRINTED. Values are read from your own environment and passed to
# `az` with output suppressed — they do not reach your terminal, your shell
# history, this repository, or a log. That is not decoration: a secret echoed
# into a CI log is a secret that has to be rotated.
#
# Usage:
#   export RESEND_API_KEY=... ANTHROPIC_API_KEY=... (and so on)
#   infra/secrets.sh <resource-group> <key-vault-name> <function-app-name>
#
# Re-runnable. Setting a secret again creates a new version and leaves the
# old one recoverable, which is what you want when a rotation goes wrong.

set -euo pipefail

RESOURCE_GROUP="${1:?usage: secrets.sh <resource-group> <key-vault> <function-app>}"
VAULT="${2:?usage: secrets.sh <resource-group> <key-vault> <function-app>}"
FUNCTION_APP="${3:?usage: secrets.sh <resource-group> <key-vault> <function-app>}"

command -v az >/dev/null || { echo "The Azure CLI is not installed." >&2; exit 1; }

# Secrets: environment variable -> Key Vault secret name.
#
# JWT_SECRET is the Supabase project's JWT secret while sign-in is still
# Supabase. After the Entra ID step it is not needed at all — the RS256
# verifier uses a published key set, which is public by design and is
# configured rather than kept secret.
SECRETS=(
  "ANTHROPIC_API_KEY:anthropic-api-key"
  "RESEND_API_KEY:resend-api-key"
  "INDIAMART_CRM_KEY:indiamart-crm-key"
  "INTERAKT_API_KEY:interakt-api-key"
  "WHATSAPP_API_TOKEN:whatsapp-api-token"
  "MS_CLIENT_SECRET:ms-client-secret"
  "SANDBOX_API_KEY:sandbox-api-key"
  "SANDBOX_API_SECRET:sandbox-api-secret"
  "JWT_SECRET:jwt-secret"
  "SUPABASE_SERVICE_ROLE_KEY:supabase-service-role-key"
)

# Settings that are configuration, not secrets. A tenant id and a client id
# are published in every sign-in redirect; hiding them in a vault buys
# nothing and makes them harder to read when something is misconfigured.
PLAIN=(
  ANTHROPIC_MODEL
  APP_URL
  ALLOWED_ORIGINS
  EMAIL_FROM
  SMTP_HOST
  MS_CLIENT_ID
  MS_TENANT_ID
  MS_REDIRECT_URI
  SANDBOX_API_BASE
  SANDBOX_API_VERSION
)

settings=()
stored=0
skipped=()

echo "Storing secrets in ${VAULT}..."
for pair in "${SECRETS[@]}"; do
  var="${pair%%:*}"
  name="${pair##*:}"
  value="${!var-}"

  if [[ -z "${value}" ]]; then
    skipped+=("${var}")
    continue
  fi

  # --output none, and no echo of $value anywhere.
  az keyvault secret set \
    --vault-name "${VAULT}" \
    --name "${name}" \
    --value "${value}" \
    --output none

  # The function app reads it through a Key Vault reference, so the value
  # lives in exactly one place and rotating it needs no redeployment.
  settings+=("${var}=@Microsoft.KeyVault(VaultName=${VAULT};SecretName=${name})")
  stored=$((stored + 1))
  echo "  stored ${name}"
done

for var in "${PLAIN[@]}"; do
  value="${!var-}"
  if [[ -z "${value}" ]]; then
    skipped+=("${var}")
    continue
  fi
  settings+=("${var}=${value}")
done

if [[ ${#settings[@]} -eq 0 ]]; then
  echo "Nothing was set — no matching variables were exported." >&2
  exit 1
fi

echo "Pointing ${FUNCTION_APP} at them..."
az functionapp config appsettings set \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${FUNCTION_APP}" \
  --settings "${settings[@]}" \
  --output none

echo
echo "${stored} secret(s) stored, ${#settings[@]} setting(s) applied."

# ── DID ANY OF IT ACTUALLY LAND? ─────────────────────────────────────
#
# Writing a setting is not evidence that it works. An app setting whose
# value is `@Microsoft.KeyVault(...)` is a POINTER, and the app behaves as
# though the variable were unset when the secret behind it is missing,
# disabled or expired. The feature does nothing, or the app answers 500
# for two minutes, and nothing anywhere names the cause.
#
# That is not hypothetical. ANTHROPIC_API_KEY sat on the function app as a
# reference with nothing behind it; the AI assistant did nothing at all,
# the script had reported success, and finding it took a trip through the
# portal. Everything below exists so that trip is one line of output
# instead.
#
# STILL NOTHING PRINTED. These read secret NAMES and setting NAMES. A
# name is already in this file in plain sight; a value never leaves `az`.

echo
echo "Checking that every Key Vault reference resolves..."

dangling=()

# Read the list ONCE, into a variable, and know whether the read itself
# worked. Looping straight over a failed command gives no input, an empty
# problem list and a cheerful "all resolved" — a claim to have checked
# something that was never checked, which is the very shape of bug this
# section exists to catch.
if ! references="$(az functionapp config appsettings list \
    --resource-group "${RESOURCE_GROUP}" \
    --name "${FUNCTION_APP}" \
    --query "[?starts_with(value, '@Microsoft.KeyVault')].[name, value]" \
    --output tsv 2>/dev/null)"; then
  echo "  could not read the app's settings — references NOT checked."
  references=""
  checked=0
else
  checked=1
fi

# Both spellings Azure accepts, because both are in use here: the
# function app's own settings use VaultName/SecretName, and the
# connection string written by main.bicep uses SecretUri.
while IFS=$'\t' read -r setting_name setting_value; do
  [[ -z "${setting_name}" ]] && continue

  secret_vault="${VAULT}"
  secret_name=""

  if [[ "${setting_value}" == *"SecretName="* ]]; then
    secret_name="${setting_value##*SecretName=}"
    secret_name="${secret_name%%[);]*}"
    if [[ "${setting_value}" == *"VaultName="* ]]; then
      secret_vault="${setting_value##*VaultName=}"
      secret_vault="${secret_vault%%[);]*}"
    fi
  elif [[ "${setting_value}" == *"SecretUri="* ]]; then
    # https://<vault>.vault.azure.net/secrets/<name>[/<version>]
    uri="${setting_value##*SecretUri=}"
    uri="${uri%%[);]*}"
    secret_name="${uri#*/secrets/}"
    secret_name="${secret_name%%/*}"
    host="${uri#*://}"
    secret_vault="${host%%.*}"
  fi

  [[ -z "${secret_name}" ]] && continue

  # --output none: existence is the answer, the value is not wanted.
  if ! az keyvault secret show \
      --vault-name "${secret_vault}" \
      --name "${secret_name}" \
      --output none 2>/dev/null; then
    dangling+=("${setting_name}")
  fi
done <<< "${references}"

if [[ ${#dangling[@]} -gt 0 ]]; then
  echo
  echo "BROKEN — these point at a Key Vault secret that cannot be read:"
  printf '  %s\n' "${dangling[@]}"
  echo
  echo "The app treats each of these as unset. Export the matching variable"
  echo "and re-run this script, or check the function app's managed identity"
  echo "still has Get on ${VAULT}."
elif [[ "${checked}" == 1 ]]; then
  if [[ -z "${references}" ]]; then
    echo "  none to check — no setting points at the vault."
  else
    echo "  all resolved."
  fi
fi

if [[ ${#skipped[@]} -gt 0 ]]; then
  echo
  echo "Not set, because they were not exported:"
  # ── AND WHETHER THE APP ALREADY HAS ONE ──────────────────────────
  # "Skipped" used to read as "nothing to do here", which is true only
  # when the app has no setting of that name either. Where it HAS one,
  # this run left a value in place that nobody in this room chose —
  # possibly a stale key, possibly a reference to a secret that is gone.
  # Saying which is the difference between a list to glance at and a list
  # to act on.
  live="$(az functionapp config appsettings list \
    --resource-group "${RESOURCE_GROUP}" \
    --name "${FUNCTION_APP}" \
    --query "[].name" --output tsv 2>/dev/null || true)"

  for var in "${skipped[@]}"; do
    if printf '%s\n' "${live}" | grep -qx "${var}"; then
      echo "  ${var}  — ALREADY SET on the app; this run left it untouched"
    else
      echo "  ${var}"
    fi
  done
  echo
  echo "That is fine for anything the CRM does not use yet. It is not fine"
  echo "for JWT_SECRET, which is what verifies every caller's token."
fi

echo
echo "Reminder: the Sandbox API credentials that were pasted into a chat"
echo "earlier should be rotated in the Sandbox console before going live."
echo "Anything that has appeared in a conversation has to be treated as"
echo "known, whatever was done with it afterwards."
