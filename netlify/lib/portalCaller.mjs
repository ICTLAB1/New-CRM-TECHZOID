import { resolveToken } from "./portalToken.mjs";
import { resolveSession } from "./customerSession.mjs";

/**
 * Who is asking — a link, or somebody signed in.
 *
 * ── TWO DOORS, ONE ROOM ──────────────────────────────────────────────
 *
 * A customer reaches their account two ways now: the link in a
 * quotation, which has always worked and still does, and a user ID and
 * password. Both end up meaning "this request is for customer X", and
 * everything downstream — which documents may be listed, which may be
 * downloaded, whose name goes on a ticket — depends only on X.
 *
 * SO THE ANSWER IS WORKED OUT IN ONE PLACE. Five portal endpoints ask
 * this question. If each grew its own "or is it a session?" branch,
 * four of them would be right and the fifth would be the bug: the one
 * that checked the session but forgot that a disabled login must stop
 * working immediately, or that accepted an expired one.
 *
 * ── THE SESSION IS PREFERRED WHEN BOTH ARE SENT ──────────────────────
 *
 * A signed-in customer following an old link in their own inbox sends
 * both. The session is the stronger claim — somebody proved they know
 * the password — and it is the one that survives the link expiring.
 */

/**
 * @returns `{ ok: true, customerId, via }` where via is "session" or
 *   "link", or `{ ok: false, reason }`. Never throws for a bad
 *   credential, and never says anything different for "revoked" than
 *   for "never existed".
 */
export async function resolvePortalCaller(admin, { token = "", session = "", purpose = "documents" } = {}) {
  if (session) {
    const found = await resolveSession(admin, session);
    if (found.ok) {
      return { ok: true, customerId: found.customerId, via: "session", sessionId: found.sessionId };
    }
    /* A SESSION THAT FAILED DOES NOT FALL BACK TO THE LINK silently
       when there is no link: the caller is told their sign-in ended so
       the page can send them to sign in again, rather than showing the
       blank "this link isn't valid" a link holder would see. */
    if (!token) return { ok: false, reason: found.reason, via: "session" };
  }

  if (token) {
    const found = await resolveToken(admin, token, purpose);
    if (found.ok) {
      return { ok: true, customerId: found.link.customer_id, via: "link", link: found.link };
    }
    return { ok: false, reason: found.reason, via: "link" };
  }

  return { ok: false, reason: "missing" };
}
