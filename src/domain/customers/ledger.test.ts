import { describe, expect, it } from "vitest";
import {
  buildStatement, ledgerBills, paymentLabel,
  type LedgerAdvance, type LedgerBill,
} from "./ledger";

const bill = (over: Partial<LedgerBill> = {}): LedgerBill => ({
  id: "b1",
  invoiceNo: "INV-0001",
  invoiceDate: "2026-01-10",
  amount: 100000,
  currency: "INR",
  status: "open",
  payments: [],
  ...over,
});

describe("the statement of account", () => {
  it("is empty for a customer who has never been billed", () => {
    const s = buildStatement([]);
    expect(s.rows).toEqual([]);
    expect(s.invoiced).toBe(0);
    expect(s.outstanding).toBe(0);
  });

  it("puts an invoice in as a debit and a payment as a credit", () => {
    const s = buildStatement([bill({
      payments: [{ id: "p1", date: "2026-02-01", amount: 40000, method: "NEFT", reference: "N9931" }],
    })]);

    expect(s.rows.map((r) => [r.kind, r.change])).toEqual([
      ["invoice", 100000],
      ["payment", -40000],
    ]);
    expect(s.invoiced).toBe(100000);
    expect(s.received).toBe(40000);
    expect(s.outstanding).toBe(60000);
  });

  it("carries a running balance down the page", () => {
    const s = buildStatement([
      bill({ id: "b1", invoiceNo: "INV-1", invoiceDate: "2026-01-10", amount: 50000 }),
      bill({
        id: "b2", invoiceNo: "INV-2", invoiceDate: "2026-02-10", amount: 30000,
        payments: [{ id: "p1", date: "2026-02-20", amount: 20000 }],
      }),
    ]);

    expect(s.rows.map((r) => [r.on, r.balance])).toEqual([
      ["2026-01-10", 50000],
      ["2026-02-10", 80000],
      ["2026-02-20", 60000],
    ]);
  });

  it("reads oldest first, and an invoice comes before the payment made the same day", () => {
    const s = buildStatement([bill({
      invoiceDate: "2026-03-01",
      payments: [{ id: "p1", date: "2026-03-01", amount: 100000 }],
    })]);

    expect(s.rows.map((r) => r.kind)).toEqual(["invoice", "payment"]);
    expect(s.rows[1]!.balance).toBe(0);
  });

  it("lists a day's charge before a credit that landed on another bill the same day", () => {
    /* The two rows belong to different invoices, so nothing but the sort
       decides their order, and a statement reads charges before credits. */
    const s = buildStatement([
      bill({
        id: "b1", invoiceNo: "INV-1", invoiceDate: "2026-01-01", amount: 40000,
        payments: [{ id: "p1", date: "2026-03-01", amount: 40000 }],
      }),
      bill({ id: "b2", invoiceNo: "INV-2", invoiceDate: "2026-03-01", amount: 25000 }),
    ]);

    expect(s.rows.map((r) => r.id)).toEqual(["invoice:b1", "invoice:b2", "payment:b1:p1"]);
    expect(s.rows.map((r) => r.balance)).toEqual([40000, 65000, 25000]);
  });

  it("sits a payment with no date beside its own invoice, not at the top", () => {
    /* A payment sorted to the front would show money arriving before the
       invoice it answers — an advance nobody made. */
    const s = buildStatement([
      bill({ id: "b1", invoiceNo: "INV-1", invoiceDate: "2026-01-05", amount: 10000 }),
      bill({
        id: "b2", invoiceNo: "INV-2", invoiceDate: "2026-06-05", amount: 20000,
        payments: [{ id: "p1", date: "", amount: 20000 }],
      }),
    ]);

    expect(s.rows.map((r) => r.id)).toEqual(["invoice:b1", "invoice:b2", "payment:b2:p1"]);
    expect(s.rows.map((r) => r.balance)).toEqual([10000, 30000, 10000]);
  });

  it("withholds the balance when the bills are in more than one currency", () => {
    const s = buildStatement([
      bill({ id: "b1", currency: "INR", amount: 100000 }),
      bill({ id: "b2", currency: "USD", amount: 1200, invoiceDate: "2026-02-01", invoiceNo: "INV-2" }),
    ]);

    /* The rows are still there — each says its own currency — but nothing
       is added up, because rupees plus dollars is wrong in both. */
    expect(s.rows).toHaveLength(2);
    expect(s.rows.every((r) => r.balance === null)).toBe(true);
    expect(s.currency).toBe("");
  });

  it("still shows a written-off invoice, and stops counting it as owed", () => {
    const s = buildStatement([bill({ status: "written_off" })]);

    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]!.writtenOff).toBe(true);
    expect(s.rows[0]!.balance).toBe(0);
    expect(s.invoiced).toBe(100000);
    expect(s.outstanding).toBe(0);
  });

  it("writes off only the unpaid remainder of a part-paid invoice", () => {
    /* 100,000 billed, 30,000 taken, then written off: we gave up 70,000.
       Counting the whole invoice as written off would subtract the 30,000
       twice and end with the statement owing the customer 30,000. */
    const s = buildStatement([bill({
      status: "written_off",
      payments: [{ id: "p1", date: "2026-02-01", amount: 30000 }],
    })]);

    expect(s.received).toBe(30000);
    expect(s.writtenOff).toBe(70000);
    expect(s.outstanding).toBe(0);
    expect(s.rows[s.rows.length - 1]!.balance).toBe(0);
  });

  it("names a payment by how it came and what it quoted", () => {
    expect(paymentLabel({ method: "NEFT", reference: "N9931" })).toBe("Payment — NEFT N9931");
    expect(paymentLabel({ method: "Cheque" })).toBe("Payment — Cheque");
    expect(paymentLabel({})).toBe("Payment");
  });

  it("says so when an invoice has no number rather than printing nothing", () => {
    expect(buildStatement([bill({ invoiceNo: "" })]).rows[0]!.label).toBe("Invoice (no number)");
  });

  it("keeps paise straight across many rows", () => {
    const s = buildStatement([bill({
      amount: 1180.33,
      payments: [
        { id: "p1", date: "2026-02-01", amount: 590.11 },
        { id: "p2", date: "2026-02-02", amount: 590.22 },
      ],
    })]);

    expect(s.outstanding).toBe(0);
    expect(s.rows[s.rows.length - 1]!.balance).toBe(0);
  });
});

