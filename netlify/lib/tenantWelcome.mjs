import { escapeHtml } from "./html.mjs";
import {
  footerBandHtml, letterheadCompany, letterheadHtml, partnerWallHtml,
  registrationLine, WIDE, BRAND_NAVY, SAFFRON, PANEL, LINE, MUTED,
} from "./letterhead.mjs";
import { partnerStripHtml } from "./partnerStrip.mjs";
import { publicOrigin } from "../functions/portal-link.mjs";

/**
 * "Your Microsoft 365 tenant is ready."
 *
 * ── WHY THIS IS RENDERED ON THE SERVER ───────────────────────────────
 *
 * The same reason the renewal reminders are: the browser PREVIEWS by
 * calling the very endpoint that sends, so the message somebody reads
 * before pressing send is the message that goes out. A preview built a
 * second time in TypeScript is a preview of something else, and the
 * difference only ever shows up in a customer's inbox.
 *
 * It also keeps the password off a round trip it does not need. The
 * plaintext is unsealed here, dropped into the body, and sent; it is
 * never handed to the browser just so the browser can post it back.
 *
 * ── THE FIRST THING IT ASKS FOR ──────────────────────────────────────
 *
 * Sign in and change the password. That is not boilerplate. It is the
 * only step that ends the window in which this CRM's stored copy of a
 * live global-administrator credential is worth anything, and the whole
 * design of 076 is about making that window small. So it is in the hero,
 * in the first paragraph, in the box, and in the button — four times,
 * because people skim a welcome email.
 */

/** The address a system letter goes out from. The same one the renewal
 *  reminders use — see lib/renewalSender. */
export const DEFAULT_NO_REPLY = "no-reply@techzoidtechnologies.com";

export const MS_PORTAL_URL = "https://portal.office.com";
export const MS_ADMIN_URL = "https://admin.microsoft.com";

const clean = (v) => String(v ?? "").trim();

/** Their first name, or something that reads properly without one. */
export function greetingName(contact) {
  const first = clean(contact).split(/\s+/)[0];
  return first || "there";
}

/**
 * The words, apart from the HTML, so they can be tested as words and so
 * the plain-text alternative says the same thing as the picture of it.
 */
/**
 * The lines of a quotation, as a customer would want to read them back.
 *
 * NOT THE MONEY. This block is in a welcome email to confirm WHAT was
 * ordered, next to the tenant it now sits on — the prices were agreed on
 * the quotation and repeating them here only invites a second argument
 * about them in a message that is meant to be good news.
 *
 * The quantity is the part that matters: "Business Standard" tells
 * somebody nothing about whether they got the twenty-five seats they
 * asked for. The unit is printed only when it is not the ordinary one,
 * because "× 25 Nos" reads worse than "× 25" and says no more.
 */
export function licenceLines(items, max = 20) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const desc = clean(item?.desc);
      if (!desc) return "";
      const qty = Number(item?.qty);
      if (!Number.isFinite(qty) || qty <= 0) return desc;
      const unit = clean(item?.unit);
      return unit && unit.toLowerCase() !== "nos"
        ? `${desc} × ${qty} ${unit}`
        : `${desc} × ${qty}`;
    })
    .filter(Boolean)
    .slice(0, max);
}

export function welcomeWording({ contactName, companyName, tenant, password, licences = [] }) {
  /* HEADED BY THE ORDER, not by the tenant. These lines come off the
     quotation, and a quotation can carry things that are not licences —
     saying "what is on the tenant" over a line for a laptop would be
     plainly wrong, and the customer is the one person certain to notice. */
  const ref = clean(tenant.orderRef);
  const ordered = licences.length
    ? `\n\nWhat was on your order${ref ? ` (${ref})` : ""}:\n`
      + `${licences.map((l) => `  - ${l}`).join("\n")}`
    : "";

  const greeting = `Dear ${greetingName(contactName)},`;
  const paragraphs = [
    `Your Microsoft 365 tenant for ${clean(companyName)} has been created, and the `
    + "licences on your order have been assigned to it. Everything you need in "
    + "order to sign in for the first time is below.",
    "Please sign in and change the password before you do anything else. The "
    + "password below is a temporary one we set while creating the tenant, and it "
    + "should not stay in use: the account it belongs to is a global administrator "
    + "and can do anything on your tenant.",
    "Once you are in, you can add your own users, give them licences, and add your "
    + "own domain name so that email arrives at your own address rather than the "
    + "Microsoft one below. We are glad to walk you through any of that — just "
    + "reply to this message." + ordered,
  ];
  const body = [greeting, ...paragraphs].join("\n\n");

  const rows = [
    ["Sign in at", MS_PORTAL_URL],
    ["Administrator", clean(tenant.adminUser)],
    ["Temporary password", clean(password)],
    ["Your Microsoft domain", clean(tenant.tenantDomain)],
    ["Directory (tenant) ID", clean(tenant.tenantId)],
  ];
  if (clean(tenant.orderRef)) rows.push(["Against order", clean(tenant.orderRef)]);

  return {
    subject: `Your Microsoft 365 tenant is ready — ${clean(companyName)}`,
    greeting,
    paragraphs,
    body,
    rows,
  };
}

