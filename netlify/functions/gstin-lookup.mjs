import { clientIp, fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { resolveRef } from "../lib/leadRef.mjs";
import { str } from "../lib/validate.mjs";
import { irpAuthenticate, irpConfigured, irpMissing } from "../lib/clearIrp.mjs";
import { lookupGstin } from "../lib/gstinLookup.mjs";

/**
 * Read a GSTIN from the GST register.
 *
 * WHY THIS IS A FUNCTION AND NOT A CALL FROM THE BROWSER. The credentials
 * are TechZoid's own Clear IRP login — a username, a password, a client
 * secret and the company's GSTIN. Those do not go near a browser under any
 * circumstances: they authenticate as the company to a government portal
 * that can also file e-invoices. The browser asks this endpoint; this
 * endpoint holds the credentials. That is the whole arrangement.
 *
 * ── WHO MAY ASK ──────────────────────────────────────────────────────
 *
 * Two kinds of caller, and the second is the one worth being careful
 * about:
 *
 *   signed in   Anyone with a CRM session. They are already trusted with
 *               customer records; a public register is less than that.
 *
 *   a ref link  The public registration form has no session at all. It
 *               carries the salesperson's referral id, which is checked
 *               here against a real one before anything is spent. An
 *               endpoint that looked up GSTINs for anybody who asked
 *               would be TechZoid paying for somebody else's lookup
 *               service — and the portal bills and audits the calls
 *               against TechZoid's own GSTIN.
 *
 * Both are rate limited; the public one per IP, harder.
 *
 * ── WHAT IT REFUSES BEFORE SPENDING A CALL ───────────────────────────
 *
 * A malformed GSTIN, and one whose checksum does not add up. Fifteen
 * characters of arithmetic already know the answer, so asking the register
 * would be a call spent to be told so.
 */

/* A salesperson checks a handful of customers in a sitting. A loop checks
   a thousand. The public limit is tighter because the caller is anonymous:
   a person filling in their own registration form looks one number up,
   possibly twice after a typo. */
const SIGNED_IN_PER_HOUR = 60;
const PUBLIC_PER_HOUR = 8;

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.");

  const admin = adminClient();
  const user = await signedInUser(event);

  /* ── Is it connected? ───────────────────────────────────────────────
     Authenticates and nothing else, so it spends no lookup. Allowed
     through before the rate limit on purpose: an admin diagnosing a
     broken credential must not be locked out by the failures that
     broken credential just caused. Signed-in only — it reports which
     settings are missing by name, which is a map of the server nobody
     anonymous needs. */
  if (str(body.check, 20) === "connection") {
    if (!user) return fail(event, 403, "Sign in required.");
    if (!irpConfigured()) {
      return json(event, 200, {
        ok: false,
        configured: false,
        missing: irpMissing(),
        error: `Not set up yet — ${irpMissing().join(", ")} missing on the server.`,
      });
    }
    const auth = await irpAuthenticate({ force: true });
    return json(event, 200, {
      ok: auth.ok,
      configured: true,
      missing: [],
      /* Never the token, never the session key. That it worked is the
         entire answer. */
      error: auth.ok ? "" : auth.error,
      code: auth.ok ? "" : auth.code,
    });
  }

  const gstin = str(body.gstin, 20).toUpperCase();
  if (!gstin) return fail(event, 400, "Send a GSTIN to look up.");

  let limitKey;
  let limit;
  if (user) {
    limitKey = user.id;
    limit = SIGNED_IN_PER_HOUR;
  } else {
    /* No session: the referral link has to be a real one. An unknown ref
       is refused without the register ever being asked. */
    const refId = str(body.ref, 64);
    const ownerId = refId ? await resolveRef(admin, refId) : null;
    if (!ownerId) return fail(event, 403, "This link is not valid. Ask for a fresh one.");
    limitKey = clientIp(event);
    limit = PUBLIC_PER_HOUR;
  }

  try {
    const rl = await consume(admin, "gstin-lookup", limitKey, { limit, windowSeconds: 3600 });
    if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));
  } catch (err) {
    console.error("rate limit unavailable, allowing:", err?.message ?? err);
  }

  /* Only a signed-in person may force past the 30-day cache. It is the one
     control here that always spends a call. */
  const force = !!user && body.force === true;

  const out = await lookupGstin(gstin, { admin, force });

  if (!out.ok) {
    /* A GSTIN the register does not know, or one that failed the checksum,
       is a 400: the request was answered, and the answer is no. Reserve
       502 for the register itself being unreachable, which is not the
       caller's problem and reads differently on screen. */
    const unreachable = ["timeout", "unreachable", "bad-response", "bad-payload"].includes(out.reason);
    return fail(event, unreachable ? 502 : 400, out.error);
  }

  return json(event, 200, {
    ok: true,
    gstin,
    register: out.payload,
    source: out.source,
    fetchedAt: out.fetchedAt,
    stale: !!out.stale,
    note: out.note ?? "",
  });
}