describe("the invoices a statement is built from", () => {
  const raised = {
    id: "d1", number: "TZ/INV/2026-27/0030", date: "2026-05-10",
    status: "Issued", amount: "1750973", currency: "INR",
  };

  it("takes in invoices raised in the CRM, not only tracked bills", () => {
    const list = ledgerBills({ invoices: [raised], bills: [] });
    expect(list).toHaveLength(1);
    expect(list[0]!.invoiceNo).toBe("TZ/INV/2026-27/0030");
    expect(list[0]!.amount).toBe(1750973);
  });

  it("leaves out a draft, which was never sent to anybody", () => {
    expect(ledgerBills({ invoices: [{ ...raised, status: "Draft" }] })).toEqual([]);
  });

  it("leaves out a cancelled invoice, which is not owed", () => {
    expect(ledgerBills({ invoices: [{ ...raised, status: "Cancelled" }] })).toEqual([]);
  });

  it("settles an invoice the CRM marks paid, and says where that came from", () => {
    const s = buildStatement(ledgerBills({ invoices: [{ ...raised, status: "Paid" }] }));
    expect(s.outstanding).toBe(0);
    /* Dated with the invoice rather than given a date nobody recorded. */
    const credit = s.rows[1]!;
    expect(credit.kind).toBe("payment");
    expect(credit.on).toBe("2026-05-10");
    expect(credit.label).toBe("Payment — marked paid in the CRM");
  });

  it("lets the tracked bill win where both hold the same invoice", () => {
    const list = ledgerBills({
      invoices: [raised],
      bills: [{
        id: "b1", invoiceNo: "TZ/INV/2026-27/0030", invoiceDate: "2026-05-10",
        amount: 1750973, currency: "INR", status: "open",
        payments: [{ id: "p1", date: "2026-06-01", amount: 1000000 }],
      }],
    });

    /* One invoice, not two: the bill is the copy that knows about the
       payment, and a statement that listed both would bill the customer
       twice for the same document. */
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe("b1");
    expect(buildStatement(list).outstanding).toBe(750973);
  });

  it("matches the two copies however the number was spaced or cased", () => {
    const list = ledgerBills({
      invoices: [{ ...raised, number: "tz/inv/2026-27/0030 " }],
      bills: [{
        id: "b1", invoiceNo: "TZ/INV/2026-27/0030", invoiceDate: "2026-05-10",
        amount: 1750973, currency: "INR", payments: [],
      }],
    });
    expect(list).toHaveLength(1);
  });

  it("keeps a bill whose number nothing in the CRM matches", () => {
    const list = ledgerBills({
      invoices: [raised],
      bills: [{ id: "b1", invoiceNo: "TALLY/0091", invoiceDate: "2026-07-01", amount: 50000, payments: [] }],
    });
    expect(list.map((b) => b.invoiceNo).sort()).toEqual(["TALLY/0091", "TZ/INV/2026-27/0030"]);
  });
});