/** The plain-text alternative. Says the same thing, in the same order. */
export function welcomeText(wording, company, sender = {}) {
  const rows = wording.rows.map(([k, v]) => `${k}: ${v}`).join("\n");
  const signOff = [
    clean(sender.name),
    [clean(sender.phone), clean(sender.email)].filter(Boolean).join("  ·  "),
    clean(company?.name),
  ].filter(Boolean).join("\n");
  return [
    wording.body,
    "",
    "YOUR SIGN-IN DETAILS",
    rows,
    "",
    `Admin centre: ${MS_ADMIN_URL}`,
    "",
    "Kind regards,",
    signOff,
  ].join("\n").trim();
}

/**
 * How to reach the person who sent it.
 *
 * THE MOBILE FIRST, AND AS A tel: LINK. A customer reading this on a
 * phone has just been handed an administrator password and asked to
 * change it; the likeliest next thing they want is to ring somebody, and
 * a number they have to copy out of an email by hand is a number they do
 * not ring. Left out entirely when there is none rather than filled with
 * the switchboard — a main line printed under one person's name is read
 * as that person's number, and it is not.
 */
/*
 * NO JOB TITLE UNDER THE NAME HERE.
 *
 * It was printed for one version of this mail and taken out at the
 * company's request. The FIELD IS GONE rather than accepted and
 * ignored, which is the rule this codebase already states about this
 * very field on the quotation email: a parameter that type-checks and
 * silently does nothing is how somebody later sets it, sees no change,
 * and goes looking for a bug that is really a decision.
 *
 * The quotation, proforma and invoice emails still print it, because it
 * was asked for there — see signatureHtml in
 * src/domain/integrations/emailTemplate.ts. The two are deliberately
 * different and neither is a mistake.
 */
function signOffContact(phone, email) {
  const parts = [];
  const number = clean(phone);
  if (number) {
    parts.push(`<a href="tel:${escapeHtml(number.replace(/[^0-9+]/g, ""))}" style="color:${MUTED};text-decoration:none">${escapeHtml(number)}</a>`);
  }
  const address = clean(email);
  if (address) {
    parts.push(`<a href="mailto:${escapeHtml(address)}" style="color:${MUTED};text-decoration:none">${escapeHtml(address)}</a>`);
  }
  return parts.length
    ? `<div style="font-size:13px;color:${MUTED};margin-top:5px">${parts.join(" &nbsp;·&nbsp; ")}</div>`
    : "";
}

