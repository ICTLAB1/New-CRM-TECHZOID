import type { AgainstLink } from "../paymentTracker/against";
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
 *
 * AN ADVANCE IS A CREDIT WITH NO INVOICE BEHIND IT. Money can arrive
 * before anything has been billed — a deposit against an order, half up
 * front on a project — and until now the CRM had nowhere to put it: a
 * payment could only be recorded against an invoice. On the statement it
 * is an ordinary credit, dated when the money arrived, and it takes the
 * balance below zero when they are in front of us. A balance in the
 * customer's favour is a real state of affairs and the statement says so
 * rather than clamping it at nil.
 */

export interface LedgerBill {
  id: string;
  invoiceNo: string;
  /** The quotation or proforma this invoice bills, if it says. */
  against?: AgainstLink | null;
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

/**
 * Money received against no invoice: an advance, a deposit, a payment on
 * account. It carries its own receipt number, which is the number the
 * customer will quote back.
 */
export interface LedgerAdvance {
  id: string;
  /** The receipt voucher's serial. */
  number: string;
  /** The day the money arrived. */
  receivedOn: string;
  amount: number;
  currency?: string;
  method?: string;
  reference?: string;
  /** issued | adjusted | refunded | cancelled */
  state?: string;
  /** How much of it has since been set against invoices. */
  adjusted?: number;
  /** How much of it went back, and under which refund voucher. */
  refunded?: number;
  refundNumber?: string;
  refundedOn?: string;
  /** The proforma or invoice this money was taken against, where one
   *  was named. See domain/receipts/against. */
  against?: { kind: "proforma" | "invoice"; id: string; number: string; date: string } | null;
}

export type LedgerKind = "invoice" | "payment" | "advance" | "refund";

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
  /**
   * The bill this line came from, on the invoice line only.
   *
   * CARRIED RATHER THAN PARSED BACK OUT OF `id`. The id is
   * `invoice:<bill id>` and a caller could slice the prefix off, but then
   * every caller owns a copy of that format and the day the prefix changes
   * they all break quietly. The screen that needs this wants the invoice's
   * uploaded file, and showing the wrong customer's invoice is not a
   * failure anybody would notice from the screen.
   */
  billId?: string;
  /**
   * The document this line bills, on the invoice line only.
   *
   * REPORTED: "Everything must be interconnected." A statement that
   * names the invoice but not the quotation behind it still leaves
   * somebody reading two lists to join them up.
   */
  against?: AgainstLink | null;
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
  /**
   * Money received that no invoice has yet been set against.
   *
   * KEPT APART FROM `received`, which is what came in against invoices.
   * They answer different questions: "have they paid their bills" and "are
   * we holding money of theirs". Adding the two would let an advance make
   * a set of unpaid invoices look settled.
   */
  advanceHeld: number;
  /**
   * What the customer must actually send us today.
   *
   * REPORTED, A ₹2,21,250 INVOICE SHOWN AS OUTSTANDING WHILE WE SAT ON A
   * ₹2,21,250 ADVANCE OF THE SAME CUSTOMER'S — "the calculations are
   * wrong", and the reader was right: two true figures that contradict
   * each other on one line are a wrong answer however each was reached.
   *
   * `outstanding` and `advanceHeld` both stay exactly as they were, and
   * are still kept apart: an invoice must not look settled because a
   * deposit is sitting on the account, or nobody chases it. This is the
   * third figure that says what they come to together — outstanding less
   * what we are already holding, floored at zero, because holding more
   * than is billed is a credit and not a negative debt.
   *
   * It is NOT an allocation. Applying an advance to a named invoice is a
   * decision somebody makes, and it writes `adjusted` on the receipt.
   * This only stops the screen asking for money we already have.
   */
  dueNow: number;
  /**
   * Advance money credited to an invoice that the receipt does not know
   * about.
   *
   * REPORTED TWICE. Applying an advance writes in two places: a payment
   * onto the invoice, and `adjusted` onto the receipt. When the second
   * does not land, the invoice reads settled while the receipt still
   * reads "still held" — the same money in two states, and nothing on
   * screen saying so. The toast that reported it had scrolled away.
   *
   * This is the gap, in money: what the invoices say was paid out of
   * advances, less what the receipts admit to having given up. Zero on a
   * healthy account. Anything else is a write that did not land, and the
   * panel says so rather than leaving somebody to spot it.
   */
  unmarkedAdvance: number;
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

/**
 * An advance's one-line description.
 *
 * It names the receipt, because that is the number the customer will quote
 * back when they ring about it, and then how the money came — the same
 * rule a payment follows.
 */
export function advanceLabel(a: { number?: string; method?: string; reference?: string }): string {
  const how = [String(a.method ?? "").trim(), String(a.reference ?? "").trim()].filter(Boolean).join(" ");
  const head = String(a.number ?? "").trim()
    ? `Advance received — receipt ${String(a.number).trim()}`
    : "Advance received";
  return how ? `${head} · ${how}` : head;
}

/** A refund's one-line description, naming the voucher it went out on. */
export function refundLabel(a: { refundNumber?: string; number?: string }): string {
  const no = String(a.refundNumber ?? "").trim();
  const against = String(a.number ?? "").trim();
  const head = no ? `Advance refunded — voucher ${no}` : "Advance refunded";
  return against ? `${head} · against ${against}` : head;
}

export function buildStatement(
  bills: readonly LedgerBill[],
  advances: readonly LedgerAdvance[] = [],
): Statement {
  /* A CANCELLED RECEIPT IS NOT MONEY and never was; it leaves no trace on
     the account. A REFUNDED ONE IS DIFFERENT: the money did arrive and it
     did go back, and both halves are transactions the customer has
     documents for — a receipt voucher and a refund voucher. Hiding the
     pair would make the statement disagree with the two documents in
     their file, so both rows are drawn and they net to nothing. */
  const live = advances.filter((a) => String(a.state ?? "issued").toLowerCase() !== "cancelled");

  const currencies = new Set([
    ...bills.map((b) => String(b.currency || "INR")),
    ...live.map((a) => String(a.currency || "INR")),
  ]);
  const single = currencies.size <= 1;
  const currency = single ? ([...currencies][0] ?? "") : "";

  const rows: LedgerRow[] = [];
  let invoiced = 0;
  let received = 0;
  let writtenOffTotal = 0;
  let advanceHeld = 0;

  for (const bill of bills) {
    const cur = String(bill.currency || "INR");
    const writtenOff = String(bill.status ?? "") === "written_off";
    const amount = money(bill.amount);
    invoiced = round(invoiced + amount);

    rows.push({
      id: `invoice:${bill.id}`,
      billId: bill.id,
      kind: "invoice",
      on: day(bill.invoiceDate),
      label: `Invoice ${bill.invoiceNo || "(no number)"}`,
      invoiceNo: bill.invoiceNo,
      change: amount,
      currency: cur,
      balance: null,
      writtenOff,
      against: bill.against ?? null,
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

  /* What the INVOICES say came out of advances. The marker is the method
     applyAdvance stamps on the payment it creates — see
     domain/receipts/refund. */
  let creditedFromAdvances = 0;
  for (const bill of bills) {
    for (const p of bill.payments ?? []) {
      if (String(p.method ?? "").toLowerCase().includes("advance")) {
        creditedFromAdvances = round(creditedFromAdvances + money(p.amount));
      }
    }
  }
  /* …and what the RECEIPTS admit to. */
  let markedAdjusted = 0;

  for (const advance of live) {
    const amount = money(advance.amount);
    const backOut = money(advance.refunded);
    const applied = money(advance.adjusted);
    markedAdjusted = round(markedAdjusted + applied);
    /* HELD IS WHAT IS LEFT OF IT. An advance partly set against an invoice
       is no longer money we are sitting on, and one that has gone back is
       not money at all — counting either would show a credit the customer
       has already had the benefit of. */
    advanceHeld = round(advanceHeld + Math.max(0, amount - money(advance.adjusted) - backOut));

    rows.push({
      id: `advance:${advance.id}`,
      kind: "advance",
      on: day(advance.receivedOn),
      label: advanceLabel(advance),
      /* A RECEIPT NUMBER IS NOT AN INVOICE NUMBER, and this field is
         matched against invoices elsewhere — see paidAgainst. Putting the
         receipt's serial here would attach an advance to an invoice that
         happened to share it. */
      invoiceNo: "",
      /* ── THE SAME MONEY, COUNTED ONCE ──────────────────────────────
         REPORTED, with a screenshot: an invoice of ₹2,21,250 settled by
         an advance of ₹2,21,250, and a running balance of MINUS
         ₹2,21,250. The advance was credited twice — once here for its
         full value, and once as the "Advance adjusted" payment that
         applying it puts on the invoice.

         So this row credits only the part that has NOT been applied.
         The applied part is on the statement already, against the
         invoice it paid, which is where a reader expects to find it.
         The two together still come to the whole advance.

         `advanceHeld` above has always subtracted `adjusted`. It was
         only the running balance that double-counted, which is why the
         summary line read correctly while the column did not. */
      change: -Math.max(0, round(amount - applied)),
      currency: String(advance.currency || "INR"),
      balance: null,
      writtenOff: false,
    });

    /* The money going back, on the day it went, under its own voucher. */
    if (backOut > 0) {
      rows.push({
        id: `refund:${advance.id}`,
        kind: "refund",
        on: day(advance.refundedOn) || day(advance.receivedOn),
        label: refundLabel(advance),
        invoiceNo: "",
        change: backOut,
        currency: String(advance.currency || "INR"),
        balance: null,
        writtenOff: false,
      });
    }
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
    /* ADVANCES DO NOT REDUCE WHAT IS OUTSTANDING. They are not payment of
       any particular invoice until somebody sets them against one, and an
       unpaid invoice that looks settled because a deposit is sitting on
       the account is an invoice nobody chases. The running balance down
       the page does take them in — that is the account as a whole — but
       "outstanding" stays the question the Payment Tracker answers. */
    outstanding: round(invoiced - received - writtenOffTotal),
    writtenOff: writtenOffTotal,
    advanceHeld,
    /* …but the screen must not ASK for money we are already holding.
       See the note on Statement.dueNow. */
    dueNow: Math.max(0, round(invoiced - received - writtenOffTotal - advanceHeld)),
    unmarkedAdvance: Math.max(0, round(creditedFromAdvances - markedAdjusted)),
    currency,
  };
}
