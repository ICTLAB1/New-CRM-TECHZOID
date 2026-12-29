/**
 * Payment Tracker — reading an invoice (PDF or photo) into bill fields.
 *
 * The AI reads the document; this file decides what it is asked, and cleans
 * what comes back. Nothing it returns is saved directly: the browser puts it
 * into the "Add a bill" form for a person to check and press Save. A misread
 * amount that went straight into a reminder would be worse than no scanning.
 */

export const ACCEPTED_TYPES = new Set([
  "application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif",
]);

/** ~10 MB of file, as base64. */
export const MAX_BASE64 = 14_000_000;

export const EXTRACT_TOOL = {
  name: "record_invoice",
  description: "Record the details read from one sales invoice.",
  input_schema: {
    type: "object",
    properties: {
      is_invoice: { type: "boolean", description: "False if this is not an invoice/bill at all." },
      invoice_no: { type: "string", description: "Invoice number exactly as printed." },
      invoice_date: { type: "string", description: "Invoice date as YYYY-MM-DD." },
      customer_name: { type: "string", description: "The BUYER / Bill-to / Billed-to party — never the seller who issued the invoice." },
      customer_gstin: { type: "string", description: "Buyer's GSTIN if printed." },
      contact_name: { type: "string", description: "Buyer's contact person, if printed." },
      email: { type: "string", description: "Buyer's email, if printed (not the seller's)." },
      phone: { type: "string", description: "Buyer's phone/mobile, if printed (not the seller's)." },
      amount: { type: "number", description: "Grand total payable including all taxes, as a plain number." },
      currency: { type: "string", description: "ISO code, e.g. INR, USD, AED." },
      credit_days: { type: "integer", description: "Credit period in days if stated (e.g. 'Net 30', '45 days')." },
      due_date: { type: "string", description: "Payment due date as YYYY-MM-DD if printed." },
      po_number: { type: "string", description: "Buyer's PO / order reference, if printed." },
      notes: { type: "string", description: "Anything the person checking should know, e.g. a figure that was hard to read." },
    },
    required: ["is_invoice"],
  },
};

/**
 * ── THE SAME JOB FROM THE OTHER SIDE OF THE DESK ─────────────────────
 *
 * A vendor's invoice is read for the purchase ledger, and almost nothing
 * about it maps onto the sales reader above. There WE are the buyer, so
 * the party worth recording is the one the sales reader is told never to
 * record. And the accountant needs the tax split — taxable value, CGST,
 * SGST, IGST — which a sales bill never asked for, because the payment
 * tracker only ever chased a grand total.
 *
 * REPORTED: "this asking me to fill everything manually. it must gets
 * fulfilled after uploading the invoice." It was: the purchase dialog
 * attached the file and read nothing, so every figure on a vendor bill
 * was typed off the PDF by hand, into a form sitting next to it.
 */
export const PURCHASE_EXTRACT_TOOL = {
  name: "record_purchase_invoice",
  description: "Record the details read from one invoice RECEIVED FROM A SUPPLIER.",
  input_schema: {
    type: "object",
    properties: {
      is_invoice: { type: "boolean", description: "False if this is not an invoice/bill at all." },
      invoice_no: { type: "string", description: "The supplier's invoice number exactly as printed. Never the file name." },
      invoice_date: { type: "string", description: "Invoice date as YYYY-MM-DD." },
      vendor_name: { type: "string", description: "The SELLER / supplier who ISSUED this invoice — not the bill-to party, which is us." },
      vendor_gstin: { type: "string", description: "The SELLER's GSTIN, printed near their name and address. Not the bill-to GSTIN." },
      taxable_value: { type: "number", description: "Total taxable value before GST, as a plain number." },
      cgst: { type: "number", description: "Total CGST. 0 if the invoice charges IGST instead." },
      sgst: { type: "number", description: "Total SGST/UTGST. 0 if the invoice charges IGST instead." },
      igst: { type: "number", description: "Total IGST. 0 if the invoice charges CGST and SGST instead." },
      total: { type: "number", description: "Grand total payable including all taxes and round-off." },
      currency: { type: "string", description: "ISO code, e.g. INR, USD, AED." },
      due_date: { type: "string", description: "Payment due date as YYYY-MM-DD if printed." },
      po_number: { type: "string", description: "OUR purchase order number, if the invoice quotes one." },
      notes: { type: "string", description: "Anything the person checking should know, e.g. a figure that was hard to read." },
    },
    required: ["is_invoice"],
  },
};

export function purchaseSystemPrompt(buyerNames = []) {
  const buyer = buyerNames.filter(Boolean).join(", ");
  return [
    "You read invoices RECEIVED FROM SUPPLIERS for an Indian company's purchase ledger, and record the details with the record_purchase_invoice tool.",
    buyer
      ? `WE are the buyer: ${buyer}. We are the bill-to party. Record the OTHER party — the supplier who issued the invoice — as the vendor, with THEIR GSTIN.`
      : "Record the supplier who ISSUED the invoice as the vendor, with their GSTIN — not the bill-to party.",
    "The tax split matters: record taxable value, and CGST/SGST or IGST as printed. An invoice charges either CGST+SGST or IGST, never both.",
    "Indian invoices write 1,18,000.00 for 118000.",
    "Dates on Indian invoices are usually day-first (05/10/2026 is 5 October 2026). Return YYYY-MM-DD.",
    "Leave a field out rather than guess. Only call the tool once.",
  ].join("\n");
}

