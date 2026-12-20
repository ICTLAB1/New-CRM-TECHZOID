/**
 * The letterhead and the footer band, server side.
 *
 * ── WHY THIS IS A SECOND COPY ────────────────────────────────────────
 *
 * The quotation email is rendered in the browser from
 * src/domain/integrations/emailTemplate.ts. The renewal reminders, the
 * payment reminders and the payment receipts are rendered HERE, by a
 * scheduled function, in plain JavaScript, and cannot import a TypeScript
 * module. Same reason netlify/lib/automatedNotice.mjs and
 * netlify/lib/reviewInvite.mjs exist beside their TypeScript originals.
 *
 * A customer receives a quotation and, weeks later, a renewal reminder
 * about the same licences. Those two arriving on different letterheads is
 * the company looking like two companies.
 *
 * ── AND WHY THE COPY CANNOT DRIFT ────────────────────────────────────
 *
 * netlify/lib/letterhead.test.mjs renders BOTH of these and the
 * TypeScript originals against the same company and fails if a single
 * character differs. A copy nothing compares is a copy that is wrong
 * within a month; this one is checked on every run of the suite.
 *
 * ── THE ARTWORK IS ABSOLUTE OR IT IS ABSENT ──────────────────────────
 *
 * Every picture here is hosted on the CRM's own site and referenced by a
 * full https URL. A mail client has no page to resolve a relative path
 * against, Gmail strips `data:` URIs outright, and Outlook blocks remote
 * images until the reader allows them. So with no public origin
 * configured there is NO artwork rather than a page of broken-image
 * icons — and every word of the layout is live text, so it reads
 * correctly either way.
 */

import { escapeHtml } from "./html.mjs";
import { isSaas } from "../../api/lib/saas/context.mjs";

/* The palette, the page width and the gutter, exactly as emailTemplate.ts
   holds them. Changed in one, they have to change in the other, and the
   twin test is what says so. */
export const BRAND_NAVY = "#1b3a6e";
export const NAVY_DEEP = "#053a6c";
export const SAFFRON = "#f58220";
export const PANEL = "#f3f7fc";
export const LINE = "#dde4ee";
export const MUTED = "#6b6259";
export const WIDE = 660;
export const GUT = 20;

const VRULE = `<td width="1" style="width:1px;background:${LINE};font-size:0;line-height:0;">&nbsp;</td>`;

const clean = (value) => String(value ?? "").trim();