describe("an advance, received before anything was billed", () => {
  const advance = (over: Partial<LedgerAdvance> = {}): LedgerAdvance => ({
    id: "a1",
    number: "TZ/RV/2627/0001",
    receivedOn: "2026-01-05",
    amount: 50000,
    currency: "INR",
    method: "NEFT",
    reference: "N7781",
    state: "issued",
    adjusted: 0,
    ...over,
  });

  it("is a credit on the statement, with its receipt number on it", () => {
    const s = buildStatement([], [advance()]);
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toMatchObject({ kind: "advance", change: -50000, on: "2026-01-05" });
    expect(s.rows[0]!.label).toBe("Advance received — receipt TZ/RV/2627/0001 · NEFT N7781");
  });

  it("takes the balance below nil when we are holding their money", () => {
    /* A credit balance is a real state of affairs, not an error to clamp. */
    const s = buildStatement([], [advance()]);
    expect(s.rows[0]!.balance).toBe(-50000);
    expect(s.advanceHeld).toBe(50000);
  });

  it("sits in date order among the invoices", () => {
    const s = buildStatement(
      [bill({ id: "b1", invoiceNo: "INV-1", invoiceDate: "2026-03-01", amount: 80000 })],
      [advance()],
    );
    expect(s.rows.map((r) => [r.on, r.kind, r.balance])).toEqual([
      ["2026-01-05", "advance", -50000],
      ["2026-03-01", "invoice", 30000],
    ]);
  });

  it("does not make an unpaid invoice look settled", () => {
    /* Outstanding is what the Payment Tracker chases. An advance is not
       payment of any particular invoice until somebody sets it against
       one, and an invoice that looks paid because a deposit is sitting on
       the account is an invoice nobody chases. */
    const s = buildStatement(
      [bill({ id: "b1", invoiceNo: "INV-1", invoiceDate: "2026-03-01", amount: 80000 })],
      [advance()],
    );
    expect(s.outstanding).toBe(80000);
    expect(s.advanceHeld).toBe(50000);
    /* And the two are never added: received is money against invoices. */
    expect(s.received).toBe(0);
  });

  it("holds only what is left of one already part-adjusted, AND CREDITS ONLY THAT", () => {
    /* CHANGED DELIBERATELY, and this is the reasoning that was wrong
       before: "the receipt itself is still the full credit on the
       statement, because the set-off shows as its own entry against the
       invoice it went to". Both of those being true is the bug — the
       set-off entry IS the applied part, so crediting the full receipt
       here counts the same money a second time.

       Reported with a screenshot: a ₹2,21,250 invoice settled by a
       ₹2,21,250 advance, and a running balance of MINUS ₹2,21,250. */
    const s = buildStatement([], [advance({ adjusted: 20000 })]);
    expect(s.advanceHeld).toBe(30000);
    expect(s.rows[0]!.change).toBe(-30000);
  });

  it("CREDITS AN APPLIED ADVANCE EXACTLY ONCE, end to end", () => {
    /* The screenshot, as a test. Invoice, the payment that applying it
       puts on the invoice, and the receipt — and the account comes to
       nothing, not to minus the whole invoice. */
    const s = buildStatement(
      [{
        id: "b1", invoiceNo: "TTPL/2026-27/399", invoiceDate: "2026-12-17",
        dueDate: "2027-01-16", amount: 221250, currency: "INR", status: "open",
        payments: [{ id: "p1", amount: 221250, date: "2026-12-17", method: "Advance adjusted", reference: "RV/26-27/0001" }],
      }] as never,
      [{
        id: "a1", number: "RV/26-27/0001", receivedOn: "2026-12-17",
        amount: 221250, currency: "INR", state: "adjusted", adjusted: 221250, refunded: 0,
      }] as never,
    );
    expect(s.invoiced).toBe(221250);
    expect(s.received).toBe(221250);
    expect(s.outstanding).toBe(0);
    expect(s.advanceHeld).toBe(0);
    expect(s.dueNow).toBe(0);
    /* The account nets to nothing — the figure that read −₹2,21,250. */
    const net = s.rows.reduce((n, r) => n + r.change, 0);
    expect(net).toBe(0);
  });

  it("leaves a cancelled receipt out of the account entirely", () => {
    const s = buildStatement([], [advance({ state: "cancelled" })]);
    expect(s.rows).toEqual([]);
    expect(s.advanceHeld).toBe(0);
  });

  it("shows both halves of a refunded advance, which net to nothing", () => {
    /* CHANGED DELIBERATELY once refunds became documents of their own.
       The money arrived and the money went back; the customer holds a
       receipt voucher and a refund voucher for the two. Hiding the pair
       made the statement disagree with their own file. */
    const s = buildStatement([], [advance({
      state: "refunded",
      refunded: 50000,
      refundNumber: "RF/26-27/0001",
      refundedOn: "2026-02-20",
    })]);

    expect(s.rows.map((r) => [r.kind, r.change])).toEqual([
      ["advance", -50000],
      ["refund", 50000],
    ]);
    expect(s.rows[1]!.label).toBe("Advance refunded — voucher RF/26-27/0001 · against TZ/RV/2627/0001");
    expect(s.rows[1]!.balance).toBe(0);
    /* Nothing is held any more: it went back. */
    expect(s.advanceHeld).toBe(0);
  });

  it("holds only what is left after a part refund", () => {
    const s = buildStatement([], [advance({
      refunded: 20000, refundNumber: "RF/26-27/0002", refundedOn: "2026-02-20",
    })]);
    expect(s.advanceHeld).toBe(30000);
    expect(s.rows.map((r) => r.kind)).toEqual(["advance", "refund"]);
  });

  it("still shows nothing at all for a cancelled receipt", () => {
    /* A cancelled voucher is not money and never was. */
    const s = buildStatement([], [advance({ state: "cancelled" })]);
    expect(s.rows).toEqual([]);
    expect(s.advanceHeld).toBe(0);
  });

  it("names the receipt even when we know nothing about how it came", () => {
    expect(buildStatement([], [advance({ method: "", reference: "" })]).rows[0]!.label)
      .toBe("Advance received — receipt TZ/RV/2627/0001");
  });

  it("never lets a receipt number be read as an invoice number", () => {
    /* paidAgainst matches invoice rows by number; a receipt serial in
       that field would attach an advance to an invoice sharing it. */
    expect(buildStatement([], [advance()]).rows[0]!.invoiceNo).toBe("");
  });

  it("withholds the balance when an advance is in another currency", () => {
    const s = buildStatement(
      [bill({ id: "b1", currency: "INR" })],
      [advance({ currency: "USD" })],
    );
    expect(s.currency).toBe("");
    expect(s.rows.every((r) => r.balance === null)).toBe(true);
  });
});

