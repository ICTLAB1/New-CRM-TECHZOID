/**
 * ── MOSTLY DEAD. DO NOT SEND THROUGH THIS. ───────────────────────────
 *
 * `SENDER_URL`, `planTaxInvoice` and `senderRequest` built a request for
 * a relay at wa.techzoidtechnologies.com, keyed by WA_SENDER_API_KEY.
 * That is why tax invoices never reached anybody: the key was never set,
 * the relay needed CRM_PUBLIC_URL to build a public link for Meta to
 * fetch, and the handler returned 500 before any request was made.
 *
 * Invoices now go to the Graph API — see lib/invoiceWhatsApp.mjs and
 * functions/whatsapp-tax-invoice.mjs, which hand Meta the PDF itself
 * rather than a link to it. Nothing calls the three names above any
 * more, and nothing should. `invoiceFilename` below is still used.
 *
 * The rest is kept only because its tests document the approved wording.
 *
 * The Meta-approved WhatsApp template for an issued tax invoice.
 *
 * ── THE TEMPLATE IS FIXED ────────────────────────────────────────────
 *
 * `tax_invoice_notification`, UTILITY, language "en", approved by Meta:
 *
 *   Header  DOCUMENT — the invoice PDF
 *   Body    "Hello {{1}}, your tax invoice {{2}} dated {{3}} for INR {{4}}
 *            is attached above as a PDF. Payment is due by {{5}}. For any
 *            clarification on this invoice, please use the buttons below."
 *   Footer  TechZoid Technologies Private Limited
 *   Button  Call accounts — static
 *
 * NOTHING HERE MAY CHANGE THE WORDING. Only the five values are ours, and
 * a template whose text is edited stops matching what Meta approved and is
 * rejected at send time.
 *
 * ── UTILITY, AND IT HAS TO STAY UTILITY ──────────────────────────────
 *
 * This template is for an ISSUED INVOICE and nothing else. Using it for a
 * renewal, an AMC, an offer or a payment nudge is what gets a template
 * re-categorised as MARKETING — which costs more, needs its own opt-in,
 * and can take the whole number's quality rating down with it.
 *
 * ── WHAT MAY GO IN A VARIABLE ────────────────────────────────────────
 *
 * Meta rejects a parameter containing a newline, a tab, four or more
 * consecutive spaces, or the characters # and %. "INR" is already in the
 * approved text, so an amount carrying ₹ or "INR" would print it twice.
 * Every value is cleaned through `safeVariable`, and an empty one stops
 * the send rather than going out as a blank in a sentence.
 */

export const TAX_INVOICE_TEMPLATE = "tax_invoice_notification";
export const TAX_INVOICE_LANGUAGE = "en";

/* WHERE THE SENDER LIVES IS NOT HERE. This file used to export its own
   SENDER_URL, identical to waRelay's RELAY_URL. Two constants for one
   endpoint is one that gets moved and one that does not — and the
   handler reading the stale one posts invoices into the air. The
   address belongs with the function that sends. */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * A value Meta will accept.
 *
 * The forbidden characters are removed rather than the value rejected: a
 * customer legitimately called "A & B #2 Traders" should still get their
 * invoice, under a name with the hash taken out, rather than nothing.
 * `₹` and a leading "INR" go for a different reason — the approved text
 * already says INR, and "for INR ₹2,21,250" is the kind of detail an
 * accounts department screenshots.
 */
export function safeVariable(value) {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[#%]/g, "")
    .replace(/[₹$€£]/g, "")
    .replace(/\bINR\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * "17 December 2026" from an ISO date.
 *
 * NOTHING IS INVENTED. An unparseable or empty date comes back empty, and
 * an empty value stops the send — a tax invoice naming the wrong date is
 * worse than one that did not go.
 */
export function templateDate(value) {
  const text = String(value ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (!match) return "";
  const [, y, m, d] = match;
  const month = MONTHS[Number(m) - 1];
  if (!month) return "";
  const day = Number(d);
  if (!day || day > 31) return "";
  return `${day} ${month} ${y}`;
}

/**
 * "2,21,250" — Indian grouping, no symbol, no currency word.
 *
 * PAISE ARE KEPT WHERE THERE ARE ANY. Rounding 1,999.50 to 2,000 on a tax
 * document is a figure that disagrees with the PDF attached above it.
 * Whole amounts print whole, as the approved example does.
 */
export function templateAmount(value) {
  /* Number("") and Number(null) are both 0, so an empty amount would
     otherwise print as "INR 0" on a tax invoice. The shape is checked
     before the conversion, and nil is not an invoice total — it is a
     record with something missing from it. */
  if (value === null || value === undefined) return "";
  const text = typeof value === "number" ? String(value) : String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return "";
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return "";

  const paise = Math.round(n * 100) % 100;
  const whole = Math.floor(Math.round(n * 100) / 100);

  /* Indian grouping: the last three digits, then pairs. */
  const digits = String(whole);
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const grouped = rest
    ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}`
    : last3;

  return paise ? `${grouped}.${String(paise).padStart(2, "0")}` : grouped;
}

/** The invoice number as a filename: "TZ/INV/2026-27/0033" → "TZ-INV-2026-27-0033.pdf". */
export function invoiceFilename(invoiceNo) {
  const safe = String(invoiceNo ?? "")
    .trim()
    .replace(/[/\\]/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return `${safe || "invoice"}.pdf`;
}

/** Digits only, as the Sender wants them. "" when it is not a number. */
export function senderNumber(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return "";
  /* A bare Indian ten-digit number gets its country code; anything longer
     already carries one. Guessing beyond that would send somebody else's
     invoice to a number in another country. */
  return digits.length === 10 ? `91${digits}` : digits;
}

/** What each variable is called, for telling somebody which one is missing. */
const LABELS = [
  "the customer's name",
  "the invoice number",
  "the invoice date",
  "the invoice amount",
  "the payment due date",
];

/**
 * Build the five values, or say what is missing.
 *
 * ALL FIVE ARE REQUIRED by the approved template. A missing one cannot be
 * left blank — "your tax invoice  dated  for INR " is what the customer
 * would read — so the send stops and names what to fill in.
 */
export function planTaxInvoice(facts) {
  const to = senderNumber(facts?.phone);
  const name = safeVariable(facts?.customerName);

  const variables = [
    name,
    safeVariable(facts?.invoiceNo),
    safeVariable(templateDate(facts?.invoiceDate)),
    safeVariable(templateAmount(facts?.amount)),
    safeVariable(templateDate(facts?.dueDate)),
  ];

  const missing = [];
  if (!to) missing.push("a WhatsApp number for this customer");
  variables.forEach((v, i) => { if (!v) missing.push(LABELS[i]); });

  if (missing.length) return { ok: false, missing };

  return {
    ok: true,
    to,
    name,
    template: TAX_INVOICE_TEMPLATE,
    language: TAX_INVOICE_LANGUAGE,
    variables,
    filename: invoiceFilename(facts?.invoiceNo),
  };
}

/**
 * The request body the Sender expects.
 *
 * The API key is NOT built in here. It is read from the environment at the
 * edge of the system, where it can be checked for and never logged — a
 * key that passes through a pure function is a key that ends up in a test
 * fixture.
 */
export function senderRequest(plan, link) {
  return {
    to: plan.to,
    name: plan.name,
    template: plan.template,
    language: plan.language,
    variables: plan.variables,
    header: { link, filename: plan.filename },
    source: "CRM",
  };
}
