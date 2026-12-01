import { createHash, randomBytes } from "node:crypto";

/**
 * A portal link minted for a customer who is signed in on the company website.
 *
 * WHY THIS BREAKS THE USUAL RULE, AND WHAT IT COSTS. Portal links are normally
 * minted in a salesperson's browser so the secret never sits in a response body
 * or a log (see src/domain/portal/token.ts). Here the customer is already
 * authenticated by the website, and the point is to take them from their account
 * there to the quotation they are looking at here in one click, with nobody
 * copying a link. So the secret is minted on the server and handed once,
 * server-to-server over TLS, to the website, which redirects the browser
 * straight to it.
 *
 * The exposure is narrowed rather than ignored:
 *   · SHORT-LIVED — 24 hours, not 30 days. It is for the click, not for forwarding.
 *   · LABELLED — "Website account (<email>)", so a salesperson reading the link
 *     list on the customer sees where it came from and can revoke it.
 *   · ONLY ASKED FOR BY THE WEBSITE — the request is signed with the shared secret.
 *   · THE SAME NARROW PAGE — it opens exactly what any portal link opens, no more.
 */

export const WEBSITE_LINK_HOURS = 24;

/** 43 URL-safe characters, 256 bits — the format `portalToken.mjs` accepts. */
export function mintPortalToken() {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token, "utf8").digest("hex");
  return { token, hash };
}

export const portalUrlFor = (origin, token) => `${String(origin).replace(/\/+$/, "")}/?portal=${token}`;

export const websiteLinkLabel = (email) => `Website account (${String(email ?? "").trim().slice(0, 120) || "customer"})`;

export const websiteLinkExpiry = (now = Date.now()) =>
  new Date(now + WEBSITE_LINK_HOURS * 3600 * 1000).toISOString();
