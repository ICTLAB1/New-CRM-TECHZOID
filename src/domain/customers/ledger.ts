/**
 * The statement of account: every transaction on one customer, in order.
 *
 * WHAT IT ANSWERS. "What is outstanding" was already on the record, and it
 * is the wrong question on its own — it says what is left without saying
 * what happened. A customer ringing to argue about a balance is not asking
 * for a total; they are asking which invoices were raised, what they paid
 * against them, and when. That is a ledger, and until now the CRM held
 * every row of it and showed none.
 *
 * WHAT IS A TRANSACTION HERE. An invoice raised is a debit; a payment
 * received is a credit. Nothing else belongs: a quotation is not money
 * owed, and a proforma is a request to pay, not a charge — putting either
 * in a ledger would inflate the balance and the first person to add it up
 * against their own books would stop trusting the screen.
 *
 * ONE CURRENCY OR NONE. A running balance across rupees and dollars is a
 * number that is wrong in both. When the bills disagree, the rows are still
 * shown — each with its own currency — and the balance column is withheld,
 * because a statement that silently adds them is worse than one that admits
 * it cannot.
 *
 * WRITTEN-OFF BILLS STILL APPEAR. The invoice was raised and the customer
 * knows it; hiding it makes the statement disagree with the copy they hold.
 * It is marked written off and it stops counting towards the balance, which
 * is exactly what writing it off means.
 */

export interface LedgerBill {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate?: string;
  amount: number;
  currency?: string;
  status?: string;
  payments?: readonly { id?: string; date?: string; amount?: number; method?: string; reference?: string }[];
}

/** A tax invoice raised in the CRM itself, as the customer record holds it. */
export interface RaisedInvoice {
  id: string;
  number: string;
  date: string;
  /** Draft, Issued, Paid, Cancelled — what a person would say out loud. */
  status?: string;
  /** The grand total, as a number or the numeric string the record holds. */
  amount?: number | string;
  currency?: string;
}

/** A draft was never sent, and a cancelled invoice is not owed. Neither is
 *  a transaction, and putting either on a statement would bill the customer
 *  for a document they have not got. */
const NOT_A_CHARGE = new Set(["draft", "cancelled", "canceled"]);

const sameNumber = (a: string, b: string): boolean => {
  const key = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  return !!a && !!b && key(a) === key(b);
};

/**
 * The one list of invoices behind the statement.
 *
 * TWO PLACES HOLD INVOICES and both are real: a tax invoice raised in the
 * CRM, and a bill in the Payment Tracker — which is what an invoice raised
 * in Tally and uploaded here becomes. A statement off either one alone is
 * missing half the customer's year.
 *
 * WHERE THEY ARE THE SAME INVOICE, THE BILL WINS. It is the one carrying
 * the payments; the document only knows it was raised. Matched on the
 * invoice number, ignoring case and spacing, because that is the number
 * printed on the copy the customer holds.
 */
export function ledgerBills(opts: {
  invoices?: readonly RaisedInvoice[];
  bills?: readonly LedgerBill[];
}): LedgerBill[] {
  const bills = [...(opts.bills ?? [])];
  const tracked = bills.map((b) => b.invoiceNo);

  const raised = (opts.invoices ?? [])
    .filter((d) => !NOT_A_CHARGE.has(String(d.status ?? "").toLowerCase().trim()))
    .filter((d) => !tracked.some((no) => sameNumber(no, d.number)))
    .map((d): LedgerBill => ({
      id: `doc:${d.id}`,
      invoiceNo: d.number,
      invoiceDate: String(d.date ?? "").slice(0, 10),
      amount: Number(d.amount) || 0,
      currency: d.currency || "INR",
      status: "open",
      /* A CRM INVOICE MARKED PAID IS SETTLED, and the statement has to say
         so or it will chase money that arrived. Nothing here knows WHEN it
         arrived — the tracker is where a payment gets a date and a
         reference, and this invoice was never put in it — so the credit is
         dated with the invoice and labelled for what it is, rather than
         given an invented date. */
      payments: String(d.status ?? "").toLowerCase().trim() === "paid"
        ? [{ id: `${d.id}:paid`, date: "", amount: Number(d.amount) || 0, method: "marked paid in the CRM" }]
        : [],
    }));

  return [...bills, ...raised];
}

export type LedgerKind = "invoice" | "payment";