export function systemPrompt(sellerNames = []) {
  const seller = sellerNames.filter(Boolean).join(", ");
  return [
    "You read sales invoices for an Indian company's accounts team and record the details with the record_invoice tool.",
    seller ? `The SELLER (who issued the invoice) is: ${seller}. Never record the seller as the customer; the customer is the buyer / bill-to party.` : "The customer is the buyer / bill-to party, never the seller.",
    "Use the grand total payable including GST/taxes and round-off. Indian invoices write 1,18,000.00 for 118000.",
    "Dates on Indian invoices are usually day-first (05/10/2026 is 5 October 2026). Return YYYY-MM-DD.",
    "Leave a field out rather than guess. Only call the tool once.",
  ].join("\n");
}

const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** yyyy-mm-dd, or "" if the value is not a real date. */
export function cleanDate(v) {
  const s = str(v, 20);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const t = Date.parse(s + "T00:00:00Z");
  if (!Number.isFinite(t)) return "";
  return new Date(t).toISOString().slice(0, 10) === s ? s : "";
}

export function cleanAmount(v) {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 && n < 1e11 ? Math.round(n * 100) / 100 : 0;
}

/** The tool's raw input, made safe to drop into the form. */
export function cleanExtraction(raw = {}) {
  const invoiceDate = cleanDate(raw.invoice_date);
  const dueDate = cleanDate(raw.due_date);
  let creditDays = Number.isInteger(raw.credit_days) && raw.credit_days >= 0 && raw.credit_days <= 730 ? raw.credit_days : null;
  if (creditDays === null && invoiceDate && dueDate && dueDate >= invoiceDate) {
    creditDays = Math.round((Date.parse(dueDate) - Date.parse(invoiceDate)) / 86_400_000);
  }
  const currency = str(raw.currency, 10).toUpperCase();
  const email = str(raw.email, 200);
  return {
    isInvoice: raw.is_invoice !== false,
    invoiceNo: str(raw.invoice_no, 60),
    invoiceDate,
    customerName: str(raw.customer_name, 160),
    customerGstin: str(raw.customer_gstin, 15).toUpperCase(),
    contactName: str(raw.contact_name, 120),
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : "",
    phone: str(raw.phone, 30),
    amount: cleanAmount(raw.amount),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "INR",
    creditDays,
    dueDate,
    poNumber: str(raw.po_number, 60),
    notes: str(raw.notes, 400),
  };
}

/**
 * Turn a refusal from the AI into what the person at the upload box should be
 * told, and what HTTP status to answer with.
 *
 * The distinction this draws is between a fault that will clear on its own and
 * one that will not. "Busy, try again in a moment" is advice, and it is honest
 * only when trying again can work. A rejected key and an unknown model are
 * settings that stay wrong until somebody changes them, so saying "busy" there
 * sends the person round a loop with no exit — which is what happened on the
 * Azure cutover: `ANTHROPIC_API_KEY` held a 31-character placeholder, Anthropic
 * answered 401 `invalid x-api-key`, and the upload box reported a busy reader.
 *
 * The admin-facing cases name the setting, because the person who sees them is
 * usually not the person who can fix them and has to pass the message on.
 *
 * @param status the HTTP status the Anthropic API answered with.
 * @returns `{ status, message }` for the function to fail with.
 */
export function readerFailure(status) {
  if (status === 400) {
    return { status: 502, message: "That file could not be read. Try a clearer photo, or the original PDF." };
  }
  if (status === 401 || status === 403) {
    return { status: 500, message: "Invoice scanning is misconfigured: the AI key was rejected. An admin needs to update ANTHROPIC_API_KEY — retrying will not help." };
  }
  if (status === 404) {
    return { status: 500, message: "Invoice scanning is misconfigured: that AI model name is not recognised. An admin needs to check ANTHROPIC_MODEL — retrying will not help." };
  }
  if (status === 429) {
    return { status: 429, message: "Too many invoices at once. Wait a minute and try again." };
  }
  /* Genuinely transient: overloaded (529) and the rest of the 5xx family. */
  return { status: 502, message: "The invoice reader is busy. Try again in a moment." };
}

/** The purchase tool's raw input, made safe to drop into the form. */
export function cleanPurchaseExtraction(raw = {}) {
  return {
    isInvoice: raw.is_invoice !== false,
    invoiceNo: str(raw.invoice_no, 60),
    invoiceDate: cleanDate(raw.invoice_date),
    vendorName: str(raw.vendor_name, 160),
    /* Upper-cased and stripped of spacing: a GSTIN read off a scan comes
       back spaced or lower-cased often enough, and it is matched against
       the vendor master by exact string. */
    vendorGstin: str(raw.vendor_gstin, 20).replace(/\s+/g, "").toUpperCase(),
    taxableValue: cleanAmount(raw.taxable_value),
    cgst: cleanAmount(raw.cgst),
    sgst: cleanAmount(raw.sgst),
    igst: cleanAmount(raw.igst),
    total: cleanAmount(raw.total),
    currency: str(raw.currency, 8).toUpperCase(),
    dueDate: cleanDate(raw.due_date),
    poNumber: str(raw.po_number, 60),
    notes: str(raw.notes, 400),
  };
}
