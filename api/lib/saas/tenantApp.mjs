import { runInTenant } from "./context.mjs";
import { loadTenant, tenantsForJobs } from "./control.mjs";
import { allows, refusal } from "./licence.mjs";
import { moduleForRoute, moduleLabel, planIncludes } from "./modules.mjs";

/**
 * Wrap the Functions `app` so that every route and every timer the CRM
 * registers runs for exactly one customer.
 *
 * The CRM's 50-odd endpoints are registered through `register()` and the
 * Netlify bridge exactly as before. They are handed this wrapper instead of
 * the real `app`, so none of them had to change:
 *
 *   HTTP   the workspace code comes from the `X-Workspace` header (the CRM
 *          adds it to every call) or `?w=` (on links in emails). Unknown
 *          code → 404. Then the licence decides whether the request may run,
 *          and it runs inside that customer's context — their database,
 *          their token key, their settings.
 *
 *   TIMER  the follow-up sender, reminders, campaign pacer: run once per
 *          active customer, one after another, each in its own context. One
 *          customer's failure is logged and the next customer still runs.
 */

export function workspaceOf(request) {
  const h = request.headers?.get?.("x-workspace") ?? request.headers?.["x-workspace"];
  if (h) return String(h).trim().toLowerCase();
  try {
    const w = new URL(request.url ?? "http://x/").searchParams.get("w");
    return w ? w.trim().toLowerCase() : "";
  } catch { return ""; }
}

/** What kind of request this is, for the licence. */
export function kindOf(route, method) {
  const r = String(route ?? "");
  /* Signing in, and the workspace banner — which is how a locked customer
     learns WHY it is locked. */
  if (r.startsWith("auth/v1/") || r === "workspace" || r.startsWith("support/")) return "auth";
  if (r === "q" || r === "rpc" || r === "blob") return "read";   // writes through /q are checked in http.mjs
  return String(method ?? "GET").toUpperCase() === "GET" ? "read" : "write";
}

const json = (status, body) => ({ status, jsonBody: body });

export function tenantHttpHandler(route, handler, { load = loadTenant } = {}) {
  return async (request, context) => {
    const method = String(request.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") return handler(request, context);

    const code = workspaceOf(request);
    if (!code) return json(400, { error: "Which workspace? Sign in again with your workspace code." });
    const tenant = await load(code);
    if (!tenant) return json(404, { error: "That workspace code isn't recognised." });

    const status = tenant.licence?.status;
    if (!allows(status, kindOf(route, method))) {
      return json(402, { error: refusal(status), licence: status });
    }
    /* A part of the CRM their plan does not include. */
    const mod = moduleForRoute(route);
    if (mod && !planIncludes(tenant.modules, mod)) {
      return json(403, {
        error: `${moduleLabel(mod)} isn't included in your ${tenant.planName ?? "current"} plan. Ask us to upgrade to use it.`,
        upgrade: mod,
      });
    }
    const ctx = { ...tenant, readOnly: status === "readonly" };
    return runInTenant(ctx, () => handler(request, context));
  };
}

export function tenantTimerHandler(name, handler, { list = tenantsForJobs } = {}) {
  return async (timer, context) => {
    const tenants = await list();
    for (const t of tenants) {
      if (!allows(t.licence?.status, "job")) continue;
      if (!planIncludes(t.modules, moduleForRoute(name))) continue;
      try {
        await runInTenant({ ...t, readOnly: false }, () => handler(timer, context));
      } catch (err) {
        console.error(`${name} failed for workspace ${t.slug}:`, err?.stack ?? err);
      }
    }
  };
}

/** The `app` the CRM's registration code is given in SaaS mode. */
export function tenantApp(app, deps = {}) {
  return {
    http(name, config) {
      return app.http(name, { ...config, handler: tenantHttpHandler(config.route ?? name, config.handler, deps) });
    },
    timer(name, config) {
      return app.timer(name, { ...config, handler: tenantTimerHandler(name, config.handler, deps) });
    },
  };
}