describe("what the customer must actually send us today", () => {
  /**
   * REPORTED, with a screenshot: "the calculations are wrong". An invoice
   * for ₹2,21,250 shown as outstanding, on an account holding an advance
   * of ₹2,21,250 from the same customer. Both figures were true. The line
   * as a whole asked for money we already had.
   */
  const invoice = (amount: number) => ({
    id: "b1", invoiceNo: "TTPL/2026-27/399", invoiceDate: "2026-12-17",
    dueDate: "2027-01-16", amount, currency: "INR", status: "open", payments: [],
  });
  const advance = (amount: number, over: Record<string, unknown> = {}) => ({
    id: "a1", number: "RV/26-27/0001", receivedOn: "2026-12-17",
    amount, currency: "INR", state: "issued", adjusted: 0, refunded: 0, ...over,
  });

  it("IS NOTHING WHEN THE ADVANCE COVERS THE INVOICE EXACTLY", () => {
    const s = buildStatement([invoice(221250)] as never, [advance(221250)] as never);
    // The two figures that contradicted each other are unchanged…
    expect(s.outstanding).toBe(221250);
    expect(s.advanceHeld).toBe(221250);
    // …and this is what they come to.
    expect(s.dueNow).toBe(0);
  });

  it("is the shortfall when the advance covers only part", () => {
    const s = buildStatement([invoice(221250)] as never, [advance(100000)] as never);
    expect(s.dueNow).toBe(121250);
  });

  it("NEVER GOES NEGATIVE when we hold more than was billed", () => {
    /* Holding ₹3,00,000 against a ₹2,21,250 invoice is a credit of
       ₹78,750, not a debt of minus ₹78,750 — and a negative "to collect"
       on screen reads as the customer owing us a refund. */
    const s = buildStatement([invoice(221250)] as never, [advance(300000)] as never);
    expect(s.dueNow).toBe(0);
    expect(s.advanceHeld).toBe(300000);
  });

  it("is the whole invoice when no advance is held", () => {
    const s = buildStatement([invoice(221250)] as never, [] as never);
    expect(s.dueNow).toBe(221250);
    expect(s.dueNow).toBe(s.outstanding);
  });

  it("counts only what is LEFT of an advance, not what has been applied", () => {
    const s = buildStatement([invoice(221250)] as never, [advance(221250, { adjusted: 221250 })] as never);
    expect(s.advanceHeld).toBe(0);
    // Applied money also went into `received`, so nothing is owed either way.
    expect(s.dueNow).toBe(s.outstanding);
  });

  it("does not count an advance that has gone back to the customer", () => {
    const s = buildStatement([invoice(221250)] as never, [advance(221250, { refunded: 221250 })] as never);
    expect(s.advanceHeld).toBe(0);
    expect(s.dueNow).toBe(221250);
  });
});

