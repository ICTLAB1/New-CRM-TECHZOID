import { escapeHtml } from "./html.mjs";
import { reviewBadgeUrl, reviewInviteHtml, reviewInviteText, reviewUrlFor } from "./reviewInvite.mjs";
import { partnerStripHtml, partnerStripUrl } from "./partnerStrip.mjs";
import { automatedNotice } from "./automatedNotice.mjs";
import { publicOrigin } from "../functions/portal-link.mjs";
import { footerBandHtml, letterheadCompany, letterheadHtml, partnerWallHtml, registrationLine, WIDE } from "./letterhead.mjs";
import { daysBetween, outstandingOf } from "./paymentRules.mjs";
import { TEMPLATES, buildParams, waAmount } from "./whatsappTemplates.mjs";

/**
 * The words of a payment reminder — email and WhatsApp.
 *
 * Polite before the due date, plain on it, firmer as the bill ages. Never
 * rude: these go to customers we want to keep. Every message carries the
 * amount, the invoice number and the due date, so a customer's accounts
 * person can act on it without opening anything else.
 */

export const DEFAULT_BANK = {
  bankName: "HDFC Bank",
  accountName: "TechZoid Technologies Private Limited",
  accountNumber: "50200058982457",
  ifsc: "HDFC0000331",
};

export const DEFAULT_TEMPLATES = {
  upcoming: "payment_due_reminder",
  due: "payment_due_reminder",
  overdue: "payment_overdue_reminder",
  firm: "payment_overdue_reminder",
  /* There is no separate "final" template approved in Meta. A template that
     is not approved is not sent — Meta rejects it outright — so the firmest
     reminder uses the overdue one, which carries the number of days overdue
     and so reads more pointedly the longer a bill has been owed. The words
     cannot be made firmer than the approved wording from here; that is what
     the approval is. */
  final: "payment_overdue_reminder",
};

/* The strip's colours, from this email's own palette. The accent matches
   the body text's own emphasis rather than introducing a second one. */
const REVIEW_PALETTE = { accent: "#1f4fd1", ink: "#101828", muted: "#667085", rule: "#eaecf0", tint: "#f9fafb" };

export function money(amount, currency = "INR") {
  const code = String(currency || "INR").toUpperCase();
  try {
    return new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
      style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(Number(amount) || 0);
  } catch {
    return `${code} ${(Number(amount) || 0).toFixed(2)}`;
  }
}

export function fmtDate(iso) {
  const t = Date.parse(String(iso).slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(t)) return String(iso ?? "");
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(t);
}

/** Who the message greets: the person, then the company, then "Sir/Madam". */
export function greetingName(row) {
  return String(row.contact_name ?? "").trim() || String(row.customer_name ?? "").trim() || "Sir/Madam";
}

function lines(tone, days, f) {
  switch (tone) {
    case "upcoming":
      return {
        subject: `Payment reminder: Invoice ${f.invoice} due on ${f.due}`,
        opening: `This is a friendly reminder that payment for invoice ${f.invoice} dated ${f.invoiceDate} falls due on ${f.due}.`,
        ask: `We would be grateful if you could schedule the payment of ${f.outstanding} on or before the due date.`,
      };
    case "due":
      return {
        subject: `Payment due today: Invoice ${f.invoice}`,
        opening: `Payment for invoice ${f.invoice} dated ${f.invoiceDate} is due today (${f.due}).`,
        ask: `Kindly arrange the payment of ${f.outstanding} at the earliest. If it has already been processed, please share the UTR/reference so we can update our records.`,
      };
    case "overdue":
      return {
        subject: `Payment overdue: Invoice ${f.invoice} (${days} days)`,
        opening: `Our records show that payment for invoice ${f.invoice}, due on ${f.due}, is now ${days} days overdue.`,
        ask: `We request you to release the outstanding amount of ${f.outstanding} at the earliest. If the payment has already been made, please share the transaction reference and ignore this reminder.`,
      };
    case "firm":
      return {
        subject: `Second reminder: ${f.outstanding} overdue on Invoice ${f.invoice}`,
        opening: `Despite our earlier reminders, payment for invoice ${f.invoice} (due ${f.due}) remains outstanding and is now ${days} days overdue.`,
        ask: `We request you to clear the outstanding amount of ${f.outstanding} within the next few days, or let us know a firm payment date. If there is any issue with the invoice, please tell us so we can resolve it quickly.`,
      };
    default:
      return {
        subject: `Urgent: Invoice ${f.invoice} is ${days} days overdue`,
        opening: `Payment for invoice ${f.invoice} (due ${f.due}) is now ${days} days overdue, and the amount of ${f.outstanding} is still outstanding.`,
        ask: `We request your immediate attention to clear this amount. Please confirm a payment date by reply, or call us so we can resolve any open issue. Continued delay may affect credit terms on future orders.`,
      };
  }
}

