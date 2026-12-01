import { dueDateFor } from "./schedule";

/**
 * Turning a won deal plus the invoice somebody raised outside the CRM into
 * a bill the Payment Tracker will chase.
 *
 * WHY THIS EXISTS AT ALL. Winning a deal used to offer two next steps, both
 * of which meant drawing a document here: a proforma or a tax invoice. Most
 * of the time the invoice already exists — it came out of Tally, or the
 * accountant raised it, or the customer was billed on their own portal. The
 * salesperson then had the choice of retyping a document that exists, or
 * skipping, in which case the money was owed and nothing was chasing it.
 * Uploading the real invoice is the third answer, and it is the honest one.
 *
 * ── WHICH SIDE WINS WHEN THEY DISAGREE ──────────────────────────────
 *
 * THE INVOICE WINS ON INVOICE FACTS: its number, its date, its amount, its
 * due date. The uploaded file is the document the customer actually
 * received and the one they will pay against, so a reminder quoting
 * anything else quotes a document nobody has. The deal is what we hoped to
 * bill; the invoice is what we did.
 *
 * THE DEAL WINS ON WHO. The customer is taken from the won document, never
 * from matching the scanned company name against the customer list. We know
 * exactly whose deal this is — the salesperson just marked it won — and a
 * name match is a guess that can file an invoice, and every reminder that
 * follows it, under the wrong customer. `billFromScan` has to guess because
 * it starts from nothing but a file. Here there is no need to.
 *
 * THE DEAL FILLS THE GAPS. A scan that could not find an amount, a
 * currency, or an email leaves those blank; the deal has them, and a bill
 * with the figure already in it is one the sender only has to check.
 *
 * AND A DISAGREEMENT IS REPORTED, NOT RESOLVED. If the invoice says
 * ₹1,18,000 and the deal was worth ₹1,41,600, that is either a part bill or
 * the wrong file, and both are worth a human's eye. `mismatch` carries it to
 * the form; nothing here silently picks a winner and moves on.
 */

/** What the won document tells us, already totalled. */
export interface WonDeal {
  /** The CRM customer this deal belongs to. The whole reason to prefer
   *  this over a name match. */
  customerId: string | null;
  customerName: string;
  /** The quotation or proforma number, for the bill's notes. */
  number: string;
  /** What the deal was worth, as the pipeline counts it. */
  amount: number;
  currency: string;
  contactName?: string;
  email?: string;
  phone?: string;
}

/** The fields a reader got out of the uploaded file. Every one optional:
 *  a scan that found nothing must still produce a usable bill. */
export interface ScannedFacts {
  invoiceNo?: string;
  invoiceDate?: string;
  amount?: number;
  currency?: string;
  creditDays?: number | null;
  dueDate?: string;
  poNumber?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  notes?: string;
}

/** A bill, as far as this module decides it. The caller merges it onto
 *  `blankBill` so defaults and ids stay in one place. */
export interface BillFacts {
  customerId: string | null;
  customerName: string;
  invoiceNo: string;
  invoiceDate: string;
  creditDays: number;
  dueDate: string;
  amount: number;
  currency: string;
  contactName: string;
  email: string;
  phone: string;
  notes: string;
}

export interface MergeResult {
  facts: BillFacts;
  /** Set when the invoice and the deal name different money. Null when they
   *  agree, when either is zero, or when there is nothing to compare. */
  mismatch: { invoiced: number; deal: number; currency: string } | null;
  /** Set when the file told us nothing useful, so every figure below came
   *  from the deal and needs checking rather than confirming. */
  unread: boolean;
}

const text = (v: unknown): string => String(v ?? "").trim();
const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** A date the tracker can work with, or "" — never a half-parsed string. */
const asDate = (v: unknown): string => {
  const s = text(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
};

export function billFromWonDeal(opts: {
  deal: WonDeal;
  scanned?: ScannedFacts | null;
  /** The blank bill's values, for anything neither side supplies. */
  fallback: { invoiceDate: string; creditDays: number; currency: string };
}): MergeResult {
  const { deal, scanned, fallback } = opts;
  const s = scanned ?? {};

  const invoicedAmount = money(s.amount);
  const dealAmount = money(deal.amount);
  const amount = invoicedAmount || dealAmount;

  const invoiceDate = asDate(s.invoiceDate) || fallback.invoiceDate;

  /* CREDIT DAYS, in the order the invoice itself states them. A stated
     "30 days" is the agreement; a due date is the same agreement already
     worked out, so it is converted rather than ignored; and only with
     neither does the workspace default apply. Getting this wrong moves
     every reminder for this bill, which is the one thing the tracker is
     for. */
  /* `null` MEANS "THE INVOICE DID NOT SAY", AND 0 MEANS "DUE ON RECEIPT".
     They are opposite instructions and `Number(null)` is 0, so the absent
     case has to be ruled out before the number is looked at — otherwise
     every invoice that printed no term becomes payable the day it was
     raised, and the first reminder goes out accusing a customer who is
     well inside their thirty days. */
  const statedDays = s.creditDays == null || !Number.isFinite(Number(s.creditDays)) || Number(s.creditDays) < 0
    ? null
    : Math.round(Number(s.creditDays));
  const scannedDue = asDate(s.dueDate);
  const derivedDays = scannedDue && scannedDue >= invoiceDate
    ? Math.round((Date.parse(scannedDue) - Date.parse(invoiceDate)) / 86_400_000)
    : null;
  const creditDays = statedDays ?? derivedDays ?? fallback.creditDays;

  /* A due date BEFORE the invoice date is a misread, not a bill that was
     overdue on the day it was raised. Recomputing from credit days is the
     conservative answer: it chases later, and a reminder that goes out a
     week late is recoverable in a way that one accusing a customer of
     being overdue on a fresh invoice is not. */
  const dueDate = scannedDue && scannedDue >= invoiceDate
    ? scannedDue
    : dueDateFor(invoiceDate, creditDays);

  const notes = [
    deal.number ? `Won from ${deal.number}` : "",
    text(s.poNumber) ? `PO: ${text(s.poNumber)}` : "",
    text(s.notes),
  ].filter(Boolean).join("\n");

  return {
    facts: {
      /* WHO: from the deal, always. */
      customerId: deal.customerId,
      customerName: text(deal.customerName),
      /* WHAT: from the invoice, falling back to the deal. */
      invoiceNo: text(s.invoiceNo),
      invoiceDate,
      creditDays,
      dueDate,
      amount,
      currency: text(s.currency) || text(deal.currency) || fallback.currency,
      contactName: text(s.contactName) || text(deal.contactName),
      email: text(s.email) || text(deal.email),
      phone: text(s.phone) || text(deal.phone),
      notes,
    },
    /* Only a real disagreement counts. Either side at zero means one of
       them simply does not know, which is not a contradiction. */
    mismatch: invoicedAmount && dealAmount && invoicedAmount !== dealAmount
      ? { invoiced: invoicedAmount, deal: dealAmount, currency: text(deal.currency) || fallback.currency }
      : null,
    /* "The reader got nothing" is judged on the invoice NUMBER and the
       amount, not on the whole object being absent: a scan that comes back
       with empty strings has failed just as completely as one that threw,
       and the person checking the form should be told the same thing. */
    unread: !text(s.invoiceNo) && !invoicedAmount,
  };
}
