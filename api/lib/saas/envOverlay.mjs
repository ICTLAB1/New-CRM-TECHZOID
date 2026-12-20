import { createHmac } from "node:crypto";
import { currentTenant } from "./context.mjs";

/**
 * Per-customer server settings, without touching the 50 handlers that read
 * `process.env`.
 *
 * The CRM's server code reads its configuration straight from the
 * environment — JWT_SECRET, CRM_PUBLIC_URL, WHATSAPP_TOKEN and so on.
 * In the multi-customer edition some of those must differ by customer.
 * Rewriting every reader would be fifty chances to miss one. Instead,
 * `process.env` is replaced by a view that, while a request is being served
 * for a customer, answers some names from that customer:
 *
 *   JWT_SECRET         derived per customer. A sign-in token issued in one
 *                      workspace has a signature no other workspace accepts —
 *                      so a token can never be replayed against a different
 *                      customer's data, even by someone who edits headers.
 *   TENANT_SECRET_KEY  derived per customer, for the same reason.
 *   CRM_PUBLIC_URL     the app address; links add ?w=<workspace>.
 *   anything in the customer's own `env` (their WhatsApp number, IndiaMART
 *                      key…), never one of the platform-only names below.
 *
 * Outside a customer (platform console, start-up) the real environment
 * answers unchanged.
 */

/** Names a customer's settings may never override. */
export const PLATFORM_ONLY = new Set([
  "JWT_SECRET", "TENANT_SECRET_KEY", "SAAS_MODE", "SAAS_PG_URL", "CONTROL_DATABASE_URL",
  "PGCONNECTION_STRING", "DATABASE_URL", "PGSSL", "PGPOOL_MAX", "PLATFORM_OWNER_EMAIL",
  "PLATFORM_SETUP_CODE", "ALLOWED_ORIGINS", "AzureWebJobsStorage",
]);

/** A 64-hex-character key for `purpose`, from the platform's master secret. */
export function derive(master, purpose) {
  if (!master || String(master).length < 32) {
    throw new Error("JWT_SECRET must be set and at least 32 characters.");
  }
  return createHmac("sha256", String(master)).update(`techzoid-saas:${purpose}`).digest("hex");
}

/** What `name` means for this customer, or undefined to fall through. */
export function tenantValue(tenant, name, real) {
  switch (name) {
    case "JWT_SECRET":
      return derive(real.JWT_SECRET, `jwt:${tenant.id}`);
    case "TENANT_SECRET_KEY":
      return derive(real.JWT_SECRET, `seal:${tenant.id}`);
    case "CRM_PUBLIC_URL":
      return String(real.SAAS_APP_URL ?? real.CRM_PUBLIC_URL ?? "").replace(/\/+$/, "");
    default:
      if (PLATFORM_ONLY.has(name)) return undefined;
      if (tenant.env && Object.prototype.hasOwnProperty.call(tenant.env, name)) {
        return String(tenant.env[name]);
      }
      return undefined;
  }
}

const INSTALLED = Symbol.for("techzoid.saas.envOverlay");

/** Swap process.env for the customer-aware view. Idempotent, per process. */
export function installEnvOverlay() {
  if (globalThis[INSTALLED]) return;
  const real = process.env;
  process.env = new Proxy(real, {
    get(target, name) {
      if (typeof name === "string") {
        const t = currentTenant();
        if (t) {
          const v = tenantValue(t, name, target);
          if (v !== undefined) return v;
        }
      }
      return Reflect.get(target, name);
    },
    has(target, name) {
      const t = currentTenant();
      if (t && typeof name === "string" && tenantValue(t, name, target) !== undefined) return true;
      return Reflect.has(target, name);
    },
  });
  globalThis[INSTALLED] = true;
}