/**
 * @param {object} row       a payment_bills row
 * @param {string} tone      upcoming | due | overdue | firm | final
 * @param {string} today     yyyy-mm-dd
 * @param {object} settings  the company's tracker settings
 */
/*
 * ── NO REVIEW INVITATION ON THIS ONE ─────────────────────────────────
 *
 * Every other customer email carries the "review us on Google" strip. The
 * chaser does not, at the company's instruction and for the obvious
 * reason: "you owe us a lakh and eighteen thousand" and "would you say
 * something nice about us in public" do not belong in one message. A
 * customer who is late because they are unhappy has just been handed the
 * form, and one who is late because somebody is on leave is being asked
 * for a favour at the worst possible moment.
 *
 * The ACKNOWLEDGEMENT below keeps it. That one goes out when the money has
 * arrived, which is the best moment there is to ask.
 */
/**
 * The letterhead, when the caller supplied the company settings row.
 *
 * THESE MESSAGES READ A DIFFERENT SETTINGS TABLE. Payment reminders are
 * configured in `payment_tracker_settings`, which carries the schedule and
 * the wording and no company block at all — no name, no addresses, no
 * GSTIN. So the caller passes the company `settings` row alongside it, and
 * without one these fall back to the plain header they had rather than
 * printing a letterhead with the company's name missing from it.
 */
function head(brand, accent) {
  const lh = letterheadCompany(brand, publicOrigin());
  if (!lh.name) return { top: `<tr><td style="height:4px;background:${accent}"></td></tr>`, foot: "" };
  return {
    top: `${letterheadHtml(lh)}
<tr><td style="padding:14px 28px 0"><div style="height:3px;background:${accent};font-size:0;line-height:0">&nbsp;</div></td></tr>`,
    foot: `${partnerWallHtml(lh)}${footerBandHtml(lh, registrationLine(lh))}`,
  };
}

