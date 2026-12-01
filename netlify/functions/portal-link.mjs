import { clientIp, fail, guard, json } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { verifySignature } from "../lib/webhookSign.mjs";
import { looksLikeToken } from "../lib/portalToken.mjs";
import { mintPortalToken, portalUrlFor, websiteLinkExpiry, websiteLinkLabel } from "../lib/websitePortal.mjs";

/**
 * Gives the company website a portal link for one quotation, on a customer's
 * behalf.
 *
 * SIGNED, NOT SIGNED-IN. The caller is the website's server, not a person, so
 * what authenticates it is the same `x-techzoid-signature` HMAC that guards
 * every other delivery between the two systems, over the exact body. The website
 * has already decided the customer may see this quotation (it is in their
 * account); this function trusts that decision no further than it has to:
 * the quotation must exist, belong to a customer, and be one a customer may see
 * (never a draft — the same rule the portal itself applies).
 *
 * Every refusal is the same answer, so a caller learns nothing from which check
 * failed. See ../lib/websitePortal.mjs for what is different about this link.
 */

const REFUSED = "Not available.";

export async function handler(event) {
  const stop = guard(event, "POST", "POST, OPTIONS");
  if (stop) return stop;

  const raw = event.body || "";
  if (raw.length > 4000) return fail(event, 413, REFUSED, null, "POST, OPTIONS");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Not configured.", err?.message, "POST, OPTIONS");
  }

  const { data: secretRow } = await admin.from("webhook_secrets").select("secret").eq("id", "inbound").maybeSingle();
  const header = event.headers?.["x-techzoid-signature"] || event.headers?.["X-Techzoid-Signature"] || "";
  const verdict = verifySignature(raw, header, secretRow?.secret ?? "");
  if (!verdict.ok) {
    console.warn("portal-link refused:", verdict.reason);
    return fail(event, verdict.reason === "unconfigured" ? 500 : 401, REFUSED, null, "POST, OPTIONS");
  }

  const rl = await consume(admin, "portal-link", clientIp(event));
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds), null, "POST, OPTIONS");

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(event, 400, REFUSED, null, "POST, OPTIONS");
  }
  const quoteId = str(body?.crmQuoteId, 64);
  const email = str(body?.email, 200);
  if (!quoteId) return fail(event, 400, REFUSED, null, "POST, OPTIONS");

  try {
    const { data: quote } = await admin.from("quotes").select("id, customer_id, data").eq("id", quoteId).maybeSingle();
    const status = String(quote?.data?.status ?? "").trim().toLowerCase();
    const visible = ["sent", "accepted", "rejected", "expired"].includes(status);
    if (!quote?.customer_id || !visible) return fail(event, 404, REFUSED, null, "POST, OPTIONS");

    const { token, hash } = mintPortalToken();
    if (!looksLikeToken(token)) return fail(event, 500, "Not available just now.", "minted a token that fails its own check", "POST, OPTIONS");

    const { error } = await admin.from("portal_tokens").insert({
      customer_id: quote.customer_id,
      token_hash: hash,
      label: websiteLinkLabel(email),
      expires_at: websiteLinkExpiry(),
    });
    if (error) return fail(event, 500, "Not available just now.", error.message, "POST, OPTIONS");

    const origin = process.env.URL || (event.headers?.host ? `https://${event.headers.host}` : "");
    if (!origin) return fail(event, 500, "Not available just now.", "no origin to build a link from", "POST, OPTIONS");

    return json(event, 200, { url: portalUrlFor(origin, token) }, "POST, OPTIONS");
  } catch (err) {
    return fail(event, 500, "Not available just now.", err?.message, "POST, OPTIONS");
  }
}
