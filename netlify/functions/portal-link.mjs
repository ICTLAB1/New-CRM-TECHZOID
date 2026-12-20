import { clientIp, fail, guard, json } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { verifySignature } from "../lib/webhookSign.mjs";
import { looksLikeToken } from "../lib/portalToken.mjs";
import { withWorkspaceParam } from "../../api/lib/saas/context.mjs";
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

/**
 * The public https origin a portal link is built on, or "" when it is not
 * configured. Exported so the rule can be tested without standing up the
 * whole handler, which needs a database, a signature and a rate limiter
 * before it ever reaches this line.
 */
export function publicOrigin(env = process.env) {
  const origin = String(env.CRM_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  return /^https:\/\/[^/\s]+$/i.test(origin) ? origin : "";
}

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

    /* THE LINK'S ADDRESS IS CONFIGURED, NOT INFERRED.
     *
     * On Netlify this read `process.env.URL`, which that host sets itself,
     * and fell back to the request's own Host header. Neither survives the
     * move to Azure: `URL` is not set here at all, and the Host header is
     * whatever the caller addressed the Function App by — so a link built
     * from it can carry the raw *.azurewebsites.net name into a customer's
     * inbox, or any hostname a caller cares to send.
     *
     * A portal link is a bearer credential that gets emailed to a customer.
     * Guessing its address from a request is how one ends up pointing at a
     * host nobody meant to publish. So it is an app setting, and a missing
     * or non-https one is a refusal rather than a guess — the same
     * "Not available just now." every other refusal here gives, with the
     * reason in the log where only we can read it. */
    const origin = publicOrigin();
    if (!origin) {
      return fail(
        event, 500, "Not available just now.",
        "CRM_PUBLIC_URL is not set to an https origin",
        "POST, OPTIONS",
      );
    }

    return json(event, 200, { url: withWorkspaceParam(portalUrlFor(origin, token)) }, "POST, OPTIONS");
  } catch (err) {
    return fail(event, 500, "Not available just now.", err?.message, "POST, OPTIONS");
  }
}
