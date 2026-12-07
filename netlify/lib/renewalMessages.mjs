import { escapeHtml } from "./html.mjs";
import { reviewBadgeUrl, reviewInviteHtml, reviewInviteText, reviewUrlFor } from "./reviewInvite.mjs";
import { siteHref } from "./outreachSignature.mjs";
import { partnerStripHtml, partnerStripUrl } from "./partnerStrip.mjs";
import { publicOrigin } from "../functions/portal-link.mjs";
import { automatedNotice } from "./automatedNotice.mjs";
import { fmtDate, greetingName } from "./paymentMessages.mjs";
import { RENEWAL_STEPS, STEP_WORDING } from "./renewalSchedule.mjs";

/**
 * The words of a renewal reminder — the customer's email, and the account
 * owner's morning notice.
 *
 * ── WHAT IS DELIBERATELY NOT IN THE CUSTOMER'S EMAIL ─────────────────
 *
 * NO PRICE, NO TOTAL, NO "RENEW FOR ₹X". A renewal price depends on the
 * vendor's current list, the seats actually in use, the term chosen and
 * whatever was last negotiated — none of which this job knows, and the
 * `sellPrice` on the row is what the customer paid LAST time. An automatic
 * email naming a figure is a quotation the customer can hold us to, sent at
 * ten in the morning with nobody looking at it. The email's job is to get a
 * conversation started; the quotation comes from a person.
 *
 * NO BANK DETAILS. Nothing is owed yet. A message about money that is not
 * yet due but carries account numbers is the shape of every
 * payment-redirection fraud, and the payment reminders already carry them
 * where they belong.
 *
 * NO INVOICE OR GST WORDING. This is not a tax document and must not be
 * filed as one.
 *
 * ── WHY THE OWNER GETS ONE EMAIL AND NOT THREE ───────────────────────
 *
 * The owner's notice is a DIGEST: every renewal of theirs that was told
 * today, in one message. Three separate emails about three customers on the
 * same morning is how a salesperson starts filtering the sender, and then
 * the sixty-day warning — the one with time to act on it — is the one they
 * stop seeing.
 *
 * IT SAYS WHAT THE CUSTOMER WAS TOLD, including on which channel, because
 * the first thing a salesperson needs before ringing a customer is whether
 * that customer has already had an email about it this morning.
 */

/* The strip's colours. The ACCENT IS THE EMAIL'S OWN, which changes with
   the step — blue at sixty days, amber at thirty, red at seven. A fixed
   colour here put a blue button under an orange one and read as an
   accident rather than as a second, quieter ask. */
const reviewPalette = (accent) => ({ accent, ink: "#101828", muted: "#667085", rule: "#eaecf0", tint: "#f9fafb" });

/** Which colour the step reads as. Sixty days is information; seven is a deadline. */
const ACCENT = { 60: "#1f4fd1", 30: "#b54708", 7: "#b42318" };

const clean = (v) => String(v ?? "").trim();

/**
 * What the licences are, in the customer's words.
 *
 * The product first, the vendor only when the product does not already name
 * it — "Microsoft Microsoft 365 Business Standard" reads as a mail merge
 * that went wrong, and a customer who sees that trusts the rest of it less.
 */
export function productLabel(sub = {}) {
  const product = clean(sub.product);
  const vendor = clean(sub.vendor);
  if (!product) return vendor || "your licences";
  if (!vendor || product.toLowerCase().includes(vendor.toLowerCase())) return product;
  return `${vendor} ${product}`;
}

/** "5 users", when the row says so. Nothing when it does not. */
function seatsLabel(sub = {}) {
  const n = Number(sub.seats);
  if (!Number.isFinite(n) || n <= 0) return "";
  return `${n} ${n === 1 ? "user" : "users"}`;
}

/**
 * The logo for an email, which is NOT whatever Settings has stored.
 *
 * A logo uploaded in Settings is kept as a `data:` URI, and Gmail strips
 * those outright — which is how artwork can look right on the Settings
 * screen and arrive as an empty box. public/brand/README.md says it in as
 * many words: nothing in an email is ever a data URI, everything is served
 * over https from the CRM's own site.
 *
 * So a stored logo is used only when it is already an https URL somebody
 * pointed at deliberately. Otherwise this falls back to the brand file the
 * site serves, and when the site's public address is not configured there
 * is NO logo rather than a broken image — the header simply starts with
 * the words, which is what it did before.
 */
