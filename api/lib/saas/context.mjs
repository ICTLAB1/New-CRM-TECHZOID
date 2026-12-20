import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Which customer this piece of work is for.
 *
 * Node runs many requests at once on one process. A global "current
 * customer" variable would be overwritten by the next request mid-way
 * through this one — and the result would be one customer's query running
 * against another customer's database. AsyncLocalStorage gives every
 * request (and everything it awaits) its own copy, which cannot leak.
 *
 * Every database connection and every environment value that differs per
 * customer is read from here. Outside a tenant, in SaaS mode, the database
 * refuses to open at all (see db.mjs) — failing closed.
 */

/* ONE store per process, whichever copy of this file is loaded. The API
   package ships api/lib twice (at lib/ for the Functions entry point and at
   api/lib/ for the bridged handlers, which import it by that path), so a
   module-level `new AsyncLocalStorage()` would give each copy its own — and
   a handler reading the other copy would see no customer at all. */
const KEY = Symbol.for("techzoid.saas.tenantStore");
const store = (globalThis[KEY] ??= new AsyncLocalStorage());

/** True when this deployment is the multi-customer edition. */
export function isSaas(env = process.env) {
  return String(env.SAAS_MODE ?? "").trim().toLowerCase() === "on";
}

/**
 * @typedef {object} TenantCtx
 * @property {string} id
 * @property {string} slug
 * @property {string} dbName
 * @property {string} companyName
 * @property {object} licence     licenceState() result
 * @property {Record<string,string>} env   per-customer environment overlay
 * @property {boolean} readOnly
 */

/** Run `fn` as this customer. */
export function runInTenant(tenant, fn) {
  if (!tenant?.dbName) throw new Error("runInTenant needs a tenant with a database.");
  return store.run({ tenant }, fn);
}

/** The customer this code is running for, or null. */
export function currentTenant() {
  return store.getStore()?.tenant ?? null;
}

/** Add ?w=<workspace> to a link a customer will open, when serving one. */
export function withWorkspaceParam(url) {
  const t = currentTenant();
  if (!t || !url) return url;
  try {
    const u = new URL(url);
    u.searchParams.set("w", t.slug);
    return u.toString();
  } catch { return url; }
}
