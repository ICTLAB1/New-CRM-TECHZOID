/**
 * The signature block at the foot of every outreach email.
 *
 * WHAT THIS IS ALLOWED TO CONTAIN, and what it is not. Everything here comes
 * from the company's own settings — its name, its offices, its numbers, its
 * logo, the credentials it says it holds. None of it is invented and none of
 * it is drawn: the partner badges are uploaded by the company, because
 * Microsoft's, Adobe's and Cisco's marks belong to them and are issued to
 * partners as artwork. This file will render a badge somebody supplied and
 * will never produce one.
 *
 * TABLE LAYOUT, INLINE STYLES, ABSOLUTE URLS. Outlook renders neither a
 * stylesheet nor flexbox, strips `<style>` blocks in several versions, and
 * ignores anything positioned. A signature that looks right in Gmail and
 * collapses into a stack of unstyled lines in Outlook is worse than a plain
 * one, and Outlook is what most of the people this company writes to are
 * reading their mail in.
 *
 * MIRRORED IN netlify/lib/outreachSignature.mjs, which is what actually
 * renders the mail that goes out; this one renders the preview. They are
 * pinned together by a parity test, because a preview that does not match
 * what is sent is worse than no preview.
 */

export interface SignatureBadge {
  /** A data URI or an https URL. Uploaded by the company — never generated. */
  src: string;
  /** Alt text, and what a mail client shows when images are blocked. */
  label: string;
  /** Natural size, so the aspect ratio survives. */
  width?: number;
  height?: number;
}

export interface SignatureInput {
  /** The person sending. */
  name: string;
  email?: string;
  mobile?: string;

  companyName?: string;
  tagline?: string;
  logo?: string;
  logoW?: number;
  logoH?: number;

  indiaAddress?: string;
  uaeAddress?: string;
  uaeMobile?: string;

  website?: string;

  /** "Enterprise Software Licensing | Microsoft | Adobe | …" — the company's
   *  own description of what it does. Free text on purpose: it changes. */
  credentials?: string;

  badges?: SignatureBadge[];

  /** The line in red at the foot. Legal boilerplate, and the reason it is
   *  configurable rather than hard-coded is that it is legal boilerplate. */
  disclaimer?: string;
}

/**
 * The disclaimer every outgoing email carries unless somebody says
 * otherwise.
 *
 * WHY THIS IS A VALUE AND NOT A PLACEHOLDER. It used to be neither: the
 * Settings field showed this sentence in grey as placeholder text, which
 * reads exactly like a saved setting, while the stored value was empty
 * and `if (input.disclaimer)` below therefore printed nothing. The screen
 * said the company had a disclaimer on its email and the email did not
 * have one. Reported by looking at the field and asking what it was for.
 *
 * BLANK STILL MEANS NONE. The field's own hint promises that, so an
 * empty string saved on purpose is honoured and never refilled from
 * here. Only a workspace that has never had the setting at all gets this
 * — see the `undefined` check in normaliseSignature, which is the whole
 * reason that check cannot be a `??`.
 */
export const DEFAULT_DISCLAIMER =
  "No employee or agent is authorized to conclude any binding agreement on behalf of the company by email without specific confirmation.";

const FONT = "Arial, 'Helvetica Neue', Helvetica, sans-serif";
const INK = "#1f2937";
const MUTED = "#4b5563";
const BRAND = "#0f4c81";
const LINK = "#2563eb";

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** An https or data URL, or nothing. Anything else — javascript:, or a
 *  protocol-relative URL that resolves to http — is dropped rather than
 *  rendered, because a signature is on every message this company sends. */
