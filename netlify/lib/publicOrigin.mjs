/**
 * The public https origin every link this CRM emails is built on.
 *
 * ── ONE RULE, BECAUSE THERE WERE TWO ─────────────────────────────────
 *
 * Both the customer portal and the supplier's quoting page build a link
 * from CRM_PUBLIC_URL, and each had its own copy of this check. They
 * disagreed: one accepted "https://host?x=1" and the other did not. A
 * link built on that becomes "https://host?x=1/portal/<token>", which
 * puts a secret in a path under a query string and reaches nothing — so
 * whether the link worked depended on which endpoint had made it.
 *
 * HOST AND PORT ONLY, and nothing else. No path, no query, no fragment,
 * no credentials before the host. The token is appended to this, so
 * anything that can end the host early can change what the token is
 * attached to.
 *
 * Not http, ever. These links carry a secret that lets a stranger read
 * an invoice or put prices on a requirement.
 *
 * "" MEANS NOT CONFIGURED, and every caller must treat it as "no link
 * could be built" rather than falling back to a guess. A notice that
 * goes out with the wrong address is worse than one that says plainly
 * it has no address.
 */

const HOST_ONLY = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i;

export function publicOrigin(env = process.env) {
  const origin = String(env.CRM_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  return HOST_ONLY.test(origin) ? origin : "";
}
