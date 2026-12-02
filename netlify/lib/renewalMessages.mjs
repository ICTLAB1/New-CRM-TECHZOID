import { escapeHtml } from "./html.mjs";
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
 * The customer's renewal email.
 *
 * @param {object} args
 * @param {object} args.sub       the subscription's `data`
 * @param {number} args.step      60, 30 or 7
 * @param {object} args.customer  the customer row, for the greeting
 * @param {object} args.settings  the company's settings row data
 */
export function renderRenewalEmail({ sub = {}, step, customer = {}, settings = {} }) {
  if (!STEP_WORDING[step]) throw new Error(`There is no renewal step at ${step} days.`);
  const words = STEP_WORDING[step];
  const company = clean(settings.companyName) || "TechZoid Technologies Pvt. Ltd.";
  const product = productLabel(sub);
  const expires = fmtDate(sub.expiryDate);
  const seats = seatsLabel(sub);
  const d = customer?.data ?? customer ?? {};
  const name = greetingName({
    contact_name: clean(d.contact) || clean(d.contactName),
    customer_name: clean(d.company) || clean(sub.customerName),
  });

  const subject = `${product}: ${words.subject}`;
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
    opening,
    "",
    ...facts.map(([k, v]) => `${k}: ${v}`),
    "",
    ask,
    "",
    ...(contactLine ? [contactLine, ""] : []),
    "Regards,",
    signOff,
    "",
    notice,
  ].join("\n");

  const accent = ACCENT[step] ?? "#1f4fd1";
  const tr = ([k, v], strong) =>
    `<tr><td style="padding:6px 0;color:#667085;font-size:13px">${escapeHtml(k)}</td>`
    + `<td style="padding:6px 0;text-align:right;font-size:13px;${strong ? "font-weight:700;color:#101828" : "color:#344054"}">${escapeHtml(v)}</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#344054">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4e7ec">
<tr><td style="height:4px;background:${accent}"></td></tr>
<tr><td style="padding:26px 28px 8px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${accent};font-weight:700">Renewal reminder</div>
<p style="margin:16px 0 0;font-size:14px;line-height:1.6">Dear ${escapeHtml(name)},</p>
<p style="margin:12px 0 0;font-size:14px;line-height:1.6">${escapeHtml(opening)}</p>
</td></tr>
<tr><td style="padding:12px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eaecf0;border-bottom:1px solid #eaecf0">
${facts.map((r, i) => tr(r, i === facts.length - 1)).join("\n")}
</table>
</td></tr>
<tr><td style="padding:4px 28px 8px"><p style="margin:0;font-size:14px;line-height:1.6">${escapeHtml(ask)}</p></td></tr>
<tr><td style="padding:8px 28px 26px;font-size:14px;line-height:1.6">
${contactLine ? `<p style="margin:0 0 12px">${escapeHtml(contactLine)}</p>` : ""}
<p style="margin:0">Regards,<br>${escapeHtml(signOff).replace(/\n/g, "<br>")}</p>
</td></tr>
</table>
<div style="font-size:11px;color:#98a2b3;padding:12px;line-height:1.6">${escapeHtml(notice)}</div>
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

  const company = clean(settings.companyName) || "TechZoid Technologies Pvt. Ltd.";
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
