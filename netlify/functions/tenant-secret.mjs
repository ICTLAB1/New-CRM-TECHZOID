import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInProfile } from "../lib/auth.mjs";
import { str } from "../lib/validate.mjs";
import { open, seal, sealingAvailable } from "../lib/tenantSecret.mjs";

/**
 * Storing and revealing a customer's Microsoft administrator password.
 *
 * ── WHY IT IS AN ENDPOINT AND NOT A COLUMN THE BROWSER READS ─────────
 *
 * Three reasons, and the schema is built so that none of them can be
 * bypassed by going round it (supabase/076):
 *
 *   1. The stored value is sealed with a key that lives here, in the
 *      API's environment, and never in the database. A browser reading
 *      the column would get ciphertext it could not open.
 *
 *   2. `authenticated` has had the table-level privilege taken away and
 *      the columns granted back by name, with admin_secret left out. So
 *      a browser holding a user's own token cannot select it at all,
 *      however the query is written.
 *
 *   3. Every reveal is written to tenant_secret_reads — who, when, why.
 *      Not to stop anybody: to make it answerable afterwards. A column
 *      the browser could read directly would be an unlogged read.
 *
 * ── WHO MAY ──────────────────────────────────────────────────────────
 *
 * Whoever may manage the customer: their owner, or an Admin or Manager.
 * That is the same rule as everything else about a customer, and it is
 * asked of the database rather than restated here, so the two cannot
 * drift apart.
 */

const ACTIONS = new Set(["store", "reveal", "clear"]);

async function mayManage(admin, userId, role, customerId) {
  if (role === "Admin" || role === "Manager") return true;
  const { data } = await admin
    .from("customers").select("owner_id").eq("id", customerId).maybeSingle();
  return !!data && data.owner_id === userId;
}

export async function handler(event) {
  const stop = guard(event, "POST", "POST, OPTIONS");
  if (stop) return stop;

  const who = await signedInProfile(event);
  if (!who) return fail(event, 401, "Please sign in again.", null, "POST, OPTIONS");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That didn't come through properly.", null, "POST, OPTIONS");

  const action = str(body.action, 20);
  const rowId = str(body.id, 64);
  if (!ACTIONS.has(action) || !rowId) {
    return fail(event, 400, "That didn't come through properly.", null, "POST, OPTIONS");
  }

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "That isn't available just now.", err?.message, "POST, OPTIONS");
  }

  try {
    const { data: row, error } = await admin
      .from("customer_tenants")
      .select("id, customer_id, admin_secret")
      .eq("id", rowId)
      .maybeSingle();
    if (error) throw error;
    if (!row) return fail(event, 404, "That tenant record is no longer there.", null, "POST, OPTIONS");

    if (!await mayManage(admin, who.user.id, who.role, row.customer_id)) {
      return fail(event, 403, "That customer isn't yours to manage.", null, "POST, OPTIONS");
    }

    if (action === "store") {
      if (!sealingAvailable()) {
        /* Said plainly, because the remedy is an environment variable and
           the person reading this can ask for it to be set. The one thing
           not done is storing the password anyway. */
        return fail(
          event, 503,
          "Passwords can't be stored yet: TENANT_SECRET_KEY is not set on the API. "
          + "Until it is, record the tenant without one.",
          null, "POST, OPTIONS",
        );
      }
      const password = str(body.password, 400);
      if (!password) return fail(event, 400, "There's no password to store.", null, "POST, OPTIONS");

      /* Sealed against the customer id, so a ciphertext moved to another
         customer's row by someone with database access does not open. */
      const sealed = seal(password, row.customer_id);
      const up = await admin.from("customer_tenants")
        .update({ admin_secret: sealed, secret_set_at: new Date().toISOString() })
        .eq("id", row.id);
      if (up.error) throw up.error;
      return json(event, 200, { ok: true }, "POST, OPTIONS");
    }

    if (action === "clear") {
      const up = await admin.from("customer_tenants")
        .update({ admin_secret: null, secret_set_at: null })
        .eq("id", row.id);
      if (up.error) throw up.error;
      return json(event, 200, { ok: true }, "POST, OPTIONS");
    }

    /* reveal */
    if (!row.admin_secret) {
      return json(event, 200, { ok: true, password: null }, "POST, OPTIONS");
    }
    const reason = str(body.reason, 20) === "welcome" ? "welcome" : "reveal";
    const password = open(row.admin_secret, row.customer_id);

    /* Logged BEFORE it is returned. A read that fails to log is a read
       that did not happen as far as anybody can tell afterwards, so the
       log is not fire-and-forget the way the portal view counter is. */
    const logged = await admin.from("tenant_secret_reads")
      .insert({ tenant_row_id: row.id, read_by: who.user.id, reason });
    if (logged.error) throw logged.error;

    return json(event, 200, { ok: true, password }, "POST, OPTIONS");
  } catch (err) {
    console.error("tenant-secret:", err?.message ?? err);
    return fail(event, 500, "That didn't work. Please try again.", err?.message, "POST, OPTIONS");
  }
}
