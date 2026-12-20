#!/usr/bin/env bash
#
# Build the Function App package: api/ plus the server functions that came
# across from Netlify, laid out so their "../../api/lib" imports resolve.
# Writes the zip to the path given (default: api.zip in the repo root).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/api.zip}"
PKG="$(mktemp -d)"
( cd "$ROOT/api" && npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || npm install --omit=dev --no-audit --no-fund >/dev/null )
cp -RL "$ROOT/api/." "$PKG/"
rm -rf "$PKG/netlify"
cp -R "$ROOT/netlify" "$PKG/netlify"
mkdir -p "$PKG/api" && cp -R "$ROOT/api/lib" "$PKG/api/lib"
# The subscription edition builds each customer's database from these at
# run time (api/lib/saas/provision.mjs). Harmless in TechZoid's own package.
cp -R "$ROOT/supabase" "$PKG/supabase"
mkdir -p "$PKG/saas" && cp -R "$ROOT/saas/tenant" "$ROOT/saas/control" "$PKG/saas/"
# ── the totals, compiled ────────────────────────────────────────────
# netlify/lib/taxCompute.mjs is a shim onto src/domain/tax/compute.ts,
# which is right for the tests and impossible in the package: src/ is not
# shipped, and Node cannot import TypeScript anyway. So the real module is
# built over the top of the shim, and the deployed code runs the same
# arithmetic as the browser rather than a second hand-written copy of it.
#
# website-quotes-push failed on every single run until this existed.
npx --prefix "$ROOT" esbuild "$ROOT/src/domain/tax/compute.ts" \
  --bundle --format=esm --platform=node --log-level=warning \
  --outfile="$PKG/netlify/lib/taxCompute.mjs"

find "$PKG" -name "*.test.mjs" -delete
rm -f "$OUT"
( cd "$PKG" && zip -qr "$OUT" . )
rm -rf "$PKG"
echo "packaged $OUT"