export function renderReminderEmail(row, tone, today, settings = {}, brand = {}) {
  const currency = row.currency || "INR";
  const outstanding = outstandingOf({ amount: row.amount, amountPaid: row.amount_paid });
  const paidSome = (Number(row.amount_paid) || 0) > 0;
  const days = Math.max(0, daysBetween(String(row.due_date).slice(0, 10), today));
  /* THE COMPANY'S REAL NAME WHEN WE HAVE IT. `settings` here is the
     payment tracker's own row, where `companyName` is usually unset — so
     this fell through to a hardcoded "Pvt. Ltd." while the letterhead
     above it, built from the company row, said "Private Limited". Two
     spellings of one company, eleven lines apart, in the same email. */
  const company = String(
    settings.companyName || brand?.company?.name || "TechZoid Technologies Pvt. Ltd.",
  ).trim();
  const bank = { ...DEFAULT_BANK, ...(settings.bank ?? {}) };
  /* The partner badges, under the sign-off, as on every other kind of mail
     the CRM sends. Note this reminder carries NO review invitation — that
     was taken out deliberately; chasing money and asking for a public
     rating in the same message is the wrong thing to put in front of
     somebody. The badges are a signature, not an ask, so they stay. */
  const strip = partnerStripHtml(partnerStripUrl(settings.company ?? {}), escapeHtml);
  const f = {
    invoice: String(row.invoice_no),
    invoiceDate: fmtDate(row.invoice_date),
    due: fmtDate(row.due_date),
    outstanding: money(outstanding, currency),
  };
  const words = lines(tone, days, f);

  /* SAYS A MACHINE SENT IT, on a message that chases somebody for money.
     Without the line a reminder reads as an accusation to a customer whose
     transfer has not been matched yet — and these go out on a schedule, at
     an hour when nobody is watching. The second sentence is what actually
     helps when that happens. */
  const reminderNotice = automatedNotice("payment-reminder", company);
  const name = greetingName(row);
  const contactLine = String(settings.contactLine || "").trim();
  const signOff = String(settings.signOff || `Accounts Team\n${company}`).trim();

  const facts = [
    ["Invoice no.", f.invoice],
    ["Invoice date", f.invoiceDate],
    ["Due date", f.due],
    ["Invoice amount", money(row.amount, currency)],
    ...(paidSome ? [["Received so far", money(row.amount_paid, currency)]] : []),
    ["Amount outstanding", f.outstanding],
  ];
  const bankRows = [
    ["Bank", bank.bankName],
    ["Account name", bank.accountName],
    ["Account no.", bank.accountNumber],
    ["IFSC", bank.ifsc],
    ...(bank.upi ? [["UPI", bank.upi]] : []),
  ].filter(([, v]) => String(v ?? "").trim());

  const text = [
    `Dear ${name},`,
    "",
    words.opening,
    "",
    ...facts.map(([k, v]) => `${k}: ${v}`),
    "",
    words.ask,
    "",
    ...(bankRows.length ? ["Bank details for payment:", ...bankRows.map(([k, v]) => `${k}: ${v}`), ""] : []),
    ...(contactLine ? [contactLine, ""] : []),
    "Thank you for your business.",
    "",
    "Regards,",
    signOff,
    "",
    reminderNotice,
  ].join("\n");

  const accent = tone === "final" ? "#b42318" : tone === "firm" ? "#b54708" : "#1f4fd1";
  const letter = head(brand, accent);

  const tr = ([k, v], strong) =>
    `<tr><td style="padding:6px 0;color:#667085;font-size:13px">${escapeHtml(k)}</td>` +
    `<td style="padding:6px 0;text-align:right;font-size:13px;${strong ? "font-weight:700;color:#101828" : "color:#344054"}">${escapeHtml(v)}</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#344054">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${letter.foot ? WIDE : 560}px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4e7ec">
${letter.top}
<tr><td style="padding:${letter.foot ? "16px" : "26px"} 28px 8px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${accent};font-weight:700">${escapeHtml(tone === "upcoming" ? "Payment reminder" : tone === "due" ? "Payment due today" : "Payment overdue")}</div>
<p style="margin:16px 0 0;font-size:14px;line-height:1.6">Dear ${escapeHtml(name)},</p>
<p style="margin:12px 0 0;font-size:14px;line-height:1.6">${escapeHtml(words.opening)}</p>
</td></tr>
<tr><td style="padding:12px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eaecf0;border-bottom:1px solid #eaecf0">
${facts.map((r, i) => tr(r, i === facts.length - 1)).join("\n")}
</table>
</td></tr>
<tr><td style="padding:4px 28px 8px"><p style="margin:0;font-size:14px;line-height:1.6">${escapeHtml(words.ask)}</p></td></tr>
${bankRows.length ? `<tr><td style="padding:12px 28px"><div style="background:#f9fafb;border:1px solid #eaecf0;border-radius:8px;padding:12px 14px">
<div style="font-size:12px;font-weight:700;color:#475467;margin-bottom:4px">Bank details for payment</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${bankRows.map((r) => tr(r, false)).join("")}</table></div></td></tr>` : ""}
<tr><td style="padding:8px 28px 26px;font-size:14px;line-height:1.6">
${contactLine ? `<p style="margin:0 0 12px">${escapeHtml(contactLine)}</p>` : ""}
<p style="margin:0">Thank you for your business.</p>
<p style="margin:12px 0 0">Regards,<br>${escapeHtml(signOff).replace(/\n/g, "<br>")}</p>
${letter.foot || !strip ? "" : `<div style="padding-top:16px">${strip}</div>`}
</td></tr>
${letter.foot}
</table>
<div style="font-size:11px;color:#98a2b3;padding:12px;line-height:1.6">${escapeHtml(reminderNotice)}</div>
</td></tr></table></body></html>`;

  return { subject: words.subject, text, html };
}

