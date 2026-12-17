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
  /**
   * The letter for an invoice that is already settled.
   *
   * REPORTED, of an invoice paid in advance: "this email showing payment
   * due when we have already settled the advance payment against this
   * invoice ... this mail must be like, thank you for the advance
   * payment ... after the payment received, when customer is getting
   * this invoice, the order is complete."
   *
   * ASKING A CUSTOMER WHO HAS ALREADY PAID TO PAY IS NOT A SMALL SLIP.
   * It makes the company look as if it has lost their money, and it is
   * the accounts department of the customer who reads it.
   */
  paidSubject: string;
  paidBody: string;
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
  paidSubject: "Invoice {invoiceNo} from {Us} — received with thanks",
  paidBody: `Hi {Name},

Thank you for your payment. Please find invoice {invoiceNo} dated {date} attached, for {amount}.

{dueLine}

If anything on it does not look right, just reply to this email and we will sort it out.

And while you are here — how did we do? A sentence or two helps other businesses decide who to trust with their licensing, and tells us where we could be better.

Google: ${REVIEW_URL}
Trustpilot: https://www.trustpilot.com/evaluate/techzoidtechnologies.com

Thank you,
{Us}`,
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

/**
 * Where an invoice stands when the customer receives it.
 *
 * "settled" is the case that was wrong: an invoice paid in advance,
 * emailed with "Payment is due by 16 Jan 2027" under it.
 */
export type Settlement = "settled" | "part" | "due";

/**
 * Settled, part paid, or owed in full.
 *
 * THE HALF-PAISA TOLERANCE is the one the tracker already uses: money
 * that adds up to a hundredth short of the invoice is paid, not
 * outstanding by a rounding error.
 *
 * A BILL WITH NOTHING ON IT IS NOT SETTLED. An invoice of nil is a data
 * fault, not a paid invoice, and thanking somebody for paying it would
 * be the same mistake in the other direction.
 */
export function settlementOf(opts: { amount: number; paid: number }): Settlement {
  const amount = Number(opts.amount) || 0;
  const paid = Number(opts.paid) || 0;
  if (amount <= 0) return "due";
  if (paid >= amount - 0.005) return "settled";
  return paid > 0 ? "part" : "due";
}

export interface InvoiceEmailFields {
  /** Where it stands. Decides which letter goes and what {dueLine} says. */
  settlement?: Settlement;
  /** Already formatted, like `amount`. What has been received. */
  paid?: string | null;
  /** Already formatted. What is still owed, on a part-paid invoice. */
  balance?: string | null;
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
export function dueLine(
  dueDate: string | null | undefined,
  state: Settlement = "due",
  money: { paid?: string | null; balance?: string | null } = {},
): string {
  const d = String(dueDate ?? "").trim();

  /* NOTHING IS DUE, so nothing is asked for. This is the line that read
     "Payment is due by 16 Jan 2027" on an invoice already settled by an
     advance — which is the company appearing to have lost the money. */
  if (state === "settled") {
    return "This invoice is settled in full, so there is nothing further to pay and your order is complete.";
  }

  if (state === "part") {
    const paid = String(money.paid ?? "").trim();
    const balance = String(money.balance ?? "").trim();
    /* Both figures or neither: "We have received  and the balance of  is
       due" is worse than the plain sentence. */
    if (paid && balance) {
      return d
        ? `We have received ${paid}, with thanks. The balance of ${balance} is due by ${d}.`
        : `We have received ${paid}, with thanks. The balance of ${balance} is still outstanding.`;
    }
  }

  /* A DUE DATE THAT WAS NEVER SET MUST NOT BECOME A SENTENCE. "Payment
     is due by —" reads as a mistake, and inventing a date would be
     stating a term nobody agreed. */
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
    .replace(/\{dueLine\}/g, dueLine(fields.dueDate, fields.settlement ?? "due", fields))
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
  /* WHICH LETTER. A settled invoice gets the one that thanks them; a
     part-paid one is still a letter about money owed, so it keeps the
     ordinary wording and {dueLine} carries the balance. */
  const paid = (fields.settlement ?? "due") === "settled";
  const subjectTemplate = paid
    ? (template.paidSubject || DEFAULT_INVOICE_EMAIL.paidSubject)
    : (template.subject || DEFAULT_INVOICE_EMAIL.subject);
  const bodyTemplate = paid
    ? (template.paidBody || DEFAULT_INVOICE_EMAIL.paidBody)
    : (template.body || DEFAULT_INVOICE_EMAIL.body);

  const subject = fill(subjectTemplate, fields) || fill(DEFAULT_INVOICE_EMAIL.subject, fields);
  return { subject, body: fill(bodyTemplate, fields) };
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
      paidSubject: String(stored.paidSubject ?? "").trim() || DEFAULT_INVOICE_EMAIL.paidSubject,
      paidBody: String(stored.paidBody ?? "").trim() || DEFAULT_INVOICE_EMAIL.paidBody,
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
