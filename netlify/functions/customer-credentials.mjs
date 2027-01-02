import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, isAdmin, signedInProfile } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import {
  MAX_PASSWORD, MIN_PASSWORD, hashPassword, normaliseUserId, suggestPassword, userIdProblem,
} from "../lib/customerPassword.mjs";
import { revokeAllSessions } from "../lib/customerSession.mjs";

/**
 * An Admin setting, resetting or turning off a customer's sign-in.
 *
 * Asked for: "as a admin we can reset the password and user id".
 *
 * ── WHAT AN ADMIN CANNOT DO ──────────────────────────────────────────
 *
 * Read a password. There is no action here that returns one, and there
 * could not be: what is stored is a scrypt digest and the plaintext was
 * never kept. `status` returns whether a login exists, its user ID, and
 * when it was last used — never the hash, which is as much use to an
 * attacker as the password given time and a graphics card.
 *
 * A NEW PASSWORD IS SHOWN EXACTLY ONCE, in the response to the call
 * that sets it. That is the only moment it exists in readable form.
 * Whoever pressed the button has to pass it on there and then; come
 * back tomorrow and the only option is to set another.
 *
 * ── RESETTING ENDS EVERY SESSION ─────────────────────────────────────
 *
 * Both a password change and a disable revoke every open session. A
 * reset that left them running would not lock anybody out, which is the
 * one thing a reset is for — and "I've changed their password" would be
 * false for up to a fortnight.
 *
 * ── ADMIN ONLY, CHECKED ON THE SERVER ────────────────────────────────
 *
 * The role is read from `profiles` here. A browser claiming to be an
 * Admin is a browser saying something, not a fact.
 */

const ACTIONS = new Set(["status", "set", "disable", "enable"]);

export async function handler(event) {
  const stop = guard(event, "POST");
  if (stop) return stop;

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "That isn't available just now.", err?.message);
  }

  const caller = await signedInProfile(event);
  if (!caller) return fail(event, 403, "Sign in required.");
  if (!isAdmin(caller.role)) {
    return fail(event, 403, "Only an Admin can manage a customer's sign-in.");
  }

  const rl = await consume(admin, "customer-credentials", caller.user.id, { limit: 60, windowSeconds: 3600 });
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));

  const body = readJson(event);
  if (!body) return fail(event, 400, "Expected a JSON body.");

  const action = str(body.action, 20);
  if (!ACTIONS.has(action)) return fail(event, 400, "Unknown action.");

  const customerId = str(body.customerId, 64);
  if (!customerId) return fail(event, 400, "Which customer?");

  try {
    const { data: customer } = await admin
      .from("customers").select("id").eq("id", customerId).maybeSingle();
    if (!customer) return fail(event, 404, "No such customer.");

    const { data: existing } = await admin
      .from("customer_logins")
      .select("id, user_id, disabled_at, last_login_at, locked_until, created_at")
      .eq("customer_id", customerId)
      .maybeSingle();

    /* ── what is there ────────────────────────────────────────────── */
    if (action === "status") {
      return json(event, 200, { ok: true, login: publicLogin(existing) });
    }

    /* ── off and on again ─────────────────────────────────────────── */
    if (action === "disable" || action === "enable") {
      if (!existing) return fail(event, 404, "This customer has no sign-in yet.");
      const off = action === "disable";
      await admin.from("customer_logins")
        .update({ disabled_at: off ? new Date().toISOString() : null })
        .eq("id", existing.id);
      /* Turning it off must take effect NOW, not whenever the session
         happens to expire. */
      if (off) await revokeAllSessions(admin, existing.id);

      const { data: after } = await admin
        .from("customer_logins")
        .select("id, user_id, disabled_at, last_login_at, locked_until, created_at")
        .eq("id", existing.id).maybeSingle();
      return json(event, 200, { ok: true, login: publicLogin(after) });
    }

    /* ── set: create, rename, reset, or any combination ───────────── */

    const wantUserId = normaliseUserId(str(body.userId, 80));
    const typed = String(body.password ?? "");
    /* An empty password on an existing login means "leave it"; on a new
       one it means "make me one", which is the better default — an
       admin inventing a password is an admin inventing a weak one. */
    const wantPassword = typed || (existing && !body.generate ? "" : suggestPassword());

    if (!existing && !wantUserId) return fail(event, 400, "Choose a user ID for this customer.");

    if (wantUserId) {
      const problem = userIdProblem(wantUserId);
      if (problem) return fail(event, 400, problem);

      /* Unique across every customer. The database enforces it too; this
         is so the answer is a sentence rather than a constraint error. */
      const { data: clash } = await admin
        .from("customer_logins").select("customer_id").eq("user_id", wantUserId).maybeSingle();
      if (clash && clash.customer_id !== customerId) {
        return fail(event, 409, "Another customer already uses that user ID. Pick a different one.");
      }
    }

    if (wantPassword) {
      if (wantPassword.length < MIN_PASSWORD) {
        return fail(event, 400, `A password needs at least ${MIN_PASSWORD} characters.`);
      }
      if (wantPassword.length > MAX_PASSWORD) {
        return fail(event, 400, `A password must be under ${MAX_PASSWORD} characters.`);
      }
    }

    const patch = {};
    if (wantUserId) patch.user_id = wantUserId;
    if (wantPassword) {
      patch.password_hash = await hashPassword(wantPassword);
      /* A new password clears a lockout: the thing the lockout was
         protecting no longer exists. */
      patch.failed_count = 0;
      patch.locked_until = null;
    }

    let loginId = existing?.id ?? "";

    if (existing) {
      if (!Object.keys(patch).length) return fail(event, 400, "Nothing to change.");
      const { error } = await admin.from("customer_logins").update(patch).eq("id", existing.id);
      if (error) throw error;
    } else {
      const { data: made, error } = await admin.from("customer_logins").insert({
        customer_id: customerId,
        user_id: wantUserId,
        password_hash: patch.password_hash,
        created_by: caller.user.id,
      }).select("id").single();
      if (error) throw error;
      loginId = made.id;
    }

    /* See the note at the top: a changed password ends every session. */
    if (wantPassword && loginId) await revokeAllSessions(admin, loginId);

    const { data: after } = await admin
      .from("customer_logins")
      .select("id, user_id, disabled_at, last_login_at, locked_until, created_at")
      .eq("id", loginId).maybeSingle();

    return json(event, 200, {
      ok: true,
      login: publicLogin(after),
      /* ONCE, AND ONLY IF WE MADE IT. A password the admin typed is
         already in their hands and echoing it back only puts it in
         another log. */
      password: typed ? "" : wantPassword,
    });
  } catch (err) {
    console.error("customer-credentials:", err?.message ?? err);
    return fail(event, 500, "That didn't work. Try again in a moment.", err?.message);
  }
}

/** The columns an admin may see. NEVER password_hash. */
function publicLogin(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    disabled: Boolean(row.disabled_at),
    lastLoginAt: row.last_login_at ?? "",
    lockedUntil: row.locked_until ?? "",
    createdAt: row.created_at ?? "",
  };
}
