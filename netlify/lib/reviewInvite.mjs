/**
 * The invitation to leave a Google review, at the foot of a customer email.
 *
 * THE SERVER'S COPY. Its twin is src/domain/integrations/reviewInvite.ts,
 * because mail is built on both sides and the two do not import each other
 * — the same reason `escapeHtml` exists twice. The link and the wording are
 * held in step by a test that imports both files and compares them, so a
 * change here that is not made there fails the build rather than going out
 * as two different asks to the same customer.
 *
 * Why the stars are text, and what this deliberately does not say, are
 * explained in that file.
 */

import { publicOrigin } from "../functions/portal-link.mjs";
import { isSaas } from "../../api/lib/saas/context.mjs";

export const REVIEW_URL = "https://g.page/r/CabWioL1kTckEBM/review";

export const REVIEW_HEADING = "How did we do?";
export const REVIEW_LINE =
  "If we got this right, a line on Google helps the next company find us — it takes a minute.";
export const REVIEW_BUTTON = "Review us on Google";

const STARS = "★★★★★";

/**
 * TechZoid's "Leave us a Google review" badge, served from the CRM's site.
 *
 * SUPPLIED, NOT DRAWN. It carries Google's own mark; see the rule in
 * public/brand/README.md. Nothing here generates or approximates it.
 */
export const REVIEW_BADGE_PATH = "/brand/google-review.png";

/** An https address with nothing in it that could break out of `src="…"`. */
const HTTPS_URL = /^https:\/\/[^\s"'<>]+$/i;

/** An https link, or nothing. */
export function reviewHref(url) {
  const v = String(url ?? "").trim();
  if (!v) return "";
  return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : "";
}

/**
 * Which link this company's mail should carry, from its settings.
 *
 * OFF IS A DECISION SOMEBODY MAKES. `reviewInvite: false` turns it off;
 * anything else leaves it on, with the company's own `reviewUrl` when one
 * is set and the built-in link otherwise.
 */
export function reviewUrlFor(settings = {}) {
  if (settings.reviewInvite === false) return "";
  return reviewHref(settings.reviewUrl) || (isSaas() ? "" : REVIEW_URL);
}

/**
 * Where the badge is served from, absolute, or "" when the site's public
 * address is not configured — in which case the strip falls back to the
 * text stars rather than printing a broken image.
 *
 * Server-side only, like `reviewUrlFor` above: the browser resolves its own
 * brand URLs in emailIdentity.ts, which is where its origin lives.
 */
export function reviewBadgeUrl(env = process.env) {
  const origin = publicOrigin(env);
  return origin ? `${origin}${REVIEW_BADGE_PATH}` : "";
}

/**
 * The strip, as an email-safe table.
 *
 * @param url     where the button goes; "" leaves the strip out.
 * @param palette the surrounding email's colours.
 * @param escape  that renderer's own HTML escaper.
 */
export function reviewInviteHtml(url, palette, escape, badgeUrl) {
  const href = reviewHref(url);
  if (!href) return "";
  const { accent, ink, muted, rule, tint } = palette;

  /* THE BADGE, AND THE STARS AS ITS ALT TEXT.
     Outlook blocks pictures by default, which is the whole reason the stars
     were text in the first place. Putting them in `alt` keeps that: a
     reader with images off still gets ★★★★★ where the badge would be,
     rather than a gap or a filename. With no absolute address to serve it
     from, the text stars are used as before — a relative src in an email
     resolves against nothing. */
  const badge = HTTPS_URL.test(String(badgeUrl ?? "").trim())
    ? `<img src="${escape(String(badgeUrl).trim())}" alt="${escape(STARS)}" width="170"
             style="border:0;max-width:60%;height:auto;" />`
    : `<div style="font-size:22px;line-height:1;letter-spacing:3px;color:#f0a500;">${STARS}</div>`;

  /* THE STRIP GOES WHITE BEHIND THE BADGE.
     The badge is a flattened PNG on white, and on the strip's usual tint
     it read as a pale rectangle pasted onto a cream card — the one element
     whose whole job is to look deliberate.

     White here rather than a transparent badge: the artwork has black
     words in it, and transparent would put those on near-black in a
     dark-mode client, which is not a worse box, it is no badge at all.
     The strip keeps its border, so it is still a panel. */
  const panel = badge.startsWith("<img") ? "#ffffff" : tint;

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
     style="border:1px solid ${rule};border-radius:10px;background:${panel};margin:22px 0 20px;">
  <tr>
    <td style="padding:18px 20px;text-align:center;">
      ${badge}
      <div style="margin-top:10px;font-size:15px;font-weight:700;color:${ink};">${escape(REVIEW_HEADING)}</div>
      <div style="margin-top:6px;font-size:13px;line-height:1.6;color:${muted};">${escape(REVIEW_LINE)}</div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:14px auto 0;">
        <tr>
          <td bgcolor="${accent}" align="center"
              style="background:${accent};border-radius:6px;padding:11px 22px;">
            <a href="${escape(href)}" target="_blank" rel="noopener"
               style="display:block;font-family:Arial,Helvetica,sans-serif;font-size:14px;
                      font-weight:700;line-height:1;color:#ffffff;text-decoration:none;">${escape(REVIEW_BUTTON)}</a>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;
}

/** The same invitation for the plain-text part. */
export function reviewInviteText(url) {
  const href = reviewHref(url);
  if (!href) return "";
  return [REVIEW_HEADING, REVIEW_LINE, `${REVIEW_BUTTON}: ${href}`].join("\n");
}
