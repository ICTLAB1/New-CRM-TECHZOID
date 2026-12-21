import pg from "pg";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { derive } from "./envOverlay.mjs";
import { licenceState, todayIST } from "./licence.mjs";

/**
 * The control database: customers, subscriptions, seats, payments.
 *
 * Its own pool, its own connection string, and no row-level security —
 * nothing a customer's browser sends ever reaches a query in this file
 * without first passing a platform-admin check (platform.mjs) or the
 * workspace lookup below, which reads one row by its code and nothing else.
 */

let pool = null;

export function controlPool() {
  if (pool) return pool;
  const cs = process.env.CONTROL_DATABASE_URL;
  if (!cs) throw new Error("CONTROL_DATABASE_URL is not configured.");
  pool = new pg.Pool({
    connectionString: cs,
    ssl: process.env.PGSSL === "off" ? false : { rejectUnauthorized: true },
    max: Number(process.env.PGPOOL_MAX_CONTROL || 4),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on("error", (err) => console.error("control pool error:", err?.message ?? err));
  return pool;
}

export async function closeControlPool() {
  if (!pool) return;
  const p = pool; pool = null; await p.end();
}

export const cq = (sql, params) => controlPool().query(sql, params);

/* ── sealing secrets a customer gives us (their WhatsApp token etc.) ── */

const SECRET_NAME = /(_KEY|_TOKEN|_SECRET|PASSWORD)$/i;

function sealKey() {
  return Buffer.from(derive(process.env.JWT_SECRET, "control-seal"), "hex");
}

export function seal(plain) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", sealKey(), iv);
  const body = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return `sealed:v1:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")}`;
}

export function unseal(value) {
  const s = String(value ?? "");
  if (!s.startsWith("sealed:v1:")) return s;
  const raw = Buffer.from(s.slice(10), "base64");
  const d = createDecipheriv("aes-256-gcm", sealKey(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}

/** Seal the values that look like secrets before they are stored. */
export function sealEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env ?? {})) {
    if (!/^[A-Z][A-Z0-9_]{1,60}$/.test(k)) continue;
    out[k] = SECRET_NAME.test(k) && !String(v).startsWith("sealed:") ? seal(v) : String(v);
  }
  return out;
}

/** Names only — what the console shows. Values of secrets never leave. */
export function describeEnv(env) {
  return Object.keys(env ?? {}).sort().map((k) => ({
    name: k, secret: SECRET_NAME.test(k), value: SECRET_NAME.test(k) ? "" : String(env[k]),
  }));
}

/* ── the workspace lookup that every customer request makes ─────────── */

export const SLUG = /^[a-z][a-z0-9-]{2,30}$/;

const cache = new Map();
const TTL_MS = 30_000;

/**
 * The customer behind a workspace code, with today's licence — or null.
 * Cached for 30 seconds: every API call makes this lookup, and a renewal or
 * suspension taking up to half a minute to land is fine.
 */
export async function loadTenant(slug, { fresh = false } = {}) {
  const code = String(slug ?? "").trim().toLowerCase();
  if (!SLUG.test(code)) return null;
  const hit = cache.get(code);
  if (!fresh && hit && hit.at > Date.now() - TTL_MS) return hit.value;

  const { rows } = await cq(
    `select id, slug, company_name, db_name, status, suspended, branding, env, feature_overrides
       from tenants where slug = $1 and status = 'ready' limit 1`, [code]);
  const t = rows[0];
  let value = null;
  if (t) {
    const subs = await cq(
      `select plan_code, seats, starts_on::text, ends_on::text, cancelled
         from subscriptions where tenant_id = $1`, [t.id]);
    const licence = licenceState({ subscriptions: subs.rows, suspended: t.suspended, today: todayIST() });
    const env = {};
    for (const [k, v] of Object.entries(t.env ?? {})) {
      try { env[k] = unseal(v); } catch { /* a value sealed under an old key is skipped, not fatal */ }
    }
    /* What the current plan includes (null = everything). A plan that has
       gone missing falls back to everything rather than locking people out. */
    let modules = null; let planName = licence.plan ?? null;
    if (licence.plan) {
      try {
        const p = (await cq("select name, modules from plans where code = $1", [licence.plan])).rows[0];
        if (p) { modules = p.modules ?? null; planName = p.name; }
      } catch { /* before the modules column exists */ }
    }
    const { effectiveModules } = await import("./modules.mjs");
    modules = effectiveModules(modules, t.feature_overrides ?? {});
    value = {
      id: t.id, slug: t.slug, dbName: t.db_name, companyName: t.company_name,
      branding: t.branding ?? {}, env, licence, modules, planName,
    };
  }
  cache.set(code, { at: Date.now(), value });
  return value;
}

export function forgetTenant(slug) {
  if (slug) cache.delete(String(slug).toLowerCase()); else cache.clear();
}

/** Every customer whose automations should run right now. */
export async function tenantsForJobs() {
  const { rows } = await cq(`select slug from tenants where status = 'ready' and not suspended order by slug`);
  const out = [];
  for (const r of rows) {
    const t = await loadTenant(r.slug);
    if (t) out.push(t);
  }
  return out;
}

/**
 * Bring the control database up to date: every saas/control/NNN_*.sql, in
 * order. Each file is written to be re-run safely, so this simply runs
 * them all — on every deploy, and by the tests and the dev server.
 */
export async function applyControlSchema(client) {
  const { readdirSync, readFileSync, existsSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = [join(here, "..", "..", "..", "saas", "control"), join(here, "..", "..", "saas", "control")].find(existsSync);
  const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  for (const f of files) await (client ?? controlPool()).query(readFileSync(join(dir, f), "utf8"));
  return files;
}
