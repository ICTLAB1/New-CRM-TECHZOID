/**
 * The partner and certification strip at the foot of a customer email.
 *
 * ── WHY THIS FILE EXISTS ─────────────────────────────────────────────
 *
 * The strip was only ever on mail built in the BROWSER — quotations,
 * follow-ups, lead shares, the profile mailshot — because that is where
 * `buildCompanyIdentity` runs and it is `buildCompanyIdentity` that
 * resolves the artwork. Mail built on the SERVER, which is every renewal
 * reminder and every payment reminder, carried no strip at all.
 *
 * Nobody noticed because each kind of mail looks right on its own. Put a
 * quotation and a renewal reminder side by side and they are from two
 * different companies: one signs off with the partner badges, the other
 * stops at the address.
 *
 * ── THE SERVER'S COPY ────────────────────────────────────────────────
 *
 * Its twin is the SIGNATURE_IMAGE_* constants in
 * src/domain/integrations/emailIdentity.ts. The two sides do not import
 * each other — the same reason `escapeHtml` and the review invitation each
 * exist twice — so partnerStrip.test.ts imports both and fails if the path,
 * the alt text or the width drift apart.
 */

import { isSaas } from "../../api/lib/saas/context.mjs";
import { publicOrigin } from "../functions/portal-link.mjs";

export const SIGNATURE_IMAGE_PATH = "/brand/email-signature.png";
export const SIGNATURE_IMAGE_ALT = "TechZoid Technologies — partner and certification badges";
export const SIGNATURE_IMAGE_WIDTH = 600;

/* An https address with nothing in it that could break out of the `src="..."`
   it is about to be written into. The same shape `reviewHref` accepts, and
   for the same reason: a whitelist, because this goes into mail to
   customers and a bare "starts with https://" test passes a URL with a
   quote in the middle of it. */
const HTTPS_URL = /^https:\/\/[^\s"'<>]+$/i;

/**
 * Where this company's strip is served from, or "" for no strip.
 *
 * ABSOLUTE OR NOTHING. A mail client has no page to resolve a path
 * against, so "/brand/email-signature.png" in an email is not a picture,
 * it is a grey box with a question mark where the badges should be — on
 * the largest image in the message. The browser side learned this the
 * hard way and guards the same way; see the note on `src` in
 * emailIdentity.ts.
 *
 * `signatureImage` set to "" on the company settings row switches the
 * strip off. Left unset, the hosted file is used.
 */
export function partnerStripUrl(company = {}, env = process.env) {
  const configured = String(company.signatureImage ?? "").trim();
  /* The hosted strip is TechZoid's partner badges: never a customer's default. */
  const chosen = configured || (company.signatureImage === undefined && !isSaas() ? SIGNATURE_IMAGE_PATH : "");
  if (!chosen) return "";

  if (HTTPS_URL.test(chosen)) return chosen;

  /* ONLY SOMETHING WITHOUT A SCHEME GETS THE ORIGIN PUT IN FRONT OF IT.
     This used to glue the origin onto anything that was not already https,
     so a company that had entered "http://cdn.example/s.png" got
     "https://crm.example.com/http://cdn.example/s.png" — which passes an
     https check and is not a picture. A value that names a scheme we will
     not serve is refused, not repaired. */
  if (/^[a-z][a-z0-9+.-]*:/i.test(chosen)) return "";

  const origin = publicOrigin(env);
  if (!origin) return "";
  const resolved = `${origin}${chosen.startsWith("/") ? "" : "/"}${chosen}`;
  return HTTPS_URL.test(resolved) ? resolved : "";
}

/**
 * The strip as one image row, or "" when there is nothing to show.
 *
 * `max-width:100%` is what stops it forcing a phone's mail app into a
 * sideways scroll, and the alt text is what Outlook shows, because Outlook
 * blocks pictures by default.
 */
export function partnerStripHtml(url, escape, alt = SIGNATURE_IMAGE_ALT) {
  const src = String(url ?? "").trim();
  if (!HTTPS_URL.test(src)) return "";
  return (
    `<img src="${escape(src)}" alt="${escape(alt)}" width="${SIGNATURE_IMAGE_WIDTH}" `
    + `style="display:block;width:100%;max-width:${SIGNATURE_IMAGE_WIDTH}px;height:auto;border:0;" />`
  );
}
