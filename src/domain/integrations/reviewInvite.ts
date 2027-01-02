/**
 * The invitation to leave a Google review, at the foot of a customer email.
 *
 * ── ONE DESIGN, TWO LANGUAGES ────────────────────────────────────────
 *
 * The same strip has to appear on mail built in the browser (quotations,
 * follow-ups, shared links, the company profile) and on mail built on the
 * server (payment and renewal reminders). The two sides do not import each
 * other — see the note on `escapeHtml`, which is duplicated for the same
 * reason — so this file has a twin at netlify/lib/reviewInvite.mjs, and a
 * test imports both and fails if the link or the words drift apart.
 *
 * ── WHY STARS AS TEXT AND NOT A PICTURE ──────────────────────────────
 *
 * Outlook blocks images by default and Gmail strips `data:` URIs, so a row
 * of star images is a row of empty boxes for a large share of readers — on
 * the one element whose whole job is to catch the eye. "★★★★★" is a
 * character every mail client has had for twenty years, and it is gold
 * because the colour is in the text, not in a file somebody has to allow.
 *
 * ── WHAT IT DOES NOT DO ──────────────────────────────────────────────
 *
 * It does not promise anything for a review, mention a discount, or ask for
 * five stars. Google's policies forbid incentivised and solicited-positive
 * reviews, and a business whose reviews are removed for it loses the ones
 * it earned honestly as well.
 */

/**
 * TechZoid's own review link, from their Google Business profile.
 *
 * A company that configures `reviewUrl` in Settings overrides it. The
 * default is here rather than in the database so the strip works on a
 * deployment nobody has configured, which is every deployment on the day
 * this ships.
 */
export const REVIEW_URL = "https://g.page/r/CabWioL1kTckEBM/review";

/** The invitation, in the words that appear on screen. */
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

/** An https link, or nothing. A review button that goes somewhere else is
 *  worse than no button, and this appears on every customer email. */
export function reviewHref(url?: string | null): string {
  const v = String(url ?? "").trim();
  if (!v) return "";
  return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : "";
}

/**
 * The strip, as an email-safe table.
 *
 * @param url     where the button goes; omit for the built-in link, pass
 *                null or "" to leave the strip out entirely.
 * @param palette the surrounding email's colours, so it reads as part of
 *                the message rather than as something bolted on.
 */
/**
 * ── WHY AN ABSENT URL MEANS NO REVIEW BLOCK ──────────────────────────
 *
 * Both builders below used to read `url === undefined ? REVIEW_URL : url`,
 * so a caller that said nothing about reviews got the Google button
 * anyway, pointed at a hard-coded address.
 *
 * Nobody in this codebase ever passed a real URL. Which means every
 * quotation, every payment receipt and every renewal notice carried a
 * marketing call-to-action to an outside domain that no one had chosen to
 * put there.
 *
 * That is a taste problem and a deliverability problem at once: an
 * unasked-for promotional CTA on a financial document is one of the things
 * that makes a transactional message look like bulk mail — and these were
 * going to spam.
 *
 * Absent now means absent. A review invitation appears where somebody
 * decided it should, by passing an address.
 */
export function reviewInviteHtml(
  url: string | null | undefined,
  palette: { accent: string; ink: string; muted: string; rule: string; tint: string },
  escape: (v: unknown) => string,
  badgeUrl?: string | null,
): string {
  /* ASKING FOR IT IS NOT THE DEFAULT — see the note on reviewHref. */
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

/** The same invitation for the plain-text part, which is a real
 *  alternative and not a stripped copy — so the link is spelled out. */
export function reviewInviteText(url?: string | null): string {
  /* ASKING FOR IT IS NOT THE DEFAULT — see the note on reviewHref. */
  const href = reviewHref(url);
  if (!href) return "";
  return [REVIEW_HEADING, REVIEW_LINE, `${REVIEW_BUTTON}: ${href}`].join("\n");
}