/**
 * The acknowledgement a customer gets the moment a payment is recorded.
 *
 * THE OPPOSITE JOB FROM A REMINDER, and written like it: it asks for
 * nothing, it leads with the thanks rather than the figures, and it
 * carries no bank details — a message about money already received that
 * repeats where to send money is the shape of every payment-redirection
 * fraud, and a customer who has just paid should not have to wonder.
 *
 * It does carry the reference the customer gave, because the one real
 * question behind "did you get my payment" is "did you match it to the
 * right invoice", and showing the UTR back answers it without a reply.
 *
 * WHAT IT IS NOT. Not a receipt voucher, not a tax invoice, and it says
 * so: under GST those are documents with their own rules, and a cheerful
 * email that a customer's accounts team files as one is a problem for
 * them at assessment. The line is small and it is not optional.
 *
 * @param {object} r         the payment, as recorded
 * @param {object} settings  the company's tracker settings
 */
export function renderThanksEmail(r, settings = {}, brand = {}) {
  const currency = r.currency || "INR";
  const amount = Number(r.amount) || 0;
  const received = Number(r.amount_paid) || 0;
  const now = Number(r.paid_now) || 0;
  /* Rounded to the paisa before it is called settled: a float that lands
     0.004 short must not print a balance of "0.00" and call it open. */
  const balance = Math.max(0, Math.round((amount - received) * 100) / 100);
  const settled = amount > 0 && balance < 0.005;
  const name = greetingName(r);
  /* THE COMPANY'S REAL NAME WHEN WE HAVE IT. `settings` here is the
     payment tracker's own row, where `companyName` is usually unset — so
     this fell through to a hardcoded "Pvt. Ltd." while the letterhead
     above it, built from the company row, said "Private Limited". Two
     spellings of one company, eleven lines apart, in the same email. */
  const company = String(
    settings.companyName || brand?.company?.name || "TechZoid Technologies Pvt. Ltd.",
  ).trim();
  const contactLine = String(settings.contactLine || "").trim();
  const signOff = String(settings.signOff || `Accounts Team\n${company}`).trim();
  const invoice = String(r.invoice_no ?? "");
  /* The partner badges, under the sign-off, as on every other kind of mail
     the CRM sends. Payment settings are their own table and carry no
     company block, so this normally falls through to the hosted artwork. */
  const strip = partnerStripHtml(partnerStripUrl(settings.company ?? {}), escapeHtml);

  const opening = settled
    ? `Thank you. We have received your payment of ${money(now, currency)} against invoice ${invoice}, which is now settled in full.`
    : `Thank you. We have received your payment of ${money(now, currency)} against invoice ${invoice}.`;
  const closing = settled
    ? "We appreciate your promptness, and we look forward to working with you again."
    : `A balance of ${money(balance, currency)} remains outstanding on this invoice.`;

  const facts = [
    ["Invoice no.", invoice],
    ["Payment received", money(now, currency)],
    ["Received on", fmtDate(r.paid_on)],
    ...(String(r.method ?? "").trim() ? [["Mode", String(r.method).trim()]] : []),
    ...(String(r.reference ?? "").trim() ? [["Reference", String(r.reference).trim()]] : []),
    ...(amount > 0 ? [["Invoice amount", money(amount, currency)]] : []),
    ...(amount > 0 && received !== now ? [["Total received", money(received, currency)]] : []),
    ...(amount > 0 ? [["Balance", money(balance, currency)]] : []),
  ];

  /* The same line every automatic message carries, then the sentence that
     is specific to this one: under GST a receipt voucher and a tax invoice
     are documents with their own rules, and a cheerful email a customer's
     accounts team files as one is a problem for them at assessment. */
  const NOTE = automatedNotice("payment-receipt", company)
    + " It is not a tax invoice or a receipt voucher under GST.";

  const subject = settled
    ? `Payment received with thanks — Invoice ${invoice}`
    : `Payment received — Invoice ${invoice}`;

  const text = [
    `Dear ${name},`,
    "",
    opening,
    "",
    ...facts.map(([k, v]) => `${k}: ${v}`),
    "",
    closing,
    "",
    ...(contactLine ? [contactLine, ""] : []),
    "Regards,",
    signOff,
    ...(reviewInviteText(reviewUrlFor(settings)) ? ["", reviewInviteText(reviewUrlFor(settings))] : []),
    "",
    NOTE,
  ].join("\n");

  const accent = "#067647";
  const letter = head(brand, accent);
  const tr = ([k, v], strong) =>
    `<tr><td style="padding:6px 0;color:#667085;font-size:13px">${escapeHtml(k)}</td>` +
    `<td style="padding:6px 0;text-align:right;font-size:13px;${strong ? "font-weight:700;color:#101828" : "color:#344054"}">${escapeHtml(v)}</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#344054">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:${letter.foot ? WIDE : 560}px;background:#ffffff;border-radius:10px;overflow:hidden;border:1px solid #e4e7ec">
${letter.top}
<tr><td style="padding:${letter.foot ? "16px" : "26px"} 28px 8px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${accent};font-weight:700">${escapeHtml(settled ? "Payment received in full" : "Payment received")}</div>
<p style="margin:16px 0 0;font-size:14px;line-height:1.6">Dear ${escapeHtml(name)},</p>
<p style="margin:12px 0 0;font-size:14px;line-height:1.6">${escapeHtml(opening)}</p>
</td></tr>
<tr><td style="padding:12px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eaecf0;border-bottom:1px solid #eaecf0">
${facts.map((row, i) => tr(row, i === 1 || (amount > 0 && i === facts.length - 1))).join("\n")}
</table>
</td></tr>
<tr><td style="padding:8px 28px 26px;font-size:14px;line-height:1.6">
<p style="margin:0">${escapeHtml(closing)}</p>
${contactLine ? `<p style="margin:12px 0 0">${escapeHtml(contactLine)}</p>` : ""}
<p style="margin:12px 0 0">Regards,<br>${escapeHtml(signOff).replace(/\n/g, "<br>")}</p>
${letter.foot || !strip ? "" : `<div style="padding-top:16px">${strip}</div>`}
</td></tr>
<tr><td style="padding:0 28px 22px">${reviewInviteHtml(reviewUrlFor(settings), REVIEW_PALETTE, escapeHtml, reviewBadgeUrl())}</td></tr>
${letter.foot}
</table>
<div style="font-size:11px;color:#98a2b3;padding:12px">${escapeHtml(NOTE)}</div>
</td></tr></table></body></html>`;

  return { subject, text, html, settled, balance };
}