describe("an allocation that only half landed", () => {
  /**
   * REPORTED TWICE, the second time with a screenshot showing the
   * invoice settled and the receipt still reading "₹2,21,250 still
   * held". Applying an advance writes a payment onto the invoice and
   * `adjusted` onto the receipt; when the second write does not land,
   * the same money is in two states and nothing said so.
   */
  const invoiceWithAdvancePayment = (amount: number) => ({
    id: "b1", invoiceNo: "TTPL/2026-27/399", invoiceDate: "2026-12-17",
    dueDate: "2027-01-16", amount, currency: "INR", status: "open",
    payments: [{ id: "p1", amount, date: "2026-12-17", method: "Advance adjusted", reference: "RV/26-27/0001" }],
  });
  const receipt = (over: Record<string, unknown> = {}) => ({
    id: "a1", number: "RV/26-27/0001", receivedOn: "2026-12-17",
    amount: 221250, currency: "INR", state: "issued", adjusted: 0, refunded: 0, ...over,
  });

  it("SPOTS THE GAP when the receipt was never marked", () => {
    const s = buildStatement([invoiceWithAdvancePayment(221250)] as never, [receipt()] as never);
    expect(s.unmarkedAdvance).toBe(221250);
    /* The symptoms the screenshot showed, all still true… */
    expect(s.outstanding).toBe(0);
    expect(s.advanceHeld).toBe(221250);
  });

  it("is nothing once both halves have landed", () => {
    const s = buildStatement(
      [invoiceWithAdvancePayment(221250)] as never,
      [receipt({ adjusted: 221250, state: "adjusted" })] as never,
    );
    expect(s.unmarkedAdvance).toBe(0);
    expect(s.advanceHeld).toBe(0);
  });

  it("is nothing on an account with no advances at all", () => {
    const s = buildStatement(
      [{
        id: "b1", invoiceNo: "X", invoiceDate: "2026-12-17", dueDate: "2027-01-16",
        amount: 50000, currency: "INR", status: "open",
        payments: [{ id: "p1", amount: 50000, date: "2026-12-18", method: "NEFT", reference: "UTR1" }],
      }] as never,
      [] as never,
    );
    expect(s.unmarkedAdvance).toBe(0);
  });

  it("NEVER GOES NEGATIVE when more is marked than was credited", () => {
    /* An advance adjusted against a bill that was since deleted. The
       account is odd, but "minus ₹50,000 does not add up" is not a
       sentence anybody can act on. */
    const s = buildStatement([] as never, [receipt({ adjusted: 50000 })] as never);
    expect(s.unmarkedAdvance).toBe(0);
  });

  it("reports only the part that is missing", () => {
    const s = buildStatement(
      [invoiceWithAdvancePayment(221250)] as never,
      [receipt({ adjusted: 100000 })] as never,
    );
    expect(s.unmarkedAdvance).toBe(121250);
  });
});

