import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A public link to one parked WhatsApp header document.
 *
 * ── WHO THE LINK IS FOR ──────────────────────────────────────────────
 *
 * Not a person. The relay takes a document header as { link, filename },
 * and META fetches that URL from its own servers after the send is
 * accepted — minutes later, sometimes hours, with no cookie and no
 * sign-in. So the endpoint is public and the token in the query string
 * is the whole of its authority.
 *
 * ── WHY IT IS NOT THE INVOICE'S TOKEN ────────────────────────────────
 *
 * invoicePdfLink.mjs names a BILL, and /api/invoice-pdf looks up the
 * file filed against that bill. This names a ROW IN wa_documents, which
 * is a parked copy of bytes rendered in somebody's browser. They are
 * different things behind different endpoints, and a token for one must
 * not be usable at the other.
 *
 * DOMAIN-SEPARATED, exactly as that module is, and for the same reason:
 * the label below means a token minted here cannot be used anywhere
 * JWT_SECRET is trusted, and a stolen one is not a step towards forging
 * a session. The two keys share a secret and neither can produce the
 * other's signatures.
 */

/** Matches the row's own expiry in 090_wa_documents.sql. Long enough for
 *  Meta's retries; short enough that the parked copy is rubbish soon. */
export const LINK_SECONDS = 48 * 60 * 60;

function keyFrom(env) {
  const secret = String(env?.JWT_SECRET ?? "").trim();
  if (!secret) return null;
  return createHmac("sha256", secret).update("wa-document-link.v1").digest();
}

const b64url = (buf) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const unb64url = (text) =>
  Buffer.from(String(text).replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Mint a token for one parked document.
 *
 * Returns "" when there is no secret to sign with, so a caller refuses
 * the send with a reason rather than handing Meta a link that can never
 * be verified — which arrives as a message about a PDF that is not
 * there.
 */
export function mintDocToken(docId, env = process.env, now = Date.now()) {
  const key = keyFrom(env);
  const id = String(docId ?? "").trim();
  if (!key || !id) return "";

  const payload = b64url(JSON.stringify({ d: id, e: Math.floor(now / 1000) + LINK_SECONDS }));
  const mac = b64url(createHmac("sha256", key).update(payload).digest());
  return `${payload}.${mac}`;
}

/**
 * Which document a token names, or null.
 *
 * THE SIGNATURE IS CHECKED BEFORE THE PAYLOAD IS BELIEVED, and compared
 * in constant time: a comparison that returns early leaks, one byte at
 * a time, what the right signature would have been.
 */
export function readDocToken(token, env = process.env, now = Date.now()) {
  const key = keyFrom(env);
  if (!key) return null;

  const [payload, mac] = String(token ?? "").split(".");
  if (!payload || !mac) return null;

  let given;
  let want;
  try {
    given = unb64url(mac);
    want = createHmac("sha256", key).update(payload).digest();
  } catch {
    return null;
  }
  if (given.length !== want.length) return null;
  if (!timingSafeEqual(given, want)) return null;

  let claim;
  try {
    claim = JSON.parse(unb64url(payload).toString("utf8"));
  } catch {
    return null;
  }

  const docId = String(claim?.d ?? "").trim();
  const expires = Number(claim?.e);
  if (!docId || !Number.isFinite(expires)) return null;
  if (Math.floor(now / 1000) >= expires) return null;

  return { docId, expires };
}

/**
 * The absolute https URL Meta will fetch, or "".
 *
 * IT MUST BE HTTPS AND IT MUST BE PUBLIC. Meta refuses anything else,
 * and a link behind a sign-in is the commonest document-template
 * failure there is (131053). A localhost base returns "" rather than a
 * link that only works on the developer's machine.
 */
export function docLinkFor(token, env = process.env) {
  const base = String(env?.CRM_PUBLIC_URL ?? env?.APP_URL ?? env?.URL ?? "").trim().replace(/\/+$/, "");
  if (!base || !token) return "";
  if (!/^https:\/\//i.test(base)) return "";
  return `${base}/api/wa-doc?t=${encodeURIComponent(token)}`;
}