function emailLogo(brand = {}) {
  const stored = clean(brand.logo);
  if (/^https:\/\//i.test(stored)) return stored;
  const origin = publicOrigin();
  return origin ? `${origin}/brand/company-logo.png` : "";
}

/**
 * The company's own name, from where the company settings actually keep it.
 *
 * THIS READ THE WRONG SETTINGS ROW. It was `settings.companyName`, which is
 * a field on PAYMENT TRACKER settings — a different table from the company
 * `settings` row this job loads. So it was always undefined, and every
 * renewal reminder and every owner digest went out under the hardcoded
 * fallback below, whatever the company had configured.
 *
 * Invisible on the company the fallback was written for, and wrong in two
 * ways regardless: a second company's reminders carry the first one's name,
 * and even for the first, the quotation says "TechZoid Technologies Private
 * Limited" while this said "Pvt. Ltd." — two names for one company across
 * documents a customer reads side by side.
 *
 * It is the same mistake, in the same shape, as the sendFromUserId read in
 * the job itself: two settings tables, and the wrong one asked.
 *
 * The fallback stays. A reminder with no sender name at all is worse than
 * one with a stale one, and `settings.companyName` is still read second in
 * case a deployment really does keep it there.
 */
function companyName(settings = {}) {
  const block = settings.company ?? {};
  return clean(block.name) || clean(settings.companyName) || "TechZoid Technologies Pvt. Ltd.";
}

/**
 * The customer's renewal email.
 *
 * @param {object} args
 * @param {object} args.sub       the subscription's `data`
 * @param {number} args.step      60, 30 or 7
 * @param {object} args.customer  the customer row, for the greeting
 * @param {object} args.settings  the company's settings row data
 */
export function renderRenewalEmail({ sub = {}, step, customer = {}, settings = {}, override = {} }) {
  if (!STEP_WORDING[step]) throw new Error(`There is no renewal step at ${step} days.`);
  const words = STEP_WORDING[step];
  const company = companyName(settings);
  const product = productLabel(sub);
  const expires = fmtDate(sub.expiryDate);
  const seats = seatsLabel(sub);
  const d = customer?.data ?? customer ?? {};
  const name = greetingName({
    contact_name: clean(d.contact) || clean(d.contactName),
    customer_name: clean(d.company) || clean(sub.customerName),
  });

  const defaultSubject = `${product}: ${words.subject}`;
  const opening =
    `Your ${product} ${words.urgency} — the current term ends on ${expires}.`;
  /* ASKS FOR A DECISION, NOT FOR MONEY. "Shall we quote it" is answerable in
     one line by somebody reading on a phone, and it is the answer the
     salesperson actually needs. */
  const ask = step === 7
    /* NOT THE WORD "INVOICE", even in "saves you an unwanted invoice", which
       is what this sentence said first. A customer's accounts team reads for
       that word, and a renewal notice carrying it can be filed as a bill
       that was never raised. */
    ? "So that there is no break in service, please confirm by reply whether you would like to renew and we "
      + "will raise the quotation today. If you would rather not renew, telling us now means we will not proceed."
    : "If you would like us to renew, reply to this email and we will send a quotation for your approval. "
      + "If anything has changed — more users, fewer, or a different edition — tell us and we will price that instead.";

  /* ── WHAT A PERSON TYPED, WHEN THEY TYPED SOMETHING ───────────────
     An on-demand send is usually the end of a conversation, and the
     sentence that fits it is the one the salesperson would have written
     anyway. So the subject and the two paragraphs can be replaced.

     THE REST CANNOT. The licence details, the signature, the company
     footer and the automated notice are generated either way, so an edited
     reminder still says what it is and still carries the facts it is
     about. Editing the body is writing a covering note, not composing a
     different email from scratch — and nothing typed here reaches the page
     as markup: it is escaped like every other value. */
  const subject = clean(override.subject) || defaultSubject;
  const bodyText = clean(override.body);
  const paragraphs = bodyText ? bodyText.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean) : [opening, ask];

  const facts = [
    ["Product", product],
    ...(seats ? [["Licences", seats]] : []),
    ...(clean(sub.billing) ? [["Billing", clean(sub.billing)]] : []),
    ["Current term ends", expires],
  ];

  const notice = automatedNotice("renewal-reminder", company);
  const contactLine = clean(settings.contactLine);
  const signOff = clean(settings.signOff) || `Sales Team\n${company}`;

  const text = [
    `Dear ${name},`,
    "",
    paragraphs[0] ?? "",
    "",
    ...facts.map(([k, v]) => `${k}: ${v}`),
    "",
    ...paragraphs.slice(1).flatMap((x) => [x, ""]),
    ...(contactLine ? [contactLine, ""] : []),
    "Regards,",
    signOff,
    ...(reviewInviteText(reviewUrlFor(settings)) ? ["", reviewInviteText(reviewUrlFor(settings))] : []),
    "",
    notice,
  ].join("\n");

  const accent = ACCENT[step] ?? "#1f4fd1";
  const brand = settings.company ?? {};
  const logo = emailLogo(brand);
  const site = siteHref(brand.website);
  /* The partner badges, same artwork and same rules as a quotation's. A
     renewal reminder used to stop at the address, which made it look like
     mail from a different company than the quotation that preceded it. */
  const strip = partnerStripHtml(partnerStripUrl(brand), escapeHtml);

  /* ── THE COUNTDOWN, SAID ONCE AND LOUDLY ──────────────────────────
     The one thing the reader needs before deciding whether to keep
     reading. It was buried in a sentence; at seven days that is the
     difference between acting today and finding out on Monday. */
  const countdown = step === 7 ? "Expires in 7 days" : `Renews in ${step} days`;

  /* ── THE DETAILS, AS A CARD AND NOT A TWO-COLUMN TABLE ────────────
     Product names here run to ninety characters — "Substance 3D
     Collection for teams - Multiple Platforms - Multi Language Asia
     Recurring (1 Year(s) term)" — and a right-aligned value column wraps
     them into an unreadable ragged block. The product gets its own full
     width line; the short facts sit under it in a row that cannot wrap
     badly because nothing in it is long. */
  const chips = [
    ...(seats ? [["Licences", seats]] : []),
    ...(clean(sub.billing) ? [["Billing", clean(sub.billing)]] : []),
    ...(clean(sub.vendor) ? [["Vendor", clean(sub.vendor)]] : []),
    ["Term ends", expires],
  ];

  const chipCell = ([k, v]) =>
    `<td style="padding:0 16px 0 0;vertical-align:top">`
    + `<div style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#98a2b3;padding-bottom:3px">${escapeHtml(k)}</div>`
    + `<div style="font-size:14px;font-weight:600;color:#101828">${escapeHtml(v)}</div></td>`;

  const addressParts = [brand.address, brand.city, brand.state, brand.pincode]
    .map((v) => clean(v)).filter(Boolean).join(", ");
  const phone = clean(brand.phone);

  /* BOTH OFFICES, THE WAY A QUOTATION PRINTS THEM. This footer named only
     the India address; a company with two of them had the second one
     appear on its quotations and vanish from every reminder.
     `uaeOffice` is its own settings section, the same one the browser
     reads — see the offices in emailIdentity.ts.

     LABELLED ONLY WHEN THERE ARE TWO. One lone "INDIA" over a single
     address reads as though the other office has closed, so the label
     appears only when it is distinguishing something. */
  const uaeAddress = clean(settings.uaeOffice?.address).replace(/\s*\n\s*/g, ", ");
  const offices = [
    { label: "INDIA", address: addressParts },
    { label: "UAE", address: uaeAddress },
  ].filter((o) => o.address);
  const officeLines = offices
    .map((o) => {
      const tag = offices.length > 1
        ? `<span style="color:${accent};font-weight:700">${o.label}</span>&nbsp; `
        : "";
      return `<div style="font-size:12px;color:#667085;padding-top:3px">${tag}${escapeHtml(o.address)}</div>`;
    })
    .join("");

  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#344054">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e7ec">

<tr><td style="height:4px;background:${accent}"></td></tr>

${logo ? `<tr><td style="padding:22px 28px 0">
<img src="${escapeHtml(logo)}" alt="${escapeHtml(company)}" width="150" style="display:block;border:0;width:150px;height:auto">
</td></tr>` : ""}

<tr><td style="padding:${logo ? "18px" : "26px"} 28px 0">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${accent};border-radius:999px;padding:5px 13px">
<span style="font-size:12px;font-weight:700;color:#ffffff;letter-spacing:.03em">${escapeHtml(countdown)}</span>
</td></tr></table>
<p style="margin:16px 0 0;font-size:15px;line-height:1.6">Dear ${escapeHtml(name)},</p>
<p style="margin:10px 0 0;font-size:15px;line-height:1.6">${escapeHtml(paragraphs[0] ?? "")}</p>
</td></tr>

<tr><td style="padding:18px 28px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f9fafb;border:1px solid #eaecf0;border-radius:10px">
<tr><td style="padding:16px 18px">
<div style="font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#98a2b3;padding-bottom:4px">Product</div>
<div style="font-size:15px;font-weight:700;color:#101828;line-height:1.45">${escapeHtml(product)}</div>
</td></tr>
<tr><td style="padding:0 18px 16px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${chips.map(chipCell).join("")}</tr></table>
</td></tr>
</table>
</td></tr>

<tr><td style="padding:18px 28px 0">${paragraphs.slice(1).map((x) => `<p style="margin:0 0 10px;font-size:15px;line-height:1.6">${escapeHtml(x)}</p>`).join("")}</td></tr>

<tr><td style="padding:20px 28px 0">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="background:${accent};border-radius:8px"><a href="mailto:${escapeHtml(clean(settings.replyTo) || clean(brand.email))}?subject=${encodeURIComponent("Re: " + subject)}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none">Reply about this renewal</a></td>
</tr></table>
</td></tr>

<tr><td style="padding:18px 28px 24px;font-size:14px;line-height:1.6">
${contactLine ? `<p style="margin:0 0 12px">${escapeHtml(contactLine)}</p>` : ""}
<p style="margin:0">Regards,<br>${escapeHtml(signOff).replace(/\n/g, "<br>")}</p>
</td></tr>

<tr><td style="padding:0 28px 18px">${reviewInviteHtml(reviewUrlFor(settings), reviewPalette(accent), escapeHtml, reviewBadgeUrl())}</td></tr>

<tr><td style="border-top:1px solid #eaecf0;padding:16px 28px;background:#fcfcfd">
<div style="font-size:13px;font-weight:700;color:#101828">${escapeHtml(company)}</div>
${officeLines}
${phone || site ? `<div style="font-size:12px;color:#667085;padding-top:3px">${escapeHtml(phone)}${phone && site ? " &middot; " : ""}${site ? `<a href="${escapeHtml(site)}" style="color:${accent};text-decoration:none">${escapeHtml(clean(brand.website))}</a>` : ""}</div>` : ""}
${strip ? `<div style="padding-top:14px">${strip}</div>` : ""}
</td></tr>

</table>
<div style="font-size:11px;color:#98a2b3;padding:12px;line-height:1.6;max-width:600px">${escapeHtml(notice)}</div>
</td></tr></table></body></html>`;

  return { subject, text, html };
}

/**
 * The account owner's digest for the morning.
 *
 * @param {Array} items  one per renewal told today:
 *                       { sub, step, customerName, channels: string[], blocked: string[] }
 * @param {string} today yyyy-mm-dd
 * @param {object} settings
 * @returns {{subject: string, text: string, html: string}|null} null when there is nothing to say
 */
export function renderOwnerDigest(items = [], today = "", settings = {}) {
  /* NO EMAIL ON A QUIET MORNING. Most mornings nothing is due — the rules
     are "exactly on the day" — and a daily "nothing to report" is the
     fastest way to teach somebody to filter the sender. */
  if (!items.length) return null;

  const company = companyName(settings);
  /* Soonest first, so the seven-day row is the one at the top of the mail. */
  const sorted = [...items].sort((a, b) => a.step - b.step);
  const urgent = sorted.filter((i) => i.step === 7).length;

  const subject = urgent
    ? `${urgent} renewal${urgent === 1 ? "" : "s"} expiring within a week`
    : `${sorted.length} renewal${sorted.length === 1 ? "" : "s"} coming up`;

  /* WHAT THIS NOTE IS, honestly. It used to end "these reminders went to
     the customer automatically" on every digest — including one whose rows
     say NOT TOLD in red, which made the last sentence contradict the list
     directly above it. A summary that is wrong about its own contents is
     worse than no summary. */
  const missed = sorted.filter((i) => !i.channels?.length).length;
  const closing = missed === sorted.length
    ? `None of these reached the customer. Each row says why; all of them need you.`
    : missed
      ? `These reminders went to the customer automatically — except ${missed} of them, marked above, `
        + `which reached nobody and need you.`
      : "These reminders went to the customer automatically. This note is so you know before they reply.";

  const line = (i) => {
    const who = clean(i.customerName) || "Customer not named on the record";
    const what = productLabel(i.sub);
    /* WHAT THE CUSTOMER ACTUALLY RECEIVED, not what was intended. A row
       reading "nothing sent" with the reason is the only way the owner
       learns that a customer has no email address on file — and that is a
       thing only they can fix. */
    const told = i.channels?.length
      ? `told by ${i.channels.join(" and ")}`
      : `NOT TOLD — ${i.blocked?.join("; ") || "no channel available"}`;
    return `${i.step} days — ${who}: ${what}, ends ${fmtDate(i.sub?.expiryDate)} (${told}). ${STEP_WORDING[i.step]?.owner ?? ""}`;
  };

  const text = [
    `Renewals reminded today, ${fmtDate(today)}:`,
    "",
    ...sorted.map((i) => `• ${line(i)}`),
    "",
    closing,
    "",
    automatedNotice("internal", company),
  ].join("\n");

  const row = (i) => {
    const accent = ACCENT[i.step] ?? "#1f4fd1";
    const nothingSent = !i.channels?.length;
    return `<tr><td style="padding:10px 0;border-bottom:1px solid #eaecf0">
<div style="font-size:13px"><span style="display:inline-block;min-width:62px;font-weight:700;color:${accent}">${i.step} days</span>
<span style="font-weight:600;color:#101828">${escapeHtml(clean(i.customerName) || "Customer not named on the record")}</span></div>
<div style="font-size:13px;color:#475467;margin:2px 0 0 62px">${escapeHtml(productLabel(i.sub))} — ends ${escapeHtml(fmtDate(i.sub?.expiryDate))}</div>
<div style="font-size:12px;margin:2px 0 0 62px;color:${nothingSent ? "#b42318" : "#667085"}">${escapeHtml(
      nothingSent ? `Not told — ${i.blocked?.join("; ") || "no channel available"}` : `Told by ${i.channels.join(" and ")}`,
    )}</div>
<div style="font-size:12px;color:#667085;margin:2px 0 0 62px">${escapeHtml(STEP_WORDING[i.step]?.owner ?? "")}</div>
</td></tr>`;
  };

  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#344054">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4e7ec">
<tr><td style="padding:24px 28px 4px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#475467;font-weight:700">Renewals reminded today</div>
<p style="margin:10px 0 0;font-size:13px;color:#667085">${escapeHtml(fmtDate(today))}</p>
</td></tr>
<tr><td style="padding:8px 28px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${sorted.map(row).join("\n")}
</table></td></tr>
<tr><td style="padding:0 28px 24px;font-size:13px;color:#667085;line-height:1.6">
${escapeHtml(closing)}
</td></tr>
</table>
<div style="font-size:11px;color:#98a2b3;padding:12px">${escapeHtml(automatedNotice("internal", company))}</div>
</td></tr></table></body></html>`;

  return { subject, text, html };
}

/** Every step has wording, so a step cannot be added without a message. */
export const STEPS_WITH_WORDING = RENEWAL_STEPS.filter((s) => !!STEP_WORDING[s]);