export interface LedgerRow {
  id: string;
  kind: LedgerKind;
  /** The day the money moved, or the invoice was raised. */
  on: string;
  /** "Invoice INV-0042", "Payment — NEFT 110023". */
  label: string;
  invoiceNo: string;
  /** Positive for an invoice, negative for a payment. */
  change: number;
  currency: string;
  /** The balance after this row, or null when the currencies disagree. */
  balance: number | null;
  /** This invoice has been written off: it is history, not a debt. */
  writtenOff: boolean;
}

export interface Statement {
  rows: LedgerRow[];
  /** Everything billed, written-off invoices included — it was still billed. */
  invoiced: number;
  received: number;
  /** invoiced - received - written off. What the customer actually owes. */
  outstanding: number;
  writtenOff: number;
  /** "INR", or "" when the bills name more than one and nothing may be added. */
  currency: string;
}

const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

const day = (v: unknown): string => String(v ?? "").slice(0, 10);

const round = (n: number): number => Math.round(n * 100) / 100;

/**
 * A payment's one-line description.
 *
 * The method and the reference are what makes a payment identifiable to the
 * person on the other end of the phone — "the NEFT on the 14th" — so both
 * go in when they are known, and neither is invented when they are not.
 */
export function paymentLabel(p: { method?: string; reference?: string }): string {
  const parts = [String(p.method ?? "").trim(), String(p.reference ?? "").trim()].filter(Boolean);
  return parts.length ? `Payment — ${parts.join(" ")}` : "Payment";
}

export function buildStatement(bills: readonly LedgerBill[]): Statement {
  const currencies = new Set(bills.map((b) => String(b.currency || "INR")));
  const single = currencies.size <= 1;
  const currency = single ? ([...currencies][0] ?? "") : "";

  const rows: LedgerRow[] = [];
  let invoiced = 0;
  let received = 0;
  let writtenOffTotal = 0;

  for (const bill of bills) {
    const cur = String(bill.currency || "INR");
    const writtenOff = String(bill.status ?? "") === "written_off";
    const amount = money(bill.amount);
    invoiced = round(invoiced + amount);

    rows.push({
      id: `invoice:${bill.id}`,
      kind: "invoice",
      on: day(bill.invoiceDate),
      label: `Invoice ${bill.invoiceNo || "(no number)"}`,
      invoiceNo: bill.invoiceNo,
      change: amount,
      currency: cur,
      balance: null,
      writtenOff,
    });

    let paidOnThisBill = 0;
    for (const [i, p] of (bill.payments ?? []).entries()) {
      const paid = money(p.amount);
      received = round(received + paid);
      paidOnThisBill = round(paidOnThisBill + paid);
      rows.push({
        id: `payment:${bill.id}:${p.id || i}`,
        kind: "payment",
        /* A PAYMENT WITH NO DATE SITS WITH ITS INVOICE, not at the top of
           the statement. Sorting an empty string first would show money
           received before the invoice it was received against, which reads
           as an advance that nobody took. */
        on: day(p.date) || day(bill.invoiceDate),
        label: paymentLabel(p),
        invoiceNo: bill.invoiceNo,
        change: -paid,
        currency: cur,
        balance: null,
        writtenOff,
      });
    }

    /* ONLY THE UNPAID REMAINDER IS WRITTEN OFF. A bill of 100 that took 30
       and was then written off gave up 70, not 100: counting the whole
       invoice would subtract the 30 twice and leave the statement owing the
       customer money they never advanced. */
    if (writtenOff) writtenOffTotal = round(writtenOffTotal + Math.max(0, amount - paidOnThisBill));
  }

  /* Oldest first: a statement is read downwards, and a running balance only
     means anything in the order the money actually moved. Within one day the
     invoice comes before the payment against it. */
  rows.sort((a, b) =>
    a.on.localeCompare(b.on)
    || (a.kind === b.kind ? 0 : a.kind === "invoice" ? -1 : 1)
    || a.invoiceNo.localeCompare(b.invoiceNo));

  if (single) {
    let running = 0;
    for (const row of rows) {
      /* A written-off invoice never enters the running balance, and neither
         does a payment against it — otherwise the statement would end owing
         the customer money they never put in. */
      if (!row.writtenOff) running = round(running + row.change);
      row.balance = running;
    }
  }

  return {
    rows,
    invoiced,
    received,
    outstanding: round(invoiced - received - writtenOffTotal),
    writtenOff: writtenOffTotal,
    currency,
  };
}
