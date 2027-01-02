import { randomBytes } from "node:crypto";

import { hashToken } from "./portalToken.mjs";

/**
 * The thing a signed-in customer's browser holds.
 *
 * NOT THE PASSWORD. A browser that kept the password would have to send
 * it on every request, which means it sits in memory, in any crash
 * report, and one XSS away from being read. A session is a bearer
 * secret that can be revoked on its own, expires by itself, and tells
 * an attacker who steals it nothing about the password behind it.
 *
 * STORED AS A HASH, for the reason portal_tokens are: a copy of the
 * database must not be a set of live sessions. hashToken is reused
 * rather than written again — one definition of "the hash of a secret"
 * across this codebase.
 *
 * 32 BYTES, not the 16 the portal link uses. That link was shortened
 * because a human has to read it off a screen; nobody ever reads a
 * session token, it lives in storage and travels in a header, so there
 * is no reason not to take the wider margin.
 */

/** How long a sign-in lasts before the password is asked for again. */
export const SESSION_DAYS = 14;

/**
 * Describe the browser coarsely, for the "signed in on" line.
 *
 * NEVER THE FULL USER AGENT. That string is a fingerprint — version
 * numbers, build identifiers, sometimes the device model — and storing
 * it against a customer is collecting something nobody asked for and
 * nobody needs. A word is enough to recognise your own session.
 */
export function describeAgent(ua) {
  const s = String(ua ?? "");
  const os = /Windows/i.test(s) ? "Windows"
    : /iPhone|iPad/i.test(s) ? "iOS"
      : /Android/i.test(s) ? "Android"
        : /Mac OS X|Macintosh/i.test(s) ? "Mac"
          : /Linux/i.test(s) ? "Linux" : "";
  const browser = /Edg\//i.test(s) ? "Edge"
    : /OPR\//i.test(s) ? "Opera"
      : /Chrome\//i.test(s) ? "Chrome"
        : /Safari\//i.test(s) ? "Safari"
          : /Firefox\//i.test(s) ? "Firefox" : "";
  return [browser, os].filter(Boolean).join(" on ") || "a browser";
}

/**
 * Open a session for a login that has just proved itself.
 *
 * @returns `{ token, expiresAt }` — the token is returned ONCE and never
 *   again, because only its hash is kept.
 */
export async function startSession(admin, loginId, userAgent = "") {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();

  const { error } = await admin.from("customer_sessions").insert({
    login_id: loginId,
    token_hash: hashToken(token),
    expires_at: expiresAt,
    user_agent: describeAgent(userAgent),
  });
  if (error) throw error;

  return { token, expiresAt };
}

/** The shape a session token must have before the database is asked. */
const SESSION_RE = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * Who is this session, and may it be used?
 *
 * Returns `{ ok: false, reason }` for every rejection and never a
 * different answer for "no such session" than for "revoked" — a caller
 * probing tokens must not be able to tell them apart.
 */
export async function resolveSession(admin, token) {
  if (!SESSION_RE.test(String(token ?? ""))) return { ok: false, reason: "malformed" };

  const { data, error } = await admin
    .from("customer_sessions")
    .select("id, login_id, expires_at, revoked_at, customer_logins!inner(id, customer_id, disabled_at)")
    .eq("token_hash", hashToken(token))
    .maybeSingle();

  if (error || !data) return { ok: false, reason: "unknown" };
  if (data.revoked_at) return { ok: false, reason: "unknown" };
  if (new Date(data.expires_at).getTime() <= Date.now()) return { ok: false, reason: "expired" };
  

  /* A LOGIN TURNED OFF ENDS ITS SESSIONS AT ONCE. Otherwise disabling a
     customer would leave anybody already signed in with up to a
     fortnight of continued access — which is not what "disabled"
     means to the admin who pressed it. */
  const login = data.customer_logins;
  if (!login || login.disabled_at) return { ok: false, reason: "unknown" };

  /* Best effort: a failed touch must not fail the request. */
  void admin.from("customer_sessions")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", data.id)
    .then(() => {}, () => {});

  return { ok: true, sessionId: data.id, loginId: login.id, customerId: login.customer_id };
}

/** End one session — signing out. */
export async function revokeSession(admin, token) {
  if (!SESSION_RE.test(String(token ?? ""))) return;
  await admin
    .from("customer_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hash", hashToken(token))
    .is("revoked_at", null);
}

/**
 * End every session for a login.
 *
 * Called when an admin resets the password or disables the account. A
 * password reset that left existing sessions alive would not actually
 * lock anybody out, which is the one thing a reset is for.
 */
export async function revokeAllSessions(admin, loginId) {
  await admin
    .from("customer_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("login_id", loginId)
    .is("revoked_at", null);
}
