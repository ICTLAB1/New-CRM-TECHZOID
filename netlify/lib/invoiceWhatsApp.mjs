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
 * Meanwhile the gate was already here and unused: whatsappTemplates.mjs
 * holds the approved table and the rules Meta enforces. This module
 * points an invoice at it.
 *
 * ── THE RELAY IS THE TRANSPORT, DELIBERATELY ─────────────────────────
 *
 * Sends go through the WhatsApp Sender at wa.techzoidtechnologies.com,
 * not straight to the Graph API, BECAUSE THE SENDER LOGS EVERY OUTBOUND
 * MESSAGE INTO THE ADMIN'S CHAT PANEL. A direct send would arrive at the
 * customer and never appear there, which is worse than the bug this
 * replaces: a message nobody can see is one nobody can answer for.
 *
 * The cost of that choice is the header LINK. Meta fetches the PDF URL
 * itself, so it must be public HTTPS, live when Meta reaches for it, and
 * served as a PDF — the commonest document-template failure (131053).
 * The link is /api/invoice-pdf?t=<token>, checked from outside: public,
 * no sign-in in front of it, and the token is good for 48 hours, well
 * past the hour Meta needs. JWT_SECRET must be set for it to be minted
 * at all; without it the send refuses rather than sending a dead link.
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

/**
 * The request body the WhatsApp Sender accepts.
 *
 * Confirmed against the Sender's own code: `variables` is a flat array
 * in blank order, and `header` is present ONLY for a template that
 * declares one. Sending a header to a template without one is refused
 * by Meta outright, the same rule that governs any undeclared component.
 *
 * THE KEY IS NOT BUILT IN HERE. It is read from the environment at the
 * edge, where it can be checked for and never logged — a key that
 * passes through a pure function is a key that ends up in a fixture.
 */
export function senderBody(plan, link = "") {
  const body = {
    to: plan.to,
    name: plan.values[0],
    template: plan.templateName,
    language: plan.language,
    variables: plan.values,
    source: "CRM invoice",
  };
  if (plan.needsDocument) body.header = { link, filename: plan.filename };
  return body;
}