/**
 * WhatsApp: which approved template this reminder is, and what goes in its
 * blanks.
 *
 * THE BLANKS ARE FILLED BY THE APPROVED DEFINITION, not by a list written
 * here. Meta counts the placeholders in the wording it approved and refuses
 * the message when the count does not match — so the overdue reminder, which
 * has five blanks because it names the number of days, cannot be sent with
 * the four this used to pass. It was, until this was written: every overdue
 * reminder would have been refused by Meta with "the number of parameters
 * does not match". `buildParams` reads the approved definition, so the two
 * cannot disagree.
 *
 * A TEMPLATE NAME SOMEBODY TYPED IN SETTINGS is still honoured, and then the
 * old four values are used, because nothing here knows what that template's
 * wording expects.
 */
export function whatsappFor(row, tone, settings = {}, today = "") {
  const names = { ...DEFAULT_TEMPLATES, ...(settings.waTemplates ?? {}) };
  const templateName = String(names[tone] || DEFAULT_TEMPLATES[tone] || "").trim();
  const outstanding = outstandingOf({ amount: row.amount, amountPaid: row.amount_paid });
  const dueOn = String(row.due_date ?? "").slice(0, 10);

  if (TEMPLATES[templateName]) {
    const { values } = buildParams(templateName, {
      customer: greetingName(row),
      invoiceNo: String(row.invoice_no ?? ""),
      /* WITH ITS CURRENCY, like the fallback below has always done.
         This branch used to pass the bare number and let the template
         group the digits, which was right only while every bill was in
         rupees. The two branches disagreed, and the one that disagreed
         wrongly was this one -- the branch that reaches real customers
         through an approved template. A dirham bill went out reading
         "1,18,000" with nothing to say it was not rupees. */
      /* waAmount, NOT this file's money(): that one is for the emails,
         where a symbol and paise belong. On WhatsApp a symbol can arrive
         mis-encoded on a handset, and paise on a reminder read as noise.
         "INR 1,18,000", the same shape every other template sends. */
      amount: waAmount(outstanding, row.currency || "INR"),
      dueOn,
      /* Nothing when the day is not known, so the template's own fallback is
         used rather than a confident "0 days overdue". */
      daysOverdue: today ? Math.max(0, daysBetween(dueOn, String(today).slice(0, 10))) : "",
    });
    return { templateName, bodyValues: values };
  }

  return {
    templateName,
    bodyValues: [
      greetingName(row),
      String(row.invoice_no),
      money(outstanding, row.currency || "INR"),
      fmtDate(row.due_date),
    ],
  };
}

