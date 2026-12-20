
import { withWorkspaceParam } from "../../api/lib/saas/context.mjs";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A link Meta can fetch the invoice PDF from, for a while.
 *
 * ── WHY A LINK AT ALL ────────────────────────────────────────────────
 *
 * The WhatsApp template's header is a DOCUMENT, and Meta downloads it
 * from `header.link` on its own servers, minutes or hours after the send
 * is accepted. So the URL must be public, must return application/pdf,
 * must need no login, and must still work tomorrow.
 *
 * ── WHY NOT A LONG-LIVED STORAGE LINK ────────────────────────────────
 *
 * A 24-hour SAS is a storage credential in a query string: it cannot be
 * withdrawn, it names the storage account, and anyone it reaches can use
 * it until it lapses. This is a token of our own instead — it says only
 * "this bill, until this moment", it is checked by code we own, and
 * rotating JWT_SECRET revokes every one of them at once. The storage
 * credential stays where it was: five minutes, server-side, never sent
 * anywhere.
 *
 * ── AND IT IS NOT A PERMANENT PUBLIC URL ─────────────────────────────
 *
 * It expires. Two days, which covers Meta's retries and a customer who
 * opens the message the next morning, and no longer: a tax invoice is
 * not something to leave readable at a guessable address for good.
 */

/** Long enough for Meta's retries and a customer's next morning. */
export const LINK_SECONDS = 48 * 60 * 60;

/**
 * A key of its own, derived from the server's signing secret.
 *
 * DOMAIN-SEPARATED on purpose. A token minted here must not be usable
 * anywhere JWT_SECRET is trusted, and a stolen one must not be a step
 * towards forging a session. The label is what guarantees that: the two
 * keys share a secret but neither can produce the other's signatures.
 */
function keyFrom(env) {
  const secret = String(env?.JWT_SECRET ?? "").trim();
  if (!secret) return null;
  return createHmac("sha256", secret).update("invoice-pdf-link.v1").digest();
}

const b64url = (buf) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const unb64url = (text) =>
  Buffer.from(String(text).replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Mint a token for one bill.
 *
 * Returns "" when there is no secret to sign with, so a caller refuses
 * with a reason rather than sending Meta a link that cannot be verified.
 */
export function mintInvoiceToken(billId, env = process.env, now = Date.now()) {
  const key = keyFrom(env);
  const id = String(billId ?? "").trim();
  if (!key || !id) return "";

  const payload = b64url(JSON.stringify({ b: id, e: Math.floor(now / 1000) + LINK_SECONDS }));
  const mac = b64url(createHmac("sha256", key).update(payload).digest());
  return `${payload}.${mac}`;
}

/**
 * Which bill a token names, or null.
 *
 * THE SIGNATURE IS CHECKED BEFORE THE PAYLOAD IS BELIEVED, and compared
 * in constant time: a comparison that returns early leaks, one byte at a
 * time, what the right signature would have been.
 */
export function readInvoiceToken(token, env = process.env, now = Date.now()) {
  const key = keyFrom(env);
  if (!key) return null;

  const parts = String(token ?? "").split(".");
  if (parts.length !== 2) return null;
  const [payload, mac] = parts;
  if (!payload || !mac) return null;

  let given;
  let wanted;
  try {
    given = unb64url(mac);
    wanted = createHmac("sha256", key).update(payload).digest();
  } catch {
    return null;
  }
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;

  let claim;
  try {
    claim = JSON.parse(unb64url(payload).toString("utf8"));
  } catch {
    return null;
  }

  const billId = String(claim?.b ?? "");
  const expires = Number(claim?.e);
  if (!billId || !Number.isFinite(expires)) return null;
  if (Math.floor(now / 1000) >= expires) return null;

  return { billId, expires };
}

/**
 * The public address of a token.
 *
 * Built from the site's own URL, never from anything in the request: a
 * link assembled out of a Host header is a link an attacker chooses, and
 * this one is handed to Meta to fetch.
 */
export function invoiceLinkFor(token, env = process.env) {
  const base = String(env?.CRM_PUBLIC_URL ?? env?.APP_URL ?? env?.URL ?? "").trim().replace(/\/+$/, "");
  if (!base || !token) return "";
  if (!/^https:\/\//i.test(base)) return "";
  return withWorkspaceParam(`${base}/api/invoice-pdf?t=${encodeURIComponent(token)}`);
}