export function welcomeHtml({ wording, settings, senderName, senderPhone, senderEmail }) {
  const lh = letterheadCompany(settings, publicOrigin());
  const brand = settings?.company ?? {};

  const detail = wording.rows.map(([label, value], i) => `
<tr>
  <td style="padding:9px 14px;border-top:${i ? `1px solid ${LINE}` : "0"};font-size:13px;color:${MUTED};white-space:nowrap">${escapeHtml(label)}</td>
  <td style="padding:9px 14px;border-top:${i ? `1px solid ${LINE}` : "0"};font-size:14px;font-weight:600;color:#101828;font-family:Consolas,Menlo,monospace;word-break:break-all">${escapeHtml(value)}</td>
</tr>`).join("");

  const paragraphs = wording.paragraphs
    .map((p) => `<p style="margin:12px 0 0;font-size:15px;line-height:1.65">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#344054">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${WIDE}px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e7ec">

${letterheadHtml(lh)}

<tr><td style="padding:0">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND_NAVY}">
    <tr><td style="padding:20px 28px">
      <div style="font-size:12px;font-weight:700;color:${SAFFRON};letter-spacing:.08em;text-transform:uppercase">Microsoft 365</div>
      <div style="margin-top:4px;font-size:22px;font-weight:700;color:#ffffff;line-height:1.3">Your tenant is ready</div>
      <div style="margin-top:6px;font-size:14px;color:#c8d7ea">Sign in, change the password, and you are live.</div>
    </td></tr>
  </table>
</td></tr>

<tr><td style="padding:20px 28px 0">
  <p style="margin:0;font-size:15px;line-height:1.65">${escapeHtml(wording.greeting)}</p>
  ${paragraphs}
</td></tr>

<tr><td style="padding:20px 28px 0">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PANEL};border:1px solid ${LINE};border-radius:10px">
    <tr><td colspan="2" style="padding:12px 14px 2px;font-size:12px;font-weight:700;color:${BRAND_NAVY};letter-spacing:.06em;text-transform:uppercase">Your sign-in details</td></tr>
    ${detail}
  </table>
</td></tr>

<tr><td style="padding:18px 28px 0">
  <table role="presentation" cellpadding="0" cellspacing="0">
    <tr><td style="background:${SAFFRON};border-radius:8px">
      <a href="${MS_PORTAL_URL}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">Sign in to Microsoft 365</a>
    </td></tr>
  </table>
  <p style="margin:12px 0 0;font-size:13px;line-height:1.6;color:${MUTED}">
    Microsoft will ask you to set a new password on your first sign-in — please do it then rather than later.
    The admin centre, where you add users and assign licences, is at
    <a href="${MS_ADMIN_URL}" style="color:${BRAND_NAVY}">${MS_ADMIN_URL}</a>.
  </p>
</td></tr>

<tr><td style="padding:22px 28px 0">
  <p style="margin:0 0 6px;font-size:15px;line-height:1.65">Kind regards,</p>
  ${clean(senderName) ? `<div style="font-size:15px;font-weight:700;color:${BRAND_NAVY}">${escapeHtml(clean(senderName))}</div>` : ""}
  ${signOffContact(senderPhone, senderEmail)}
</td></tr>

<tr><td style="padding:22px 28px 0">${partnerStripHtml(lh)}</td></tr>
<tr><td style="padding:14px 28px 0">${partnerWallHtml(lh)}</td></tr>

${footerBandHtml(lh, registrationLine(brand))}

</table></td></tr></table></body></html>`;
}

/* ── where the welcome email comes from ─────────────────────────────── */

/**
 * The From and Reply-To of the tenant welcome email.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * "this email must be sent from noreply email id, and reply to the sales
 * agent"
 *
 * It is the company writing, not the salesperson: it hands over an
 * administrator account and a password, and it should look like a
 * system letter rather than a note from whoever happened to press the
 * button. The customer still has to be able to answer it, so Reply-To
 * carries the agent who sold them the licences.
 *
 * ── THE NO-REPLY IS NOT USED WITHOUT AN AGENT TO REPLY TO ────────────
 *
 * The same rule renewalSender holds, and for a stronger reason here.
 * This mail tells somebody their tenant is ready and invites them to
 * get in touch; sent from a no-reply with nowhere to answer, a customer
 * sitting on a new administrator password and a question has no way to
 * ask it. Worse branding is recoverable — an unanswerable handover is
 * not — so with no agent address the mail goes the ordinary way, from
 * the sender's own mailbox.
 *
 * ── AND A NO-REPLY CANNOT COME FROM A MAILBOX ────────────────────────
 *
 * Microsoft Graph sends as the mailbox it authenticated with and cannot
 * be told to say anything else, so this path goes through the company
 * transport. `userId` is dropped rather than kept "just in case":
 * leaving it set would have the mailbox win and the no-reply be quietly
 * ignored.
 */
export function welcomeSender({ settings = {}, agentEmail = "", userId = null } = {}) {
  const agent = String(agentEmail ?? "").trim();
  const tenants = settings.tenants ?? {};

  if (agent) {
    return {
      userId: null,
      from: String(tenants.noReplyAddress ?? "").trim()
        || String(settings.noReplyAddress ?? "").trim()
        || DEFAULT_NO_REPLY,
      replyTo: agent,
      /* The company transport, not a mailbox. */
      fallbackToMailbox: false,
    };
  }

  return {
    userId,
    from: "",
    replyTo: String(settings.replyTo ?? "").trim(),
    fallbackToMailbox: true,
  };
}