/** The morning summary for the team. */
export function renderDigest(rows, today, settings = {}) {
  const items = rows.map((r) => ({
    row: r,
    days: daysBetween(String(r.due_date).slice(0, 10), today),
    outstanding: outstandingOf({ amount: r.amount, amountPaid: r.amount_paid }),
  })).filter((x) => x.outstanding > 0);

  const overdue = items.filter((x) => x.days > 0).sort((a, b) => b.days - a.days);
  const dueToday = items.filter((x) => x.days === 0);
  const dueWeek = items.filter((x) => x.days < 0 && x.days >= -7).sort((a, b) => b.days - a.days);

  const sum = (list) => {
    const by = {};
    for (const x of list) by[x.row.currency || "INR"] = (by[x.row.currency || "INR"] ?? 0) + x.outstanding;
    return Object.entries(by).map(([c, v]) => money(v, c)).join(" + ") || money(0);
  };

  const section = (title, list, colour) => list.length === 0 ? "" : `
<h3 style="margin:22px 0 8px;font-size:14px;color:${colour}">${escapeHtml(title)} — ${list.length} bill(s), ${escapeHtml(sum(list))}</h3>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border-collapse:collapse">
${list.map((x) => `<tr style="border-bottom:1px solid #eaecf0">
<td style="padding:6px 0">${escapeHtml(x.row.customer_name)}<div style="color:#98a2b3;font-size:12px">${escapeHtml(x.row.invoice_no)} · due ${escapeHtml(fmtDate(x.row.due_date))}</div></td>
<td style="padding:6px 0;text-align:right;white-space:nowrap">${escapeHtml(money(x.outstanding, x.row.currency || "INR"))}<div style="color:#98a2b3;font-size:12px">${x.days > 0 ? `${x.days}d overdue` : x.days === 0 ? "due today" : `in ${-x.days}d`}</div></td></tr>`).join("")}
</table>`;

  const total = overdue.length + dueToday.length + dueWeek.length;
  const subject = `Payments: ${overdue.length} overdue (${sum(overdue)}), ${dueToday.length} due today — ${fmtDate(today)}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Segoe UI,Arial,sans-serif;color:#344054">
<div style="max-width:620px;margin:0 auto;padding:24px 12px"><div style="background:#fff;border:1px solid #e4e7ec;border-radius:10px;padding:24px 26px">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#1f4fd1;font-weight:700">Payment Tracker · ${escapeHtml(fmtDate(today))}</div>
<h2 style="margin:8px 0 0;font-size:20px;color:#101828">${escapeHtml(sum(items))} outstanding across ${items.length} bill(s)</h2>
${total === 0 ? `<p style="font-size:14px">Nothing overdue or due this week.</p>` : ""}
${section("Overdue", overdue, "#b42318")}
${section("Due today", dueToday, "#b54708")}
${section("Due in the next 7 days", dueWeek, "#1f4fd1")}
${settings.appUrl ? `<p style="margin:22px 0 0;font-size:13px"><a href="${escapeHtml(settings.appUrl)}" style="color:#1f4fd1">Open the Payment Tracker</a></p>` : ""}
<p style="margin:18px 0 0;font-size:11px;color:#98a2b3">${escapeHtml(automatedNotice("internal"))}</p>
</div></div></body></html>`;
  const text = [
    subject, "",
    ...overdue.map((x) => `OVERDUE ${x.days}d — ${x.row.customer_name} — ${x.row.invoice_no} — ${money(x.outstanding, x.row.currency || "INR")}`),
    ...dueToday.map((x) => `DUE TODAY — ${x.row.customer_name} — ${x.row.invoice_no} — ${money(x.outstanding, x.row.currency || "INR")}`),
    ...dueWeek.map((x) => `Due in ${-x.days}d — ${x.row.customer_name} — ${x.row.invoice_no} — ${money(x.outstanding, x.row.currency || "INR")}`),
    "",
    /* Internal, but it is still a message nobody typed, and the people who
       get it every morning should not wonder who sent it. */
    automatedNotice("internal"),
  ].join("\n");
  return { subject, html, text, count: total };
}
