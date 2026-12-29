import {
  SEND_LANGUAGE, checkSend, waAmount, waDate, waMoney, waPhone, waText,
} from "./whatsappTemplates.mjs";
import { invoiceFilename } from "./taxInvoiceTemplate.mjs";

/**
 * Which approved template carries a tax invoice, and what goes in it.
 *
 * ── WHY TAX INVOICES NEVER REACHED ANYBODY ───────────────────────────
 *
 * REPORTED: "tax invoices are not reaching customers on WhatsApp."
 *
 * They were not reaching Meta either. The send went to a relay at
 * wa.techzoidtechnologies.com, in that relay's own body shape, keyed by
 * WA_SENDER_API_KEY — which is not set — and needing CRM_PUBLIC_URL to
 * build a public link for Meta to fetch, which is not set either. The
 * handler returned 500 at one of those two guards before any request was
 * made. There was no Meta response to read, no error code, and no wamid,
 * because nothing ever left the building.
 *
 * Meanwhile the correct machinery was already here and unused:
 * whatsappTemplates.mjs holds the approved table and the gate, and
 * whatsappMeta.mjs talks to the Graph API and can hand Meta the PDF
 * itself. This module joins the two for an invoice.
 *
 * ── THE PDF GOES TO META, NOT A LINK TO IT ───────────────────────────
 *
 * The old design handed Meta a URL and asked it to fetch the file. That
 * is the single most common way a document template fails (131053): the
 * link needs to be public HTTPS, live at the moment Meta reaches for it,
 * and served as a PDF. A link behind a sign-in, an expired signature or
 * a host Meta cannot reach all fail after the send looks accepted.
 *
 * Uploading the bytes first removes that class of failure completely.
 * The media id Meta gives back cannot expire between the upload and the
 * send a second later, and nothing outside has to be reachable.
 *
 * ── TWO TEMPLATES, AND THE CURRENCY DECIDES ──────────────────────────
 *
 * They are not variants of one another and cannot be swapped by the
 * usual fx mechanism, which assumes a twin with identical blanks:
 *
 *   INR      tax_invoice_notification  5 blanks + a DOCUMENT header.
 *            "INR" is already written into the approved sentence, so the
 *            amount goes in BARE — "1,18,000", never "INR 1,18,000" and
 *            never "₹1,18,000", or the customer reads it twice.
 *
 *   USD/AED  invoice_sent              4 blanks, no header, and the
 *            amount CARRIES its code — "USD 1,250.00" — because nothing
 *            precedes that blank in the approved wording.
 *
 * Sending a dirham figure through the rupee template does not look
 * slightly wrong: it states the wrong amount of the wrong money, over
 * our name, to somebody being asked to pay it.
 */

export const INR_TEMPLATE = "tax_invoice_notification";
export const FX_TEMPLATE = "invoice_sent";

/** The approved template for an invoice in this currency. */
export function invoiceTemplateFor(currency) {
  const code = String(currency ?? "").trim().toUpperCase() || "INR";
  return code === "INR" ? INR_TEMPLATE : FX_TEMPLATE;
}

/**
 * Everything the send needs, or the reason it cannot go.
 *
 * NOTHING IS GUESSED AND NOTHING GOES OUT HALF-FILLED. Meta refuses an
 * empty blank and a blank with a newline in it, and a document template
 * sent without its file arrives as a message about a PDF that is not
 * there. Each of those is caught here, by name, so the person pressing
 * the button is told which box to fill rather than shown a developer's
 * error code afterwards.
 *
 * @param facts        customerName, invoiceNo, invoiceDate, amount,
 *                     currency, dueDate, phone
 * @param hasDocument  whether a PDF is actually filed against the bill
 */
export function planInvoiceWhatsApp(facts = {}, { hasDocument = false } = {}) {
  const currency = String(facts.currency ?? "").trim().toUpperCase() || "INR";
  const templateName = invoiceTemplateFor(currency);

  const to = waPhone(facts.phone);
  /* 10 is a bare Indian number that waPhone has already prefixed; below
     that it is not a number at all. Meta answers 131026 for a number
     that is not on WhatsApp, which cannot be known in advance — but a
     number that is not a number can be, and is stopped here. */
  if (!/^\d{11,15}$/.test(to)) {
    return { ok: false, why: "This customer has no usable WhatsApp number. It should look like 919810012345." };
  }

  const customer = waText(facts.customerName, 120);
  const invoiceNo = waText(facts.invoiceNo, 60);
  const dueOn = waDate(facts.dueDate);

  const values = templateName === INR_TEMPLATE
    /* BARE. The approved sentence already says INR. */
    ? [customer, invoiceNo, waDate(facts.invoiceDate), waMoney(facts.amount), dueOn]
    /* CARRIES ITS CODE. Nothing precedes this blank. */
    : [customer, invoiceNo, waAmount(facts.amount, currency), dueOn];

  /* THE ONE GATE. Count, emptiness, newlines, the missing PDF and the
     currency fit are all its business, so there is no second opinion
     about what Meta will accept. */
  const verdict = checkSend(templateName, values, {
    currency,
    document: hasDocument ? { id: "pending" } : null,
  });
  if (!verdict.ok) {
    return {
      ok: false,
      why: verdict.why === "PDF missing"
        ? "No invoice PDF is filed against this bill. Upload it first — this template sends the document itself."
        : verdict.why,
    };
  }

  return {
    ok: true,
    to,
    templateName,
    language: SEND_LANGUAGE,
    values,
    currency,
    /* Only the rupee template declares a header. Sending a component a
       template does not declare is refused outright. */
    needsDocument: templateName === INR_TEMPLATE,
    filename: invoiceFilename(facts.invoiceNo),
  };
}