/**
 * The bill behind an invoice line.
 *
 * Carried on the row so the account panel can find that invoice's uploaded
 * file. Parsed back out of `id` by a caller it would be one copy of the id
 * format per caller, and showing one customer's invoice under another's
 * name is not a failure anybody would spot from the screen.
 */
describe("an invoice line names its bill", () => {
  const bill = (over: Record<string, unknown> = {}) => ({
    id: "b-77", invoiceNo: "TZ/INV/2627/0042", invoiceDate: "2026-12-11",
    dueOn: "2026-12-26", amount: 118000, balance: 118000, currency: "INR",
    daysOverdue: 0, status: "open", payments: [], ...over,
  });

  it("carries the bill id on the invoice row", () => {
    const st = buildStatement([bill()] as never);
    const row = st.rows.find((r) => r.kind === "invoice");
    expect(row?.billId).toBe("b-77");
  });

  /* A payment is not a bill, and a payment row claiming one would put a
     file under the wrong line. */
  it("leaves it off a payment row", () => {
    const st = buildStatement(
      [bill({ payments: [{ id: "p1", date: "2026-12-20", amount: 118000, method: "NEFT" }] })] as never,
    );
    const paid = st.rows.find((r) => r.kind === "payment");
    expect(paid).toBeTruthy();
    expect(paid?.billId).toBeUndefined();
  });
});
