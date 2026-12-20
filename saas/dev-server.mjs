/**
 * The whole subscription edition on one machine — for trying it before it
 * is deployed. Serves the built app (dist/), the owner console (/console/)
 * and every /api route, exactly as Azure would, against a local PostgreSQL.
 *
 *   npm run build:saas
 *   SAAS_DEV_PG=postgresql://postgres@localhost:5432/postgres npm run dev:saas
 *   open http://localhost:8787/console/   (owner)   http://localhost:8787/ (customers)
 *
 * Not deployed anywhere; Azure runs api/src/functions/index.mjs instead.
 */
import http from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const BASE = process.env.SAAS_DEV_PG;
if (!BASE) { console.error("Set SAAS_DEV_PG to a PostgreSQL you may create databases on."); process.exit(1); }
const PORT = Number(process.env.PORT || 8787);

const ctlUrl = new URL(BASE); ctlUrl.pathname = "/crm_control_dev";
Object.assign(process.env, {
  SAAS_MODE: "on", SAAS_PG_URL: BASE, CONTROL_DATABASE_URL: ctlUrl.toString(), PGSSL: "off",
  JWT_SECRET: process.env.JWT_SECRET || "dev-only-secret-not-for-production-0123456789",
  PLATFORM_OWNER_EMAIL: process.env.PLATFORM_OWNER_EMAIL || "owner@example.com",
  SAAS_APP_URL: `http://localhost:${PORT}`, SAAS_SUPPORT_EMAIL: process.env.SAAS_SUPPORT_EMAIL || "support@example.com",
});

/* the control database */
{
  const c = new pg.Client({ connectionString: BASE }); await c.connect();
  const has = await c.query("select 1 from pg_database where datname = 'crm_control_dev'");
  if (!has.rowCount) await c.query("create database crm_control_dev");
  await c.end();
  const k = new pg.Client({ connectionString: ctlUrl.toString() }); await k.connect();
  const { applyControlSchema } = await import("../api/lib/saas/control.mjs");
  await applyControlSchema(k);
  await k.end();
}

/* every route, registered exactly as index.mjs does */
const routes = [];
const fakeApp = {
  http: (name, cfg) => routes.push({ ...cfg, pattern: cfg.route ?? name }),
  timer: () => {},
};
const { appFor } = await import("../api/lib/saas/register.mjs");
const { register } = await import("../api/src/functions/register.mjs");
const { registerNetlifyFunctions } = await import("../api/src/functions/netlifyBridge.mjs");
const target = appFor(fakeApp);
register(target);
registerNetlifyFunctions(target);

function match(path) {
  for (const r of routes) {
    const re = new RegExp("^" + r.pattern.replace(/\{\*\w+\}/g, "(.*)").replace(/\{(\w+)\}/g, "([^/]+)") + "$");
    const m = re.exec(path);
    if (m) {
      const names = [...r.pattern.matchAll(/\{\*?(\w+)\}/g)].map((x) => x[1]);
      return { r, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
    }
  }
  return null;
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      const found = match(url.pathname.slice(5));
      if (!found) { res.writeHead(404); return res.end("no route"); }
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks).toString("utf8");
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      const out = await found.r.handler(
        { url: url.toString(), method: req.method, headers, params: found.params, query: url.searchParams, text: async () => body },
        { error: (...a) => console.error(...a), log: (...a) => console.log(...a) });
      const hdrs = { ...(out.headers ?? {}) };
      let payload = out.body ?? "";
      if (out.jsonBody !== undefined) { payload = JSON.stringify(out.jsonBody); hdrs["content-type"] = "application/json"; }
      res.writeHead(out.status ?? 200, hdrs);
      return res.end(payload);
    }
    let file = url.pathname === "/console/" || url.pathname === "/console"
      ? join(root, "saas", "console", "index.html")
      : join(root, "dist", normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, "dist", "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  } catch (err) {
    console.error(err);
    res.writeHead(500); res.end("dev server error");
  }
}).listen(PORT, () => console.log(`subscription edition on http://localhost:${PORT}  (console: /console/)`));