/** A hosted brand file's full address, or "" when there is no origin. */
export const asset = (company, file) => {
  const base = clean(company?.brandBase).replace(/\/+$/, "");
  return /^https:\/\/[^\s"'<>]+$/i.test(base) ? `${base}/${file}` : "";
};

/** An <img>, or nothing at all — never a broken-image icon. */
export const pic = (src, w, alt = "", extra = "") =>
  src
    ? `<img src="${escapeHtml(src)}" width="${w}" alt="${escapeHtml(alt)}" `
      + `style="display:block;width:${w}px;max-width:${w}px;height:auto;border:0;${extra}" />`
    : "";

export const iconPic = (company, name, size) => pic(asset(company, `icons/${name}.png`), size);

/**
 * The letterhead: the mark, the strapline, what we do, and the photograph.
 *
 * @param {object} company  as letterheadCompany() builds it
 */
export function letterheadHtml(company) {
  /* A logo somebody configured wins; the bundled wordmark is the
     fallback. The other way round, a company that set its own would see
     ours on every quotation and have no way to tell why. */
  const mark = pic(company.logo || asset(company, "logo-dark.png"), 178, "");
  const photo = pic(asset(company, "header-photo.png"), 150);
  const strapline = clean(company.tagline) || "Connect, Communicate &amp; Collaborate";

  return `<tr><td style="padding:14px ${GUT}px 0;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">
      <tr>
        <td width="246" style="width:246px;" valign="middle">
          ${mark}
          ${company.name ? `<div style="margin-top:5px;font-size:12.5px;font-weight:700;color:#111111;white-space:nowrap;">${escapeHtml(company.name)}</div>` : ""}
          <div style="margin-top:2px;font-size:12px;color:${MUTED};">${strapline}</div>
          <div style="margin-top:6px;width:62px;height:3px;background:${SAFFRON};font-size:0;line-height:0;">&nbsp;</div>
        </td>
        ${VRULE}
        <td style="padding-left:14px;" valign="middle">
          <div style="font-size:17px;font-weight:700;line-height:1.25;color:${BRAND_NAVY};">Your Technology<br>Partner</div>
          <div style="margin-top:6px;width:52px;height:3px;background:${SAFFRON};font-size:0;line-height:0;">&nbsp;</div>
          <div style="margin-top:6px;font-size:12px;color:${MUTED};white-space:nowrap;">Licensing &nbsp;|&nbsp; Cloud &nbsp;|&nbsp; Security &nbsp;|&nbsp; Infrastructure</div>
        </td>
        ${photo ? `<td width="150" style="width:150px;" valign="top" align="right">${photo}</td>` : ""}
      </tr>
    </table>
  </td></tr>`;
}

/**
 * The navy footer: the curve, the white wordmark, both offices and the
 * registration numbers.
 *
 * @param {object} company       as letterheadCompany() builds it
 * @param {string} registration  the GSTIN / PAN / CIN line, already escaped
 */
export function footerBandHtml(company, registration) {
  const curve = asset(company, "footer-curve.png");
  const mark = pic(asset(company, "logo-white.png"), 150, company.name ?? "");

  const FLAG = { India: "flag-in", UAE: "flag-ae" };
  const cells = (company.offices ?? []).filter((o) => clean(o.address)).map((o) => {
    const pin = iconPic(company, "c-pin", 13);
    const flag = FLAG[o.label] ? iconPic(company, FLAG[o.label], 20) : "";
    return `<td width="1" style="width:1px;background:${SAFFRON};font-size:0;line-height:0;">&nbsp;</td>
      <td style="padding:0 10px;" valign="middle">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          ${pin ? `<td width="18" style="width:18px;padding:2px 6px 0 0;" valign="top">${pin}</td>` : ""}
          <td valign="top">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
              ${flag ? `<td style="padding-right:6px;" valign="middle">${flag}</td>` : ""}
              <td style="font-size:13px;font-weight:700;color:#ffffff;" valign="middle">${escapeHtml(o.label)} Office</td>
            </tr></table>
            <div style="margin-top:3px;font-size:12px;line-height:1.5;color:#dbe6f5;">${escapeHtml(o.address)}</div>
          </td>
        </tr></table>
      </td>`;
  }).join("");

  return `${curve ? `<tr><td style="font-size:0;line-height:0;">
      <img src="${escapeHtml(curve)}" width="${WIDE}" alt=""
           style="display:block;width:100%;max-width:${WIDE}px;height:auto;border:0;" />
    </td></tr>` : ""}
  <tr><td bgcolor="${NAVY_DEEP}" style="background:${NAVY_DEEP};padding:16px ${GUT}px 18px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">
      <tr>
        <td width="208" style="width:208px;" valign="middle">
          ${mark}
          ${company.name ? `<div style="margin-top:4px;font-size:12px;line-height:1.4;color:#dbe6f5;">${escapeHtml(company.name)}</div>` : ""}
        </td>
        ${cells}
      </tr>
    </table>
    ${registration ? `<div style="margin-top:13px;padding-top:11px;border-top:1px solid rgba(255,255,255,.18);font-size:12px;line-height:1.5;color:#c3d4ea;">${registration}</div>` : ""}
  </td></tr>`;
}

/**
 * The registration line, as the quotation email states it.
 *
 * A message that names no GSTIN is one a customer's accounts team has to
 * ring up about, and the quotation it follows states all three.
 */
export function registrationLine(company) {
  return [
    company.gstin ? `GSTIN: <strong style="color:#ffffff;">${escapeHtml(company.gstin)}</strong>` : "",
    company.pan ? `PAN: <strong style="color:#ffffff;">${escapeHtml(company.pan)}</strong>` : "",
    company.cin ? `CIN: <strong style="color:#ffffff;">${escapeHtml(company.cin)}</strong>` : "",
  ].filter(Boolean).join(" &nbsp;&middot;&nbsp; ");
}

/**
 * Build the letterhead's view of a company from a settings row.
 *
 * THE SAME FIELDS emailCompanyFrom() reads in the browser, from the same
 * places — the India address from the company block, the UAE one from its
 * own section where it lives beside that office's licence numbers.
 *
 * @param {object} settings  the company settings row's `data`
 * @param {string} origin    the CRM's public https origin, or ""
 */
export function letterheadCompany(settings = {}, origin = "") {
  const company = settings.company ?? {};
  const uae = settings.uaeOffice ?? {};
  /* The hosted files under /brand are TechZoid's own artwork. A customer
     of the subscription edition gets a typeset letterhead and their own
     uploaded logo instead — never another company's. */
  const base = !isSaas() && /^https:\/\//i.test(clean(origin)) ? `${clean(origin).replace(/\/+$/, "")}/brand` : "";

  const india = [
    clean(company.address),
    [clean(company.city), clean(company.state)].filter(Boolean).join(", "),
    clean(company.pincode),
  ].filter(Boolean).join(", ");

  const offices = [
    { label: "India", address: india },
    { label: "UAE", address: clean(uae.address).replace(/\s*\n\s*/g, ", ") },
  ].filter((o) => o.address);

  /* Never the uploaded data URI: Gmail strips those outright, and the
     stored one is a data: URI because that is what the PDF needs. An
     https address somebody entered deliberately is honoured; otherwise
     the hosted wordmark, made absolute, because a mail client has no
     page to resolve a path against. Same rule, same file, as
     emailLogo() in src/domain/integrations/emailIdentity.ts — the twin
     test is what holds them together. */
  const stored = clean(company.logo);
  const logo = /^https:\/\//i.test(stored) ? stored
    : base ? `${base}/company-logo.png`
    : "";

  return {
    name: clean(company.name),
    tagline: clean(company.tagline),
    logo,
    gstin: clean(company.gstin),
    pan: clean(company.pan),
    cin: clean(company.cin),
    offices: offices.length ? offices : undefined,
    brandBase: base,
  };
}

/**
 * The company settings row, for the letterhead, or {} when there is none.
 *
 * The payment reminders and the acknowledgement read
 * `payment_tracker_settings` — the schedule and the wording — which
 * carries no company block at all. This fetches the company row beside
 * it so those messages can carry the same letterhead as a quotation.
 *
 * IT NEVER THROWS AND IT NEVER BLOCKS A SEND. A reminder about money that
 * is owed is not a thing to withhold because a row would not read; on any
 * failure the caller gets {} and the message goes out on the plain header
 * it had before.
 */
export async function companyBrand(admin, companyId) {
  const id = clean(companyId);
  if (!admin || !id) return {};
  try {
    const { data, error } = await admin
      .from("settings").select("data").eq("company_id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.data ?? {};
  } catch (err) {
    console.warn("letterhead: company settings could not be read —", err?.message ?? err);
    return {};
  }
}

/**
 * The partner wall that sits above the footer band.
 *
 * NOT the signature strip these messages used to carry. That artwork has
 * the navy-and-orange wave baked into its foot, and with the footer band
 * below it the message ended wave, white gap, curve, navy — two swooshes
 * and a white stripe between them, which reads as a mistake. This is the
 * same wall of logos cut without the wave, so it runs straight into the
 * footer's own curve.
 *
 * Absent, like every other picture here, when there is no origin to serve
 * it from.
 */
export function partnerWallHtml(company) {
  const wall = pic(asset(company, "doc-partners.png"), WIDE, "Our technology partners",
    "width:100%;max-width:100%;");
  return wall ? `<tr><td style="padding:6px 0 0;font-size:0;line-height:0;">${wall}</td></tr>` : "";
}
