import { randomBytes } from "node:crypto";

import { hashToken, looksLikeToken } from "./portalToken.mjs";
import { publicOrigin } from "./publicOrigin.mjs";

/**
 * Open a customer's portal account and return the link to it.
 *
 * ── ONE MINTING, TWO CALLERS ─────────────────────────────────────────
 *
 * The registration form opens an account when somebody registers. A
 * quotation email carries a link to the same account, so the customer can
 * read the document on a page of ours rather than only as a file in their
 * inbox — asked for as "include a secure link instead of only an
 * attachment".
 *
 * Both mint the same kind of token against the same table with the same
 * expiry, and two copies of that would drift: one would grow a check the
 * other never got, or a longer life, or a different purpose. So it is
 * written once.
 *
 * ── WHY A NEW TOKEN EACH TIME, RATHER THAN REUSING ONE ───────────────
 *
 * The secret is not recoverable. Only its SHA-256 is stored — deliberately,
 * so that a copy of the database is not a set of working links — which
 * means "find this customer's existing link and use it again" is a
 * question nothing can answer. A fresh one per send is the only option,
 * and it is also the safer one: each link can be withdrawn on its own
 * from the customer's panel without cutting off the others.
 *
 * ── AND IT NEVER FAILS THE THING IT IS ATTACHED TO ───────────────────
 *
 * Returns "" rather than throwing. A registration must not fail because a
 * link could not be minted, and neither must a quotation. The caller sends
 * what it was going to send, minus the link.
 */

/**
 * How long a link lasts.
 *
 * Matches the CRM's own default for portal links (DEFAULT_PORTAL_DAYS in
 * src/domain/portal/token.ts), so a link from the registration form, one
 * on a quotation and one a salesperson issues by hand all behave the same.
 */
export const ACCOUNT_LINK_DAYS = 30;

/**
 * @param admin       service-role client
 * @param customerId  whose account
 * @param createdBy   the profile id to record as the issuer
 * @param label       what the customer panel shows beside the link
 * @returns `{ url, days }` — url is "" when no account could be opened
 */
export async function openAccount(admin, { customerId, createdBy, label = "" } = {}) {
  const customer = String(customerId ?? "").trim();
  if (!customer || !createdBy) return { url: "", days: 0 };

  /* THE ADDRESS IS CONFIGURED, NOT INFERRED. With no CRM_PUBLIC_URL the
     link would be a bare "/p/<token>" — a relative path that resolves
     against whatever page happens to be open, which in an email is
     nothing at all. Better no link than a live credential spent on one
     that goes nowhere. */
  const origin = publicOrigin();
  if (!origin) return { url: "", days: 0 };

  try {
    /* 16 bytes, 22 characters. See the note on TOKEN_BYTES in
       src/domain/portal/token.ts for why this is short and why that
       is safe. The two minters must agree or links differ by origin. */
    const token = randomBytes(16).toString("base64url");
    /* The same check the portal applies before it asks the database about
       a token. A mint that cannot satisfy it would store a hash nothing
       can ever match — a link born dead. */
    if (!looksLikeToken(token)) throw new Error("minted a token that fails its own check");

    /* NO company_id. portal_tokens has no such column; it is reached
       through its customer, which has one. */
    const { error } = await admin.from("portal_tokens").insert({
      customer_id: customer,
      token_hash: hashToken(token),
      label: String(label ?? "").trim().slice(0, 120),
      expires_at: new Date(Date.now() + ACCOUNT_LINK_DAYS * 86400000).toISOString(),
      created_by: createdBy,
      /* The account view — their documents and everything around them.
         NOT "onboarding", which is the Microsoft tenant form and another
         page entirely. The database pins this at issue, so a link cannot
         quietly change meaning later. */
      purpose: "documents",
    });
    if (error) throw error;

    return { url: `${origin}/p/${token}`, days: ACCOUNT_LINK_DAYS };
  } catch (err) {
    /* Logged, never raised. See the note at the top. */
    console.error("openAccount: could not open the account —", err?.message ?? err);
    return { url: "", days: 0 };
  }
}
