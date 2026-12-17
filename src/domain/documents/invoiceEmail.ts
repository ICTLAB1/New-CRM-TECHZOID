import { REVIEW_URL } from "../integrations/reviewInvite";

/**
 * The invoice that sends itself.
 *
 * ── WHAT WAS ASKED FOR ───────────────────────────────────────────────
 *
 * "when my accountant or sales person adds a customer invoice, the
 * customer immediately gets a predefined email with the invoice copy and
 * asks for the feedback."
 *
 * ── WHEN "IMMEDIATELY" IS ───────────────────────────────────────────
 *
 * NOT ON SAVE. An invoice starts as a Draft, and an accountant saves one,
 * then spots a wrong rate or a missing line, several times a day. An
 * email on first save means the wrong invoice has already gone, and the
 * correction arrives as a second email carrying the same number — which
 * is worse than slow, because now the customer has two invoices and has
 * to work out which is real.
 *
 * It goes the moment somebody marks it ISSUED. That is one click, it is
 * still immediate, and until then a draft is private. Chosen deliberately
 * over "on save" and over a fifteen-minute delay.
 *
 * ── ONCE, AND ONLY ONCE ──────────────────────────────────────────────
 *
 * The document records that it was emailed, so going Issued → Draft →
 * Issued does not send it again, nor does any later edit. Re-sending is a
 * person's decision, through the Send button that was always there.
 */

export interface InvoiceEmailTemplate {
  subject: string;
  body: string;
}

/**
 * The default wording, seeded rather than hardcoded — an Admin edits it
 * in Settings, and clearing the box gets this back rather than sending
 * an empty message.
 *
 * THE FEEDBACK ASK IS IN THIS EMAIL, as asked for. The review links are
 * on their own lines, which is what turns them into buttons in the HTML
 * — see renderFeedbackEmail, which does the same for the review request.
 */
export const DEFAULT_INVOICE_EMAIL: InvoiceEmailTemplate = {
  subject: "Invoice {invoiceNo} from {Us}",
  body: `Hi {Name},

Thank you for your business. Please find invoice {invoiceNo} dated {date} attached, for {amount}.

{dueLine}

If anything on it does not look right, just reply to this email and we will sort it out.

And while you are here — how did we do? A sentence or two helps other businesses decide who to trust with their licensing, and tells us where we could be better.

Google: ${REVIEW_URL}
Trustpilot: https://www.trustpilot.com/evaluate/techzoidtechnologies.com

Thank you,
{Us}`,
};

export interface InvoiceEmailFields {
  /** The contact's name, as the CRM holds it. */
  contact?: string | null;
  company?: string | null;
  invoiceNo?: string | null;
  /** Already formatted — "Rs. 1,18,000.00". This module does no money. */
  amount?: string | null;
  date?: string | null;
  dueDate?: string | null;
  /** The seller, as the customer knows them. */
  us?: string | null;
}

/** The first name, or "there" — the same rule the review request uses. */
const firstName = (full: string | null | undefined): string => {
  const name = String(full ?? "").trim();
  if (!name) return "there";
  return name.split(/\s+/)[0] ?? "there";
};

/**
 * "Payment is due by 15 Jan 2027." — or nothing at all.
 *
 * A DUE DATE THAT WAS NEVER SET MUST NOT BECOME A SENTENCE. "Payment is
 * due by —" on an invoice reads as a mistake, and inventing a date would
 * be stating a term nobody agreed.
 */
export function dueLine(dueDate: string | null | undefined): string {
  const d = String(dueDate ?? "").trim();
  if (!d) return "";
  return `Payment is due by ${d}.`;
}

const fill = (text: string, fields: InvoiceEmailFields): string =>
  text
    .replace(/\{Name\}/g, firstName(fields.contact))
    .replace(/\{Company\}/g, String(fields.company ?? "").trim() || "your team")
    .replace(/\{invoiceNo\}/g, String(fields.invoiceNo ?? "").trim() || "attached")
    .replace(/\{amount\}/g, String(fields.amount ?? "").trim() || "the amount shown")
    .replace(/\{date\}/g, String(fields.date ?? "").trim())
    .replace(/\{dueLine\}/g, dueLine(fields.dueDate))
    .replace(/\{Us\}/g, String(fields.us ?? "").trim() || "our team")
    /* A placeholder that resolved to nothing leaves its own blank line
       behind; two blank lines in a row read as a missing paragraph. */
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export interface RenderedInvoiceEmail {
  subject: string;
  body: string;
}

export function renderInvoiceEmail(
  template: InvoiceEmailTemplate,
  fields: InvoiceEmailFields,
): RenderedInvoiceEmail {
  const subject = fill(template.subject || DEFAULT_INVOICE_EMAIL.subject, fields)
    || fill(DEFAULT_INVOICE_EMAIL.subject, fields);
  const body = fill(template.body || DEFAULT_INVOICE_EMAIL.body, fields);
  return { subject, body };
}

/** What Settings holds, with the default behind anything missing. */
export function readInvoiceEmail(settings: Record<string, unknown> | null | undefined): {
  on: boolean;
  template: InvoiceEmailTemplate;
} {
  const stored = (settings?.["invoiceEmail"] ?? {}) as Record<string, unknown>;
  return {
    /* ON UNLESS SOMEBODY TURNED IT OFF. The feature was asked for; a
       workspace that has never opened the panel should have it. */
    on: stored.on !== false,
    template: {
      subject: String(stored.subject ?? "").trim() || DEFAULT_INVOICE_EMAIL.subject,
      body: String(stored.body ?? "").trim() || DEFAULT_INVOICE_EMAIL.body,
    },
  };
}

/* ── when it goes ──────────────────────────────────────────────────── */

export interface InvoiceFacts {
  status?: string;
  billEmail?: string;
  /** Set once the customer has been emailed. The guard against a second. */
  invoiceEmailedAt?: number;
  invoiceEmailedTo?: string;
}

export interface SendDecision {
  send: boolean;
  /** Why not, in words a person can act on. Empty when it is going. */
  reason: string;
}

/**
 * Should this save send the invoice?
 *
 * Takes the document as it WAS and as it now IS, because the trigger is
 * a change of status and not a state. Everything that stops it is
 * reported rather than silently skipped: an invoice that did not reach
 * the customer, with nobody told, is the failure this feature exists to
 * prevent.
 */
export function decideInvoiceEmail(
  previous: InvoiceFacts | null | undefined,
  next: InvoiceFacts,
  on: boolean,
): SendDecision {
  if (!on) return { send: false, reason: "" };
  if (next.invoiceEmailedAt) return { send: false, reason: "" };
  if (next.status !== "Issued") return { send: false, reason: "" };
  /* Already Issued before this save: an edit to an issued invoice is not
     a fresh issue, and must not send a second copy. */
  if (previous && previous.status === "Issued") return { send: false, reason: "" };

  const to = String(next.billEmail ?? "").trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return {
      send: false,
      reason: "This invoice has no email address on it, so nothing was sent. Add one to the customer and use Send.",
    };
  }
  return { send: true, reason: "" };
}

/** Stamped on the document after the email has actually gone. */
export function markInvoiceEmailed<T extends InvoiceFacts>(doc: T, to: string, when = Date.now()): T {
  return { ...doc, invoiceEmailedAt: when, invoiceEmailedTo: to };
}
