/* Put the owner console into the subscription build, at /console/.
   Only the subscription edition ships it — TechZoid's own CRM has no
   console and no /api/platform behind one. */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "dist", "console"), { recursive: true });
copyFileSync(join(root, "saas", "console", "index.html"), join(root, "dist", "console", "index.html"));

/* Static Web Apps: /console is a real page, not a route for the CRM's
   single-page fallback, and is never cached stale. */
const cfgPath = join(root, "dist", "staticwebapp.config.json");
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
cfg.navigationFallback.exclude = [...new Set([...(cfg.navigationFallback.exclude ?? []), "/console/*"])];
cfg.routes = [
  ...(cfg.routes ?? []).filter((r) => !String(r.route).startsWith("/console")),
  { route: "/console", redirect: "/console/", statusCode: 301 },
  { route: "/console/*", headers: { "cache-control": "no-cache", "x-robots-tag": "noindex", "x-frame-options": "DENY" } },
];
writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
console.log("console copied into dist/console/");