export function safeSrc(value: unknown): string {
  const v = String(value ?? "").trim();
  if (/^https:\/\//i.test(v)) return v;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v)) return v;
  return "";
}

/** A website written "www.x.com" still has to be a link. */
export function siteHref(value: string): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

const row = (html: string) => `<tr><td style="padding:0;">${html}</td></tr>`;

/**
 * The signature, as one table.
 *
 * Every part is optional: a company that has not uploaded a logo, or has no
 * UAE office, gets a signature without those lines rather than an empty box
 * where one should be.
 */
export function renderSignature(input: SignatureInput): string {
  const rows: string[] = [];

  const name = String(input.name ?? "").trim();
  if (name) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:15px;font-weight:bold;color:${BRAND};` +
      `letter-spacing:.02em;padding-bottom:2px;">${escapeHtml(name.toUpperCase())}</div>`,
    ));
  }

  const logo = safeSrc(input.logo);
  if (logo) {
    /* Width only, height auto: giving both to an <img> whose stored
       dimensions have drifted from the file stretches it. 180px is a
       signature logo — large enough to read, small enough not to dominate. */
    const w = Math.min(180, Math.max(60, Number(input.logoW) || 180));
    rows.push(row(
      `<img src="${escapeHtml(logo)}" width="${w}" alt="${escapeHtml(input.companyName ?? "")}" ` +
      `style="display:block;border:0;outline:none;text-decoration:none;width:${w}px;height:auto;padding:2px 0 6px 0;" />`,
    ));
  }

  if (input.companyName) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:14px;font-weight:bold;color:${INK};">` +
      `${escapeHtml(input.companyName.toUpperCase())}</div>`,
    ));
  }
  if (input.tagline) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:12px;font-style:italic;color:${MUTED};padding-bottom:8px;">` +
      `${escapeHtml(input.tagline)}</div>`,
    ));
  }

  /* The offices. Labelled rather than flagged: an emoji flag renders as a
     pair of letters in Outlook on Windows, which reads as a typo. */
  if (input.indiaAddress) {
    rows.push(row(office("INDIA", input.indiaAddress)));
  }
  if (input.uaeAddress) {
    rows.push(row(office("UAE", input.uaeAddress)));
  }

  const contact: string[] = [];
  if (input.mobile) contact.push(`Mobile: ${escapeHtml(input.mobile)}`);
  if (input.uaeMobile) contact.push(`M: ${escapeHtml(input.uaeMobile)}`);
  if (contact.length) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:13px;color:${INK};padding-top:6px;">` +
      contact.join("&nbsp;&nbsp;|&nbsp;&nbsp;") + `</div>`,
    ));
  }

  if (input.email) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:13px;color:${INK};">Email: ` +
      `<a href="mailto:${escapeHtml(input.email)}" style="color:${LINK};text-decoration:underline;">` +
      `${escapeHtml(input.email)}</a></div>`,
    ));
  }
  if (input.website) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:13px;color:${INK};padding-bottom:8px;">Website: ` +
      `<a href="${escapeHtml(siteHref(input.website))}" style="color:${LINK};text-decoration:underline;">` +
      `${escapeHtml(input.website)}</a></div>`,
    ));
  }

  if (input.credentials) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:12px;font-weight:bold;color:${BRAND};padding-top:6px;">` +
      `${escapeHtml(input.credentials)}</div>`,
    ));
  }

  /* Badges the company uploaded. Laid out as table cells rather than
     inline-block, which Outlook drops. */
  const badges = (input.badges ?? []).filter((b) => safeSrc(b.src));
  if (badges.length) {
    const cells = badges.map((b) => {
      const w = Math.min(120, Math.max(40, Number(b.width) || 90));
      return `<td style="padding:6px 10px 0 0;vertical-align:middle;">` +
        `<img src="${escapeHtml(safeSrc(b.src))}" width="${w}" alt="${escapeHtml(b.label)}" ` +
        `style="display:block;border:0;width:${w}px;height:auto;" /></td>`;
    }).join("");
    rows.push(row(
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table>`,
    ));
  }

  if (input.disclaimer) {
    rows.push(row(
      `<div style="font-family:${FONT};font-size:11px;font-style:italic;color:#b91c1c;padding-top:8px;">` +
      `${escapeHtml(input.disclaimer)}</div>`,
    ));
  }

  if (!rows.length) return "";

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ` +
    `style="border-collapse:collapse;margin:24px 0 0 0;">${rows.join("")}</table>`;
}

function office(label: string, address: string): string {
  return `<div style="font-family:${FONT};font-size:12px;color:${INK};padding-top:3px;">` +
    `<strong style="color:${BRAND};">${escapeHtml(label)}</strong>&nbsp;: ${escapeHtml(address)}</div>`;
}

/** Build the input from the workspace settings and the person sending. */
export function signatureFrom(
  settings: Record<string, unknown>,
  user: { name?: string; email?: string; phone?: string },
): SignatureInput {
  const company = (settings["company"] ?? {}) as Record<string, unknown>;
  const uae = (settings["uaeOffice"] ?? {}) as Record<string, unknown>;
  const sig = (settings["emailSignature"] ?? {}) as Record<string, unknown>;

  const indiaParts = [company.address, company.city, company.state, company.pincode, company.country]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean);

  return {
    name: user.name ?? "",
    email: user.email ?? String(company.email ?? ""),
    /* THEIR mobile, not the company's. Until 031 the only number either
       renderer could reach was settings.company.phone, so every salesperson's
       signature carried the switchboard and a customer trying to ring the
       person who wrote to them got somebody else. The company number stays as
       the fallback for anyone who has not set their own — it is still a real
       number, just not a personal one. */
    mobile: String(user.phone ?? "").trim() || String(company.phone ?? ""),

    companyName: String(company.name ?? ""),
    tagline: String(company.tagline ?? ""),
    logo: String(company.logo ?? ""),
    logoW: Number(company.logoW ?? 0),
    logoH: Number(company.logoH ?? 0),

    indiaAddress: indiaParts.join(", "),
    uaeAddress: String(uae.address ?? ""),
    uaeMobile: String(uae.phone ?? ""),

    website: String(company.website ?? ""),
    credentials: String(sig.credentials ?? ""),
    badges: Array.isArray(sig.badges) ? (sig.badges as SignatureBadge[]) : [],
    /* NOT `?? ""`. That collapses "never set" and "cleared on purpose"
       into the same empty string, and the two must behave differently:
       one takes the default, the other is a decision to honour. */
    disclaimer: sig.disclaimer === undefined || sig.disclaimer === null
      ? DEFAULT_DISCLAIMER
      : String(sig.disclaimer),
  };
}
