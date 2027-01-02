import { clientIp, fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { hashPassword, normaliseUserId, verifyPassword } from "../lib/customerPassword.mjs";
import { revokeSession, startSession } from "../lib/customerSession.mjs";

/**
 * A customer signing in with a user ID and a password.
 *
 * ── ONE MESSAGE FOR EVERY FAILURE ────────────────────────────────────
 *
 * "Those details don't match." is the answer to a user ID that does not
 * exist, a password that is wrong, and an account that has been turned
 * off. Telling them apart would let anybody type company names until
 * the message changed, which is a list of who banks with us — and for a
 * disabled account, telling the holder that their ID is right and only
 * disabled is a hint worth nothing to them and something to an attacker.
 *
 * The one exception is a locked account, which says how long to wait.
 * That is not a leak: you only see it after getting the password wrong
 * repeatedly, so you already knew the ID existed.
 *
 * ── AND ROUGHLY THE SAME TIME ────────────────────────────────────────
 *
 * A missing user ID would otherwise answer in a millisecond while a
 * real one takes the hundred that scrypt costs, and that difference is
 * itself the answer to "does this company have an account". So an
 * unknown ID is hashed against a throwaway anyway. It is wasted work on
 * purpose.
 *
 * ── THE LINKS STILL WORK ─────────────────────────────────────────────
 *
 * This is an additional way in, not a replacement. portal_tokens is
 * untouched; a link in a quotation opens the portal exactly as before.
 */

/* Deliberately mean, and counted two ways. Per IP stops somebody
   working through a password list against one account; per user ID
   stops a botnet spreading the same attack over many addresses. */
const PER_IP_HOUR = 20;
const PER_ID_HOUR = 10;

/** Wrong passwords before the account stops answering for a while. */
const LOCK_AFTER = 8;
const LOCK_MINUTES = 15;

/** What a wrong ID is hashed against, so the timing matches a real one. */
const DECOY = "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const NO_MATCH = "Those details don't match. Check the user ID and password, or ask us to reset them.";

export async function handler(event) {
  const stop = guard(event, "POST", "POST, OPTIONS");
  if (stop) return stop;

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Signing in isn't available just now.", err?.message, "POST, OPTIONS");
  }

  const body = readJson(event);
  if (!body) return fail(event, 400, "Expected a JSON body.", null, "POST, OPTIONS");

  /* ── signing out ──────────────────────────────────────────────────── */
  if (str(body.action, 20) === "signout") {
    await revokeSession(admin, str(body.session, 200));
    /* ALWAYS ok. A sign-out that reports "no such session" tells the
       caller something, and there is nothing a user can do about it
       anyway — they wanted to be signed out and they are. */
    return json(event, 200, { ok: true }, "POST, OPTIONS");
  }

  const userId = normaliseUserId(str(body.userId, 80));
  const password = String(body.password ?? "");
  if (!userId || !password) {
    return fail(event, 400, "Enter your user ID and password.", null, "POST, OPTIONS");
  }

  const byIp = await consume(admin, "customer-login", clientIp(event), { limit: PER_IP_HOUR, windowSeconds: 3600 });
  if (!byIp.allowed) return fail(event, 429, tooManyMessage(byIp.retryAfterSeconds), null, "POST, OPTIONS");

  const byId = await consume(admin, "customer-login-id", userId, { limit: PER_ID_HOUR, windowSeconds: 3600 });
  if (!byId.allowed) return fail(event, 429, tooManyMessage(byId.retryAfterSeconds), null, "POST, OPTIONS");

  try {
    const { data: login } = await admin
      .from("customer_logins")
      .select("id, customer_id, password_hash, disabled_at, failed_count, locked_until")
      .eq("user_id", userId)
      .maybeSingle();

    /* See the note on timing. The answer is already decided; the work
       is done so that it takes as long to say it. */
    if (!login || login.disabled_at) {
      await verifyPassword(password, DECOY);
      return fail(event, 401, NO_MATCH, null, "POST, OPTIONS");
    }

    if (login.locked_until && new Date(login.locked_until).getTime() > Date.now()) {
      const mins = Math.max(1, Math.ceil((new Date(login.locked_until).getTime() - Date.now()) / 60000));
      return fail(
        event, 429,
        `Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? "" : "s"}, or ask us to reset it.`,
        null, "POST, OPTIONS",
      );
    }

    const { ok, needsRehash } = await verifyPassword(password, login.password_hash);

    if (!ok) {
      const failed = (login.failed_count ?? 0) + 1;
      await admin.from("customer_logins").update({
        failed_count: failed,
        locked_until: failed >= LOCK_AFTER
          ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString()
          : null,
      }).eq("id", login.id);
      return fail(event, 401, NO_MATCH, null, "POST, OPTIONS");
    }

    /* ── in ───────────────────────────────────────────────────────── */

    const patch = {
      failed_count: 0,
      locked_until: null,
      last_login_at: new Date().toISOString(),
    };

    /* The cost was raised since this password was set. Rehash it now,
       while the plaintext is in hand — the only moment it ever can be.
       Never allowed to fail the sign-in: a customer with a correctly
       typed password gets in whatever the upgrade does. */
    if (needsRehash) {
      try {
        patch.password_hash = await hashPassword(password);
      } catch (err) {
        console.error("customer-login: could not rehash —", err?.message ?? err);
      }
    }
    await admin.from("customer_logins").update(patch).eq("id", login.id);

    const session = await startSession(admin, login.id, event.headers?.["user-agent"] ?? "");

    /* The customer's own name back, so the page can greet them without
       a second request. NOTHING ELSE: the portal asks for its own data
       with this session, through the function that already decides what
       a customer may see. */
    const { data: customer } = await admin
      .from("customers").select("data").eq("id", login.customer_id).maybeSingle();

    return json(event, 200, {
      ok: true,
      session: session.token,
      expiresAt: session.expiresAt,
      company: String(customer?.data?.company ?? "").trim(),
    }, "POST, OPTIONS");
  } catch (err) {
    console.error("customer-login:", err?.message ?? err);
    return fail(event, 500, "Signing in isn't available just now.", err?.message, "POST, OPTIONS");
  }
}
