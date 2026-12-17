import { describe, expect, it } from "vitest";

import { retraction } from "./statementEntry";
import { buildStatement, type LedgerAdvance, type LedgerBill } from "./ledger";

/**
 * Taking a wrong line off a statement.
 *
 * REPORTED: the same ₹2,21,250 appeared twice — once as a payment on the
 * invoice, once as an advance held — and there was no way to take either
 * off. "no delete options showing".
 */

const bill = (o: Partial<LedgerBill> = {}): LedgerBill => ({
  id: "b1",
  invoiceNo: "TTPL/2026-27/399",
  invoiceDate: "2026-12-17",
  amount: 221250,
  currency: "INR",
  payments: [],
  ...o,
});

const advance = (o: Partial<LedgerAdvance> = {}): LedgerAdvance => ({
  id: "v1",
  number: "RV/26-27/0001",
  receivedOn: "2026-12-17",
  amount: 221250,
  currency: "INR",
  state: "issued",
  ...o,
});

const rowOf = (statement: ReturnType<typeof buildStatement>, kind: string) =>
  statement.rows.find((r) => r.kind === kind)!;

describe("retracting a line of a statement", () => {
  it("cancels a receipt voucher rather than deleting it", () => {
    /* It is a tax document. The serial has to stay spent — the table's
       own comment says so — and cancelling is a state, not a delete. */
    const s = buildStatement([bill()], [advance()]);
    const r = retraction(rowOf(s, "advance"), s);
    expect(r.can).toBe(true);
    if (!r.can) return;
    expect(r.action).toEqual({ do: "cancel-voucher", voucherId: "v1" });
    expect(r.verb).toBe("Cancel");
    expect(r.warning).toMatch(/serial stays spent/);
  });

  it("takes a cancelled advance off the statement altogether", () => {
    /* Which is what makes cancelling the right answer to the duplicate:
       the line goes, the number does not. */
    const s = buildStatement([bill()], [advance({ state: "cancelled" })]);
    expect(s.rows.some((r) => r.kind === "advance")).toBe(false);
    expect(s.advanceHeld).toBe(0);
  });

  it("will not cancel a receipt the refund voucher refers to", () => {
    const s = buildStatement([bill()], [advance({
      refunded: 221250, refundNumber: "RF/26-27/0001", refundedOn: "2026-12-18", state: "refunded",
    })]);
    const r = retraction(rowOf(s, "advance"), s);
    expect(r.can).toBe(false);
    if (r.can) return;
    expect(r.why).toMatch(/refund voucher/);
  });

  it("will not unsay a refund", () => {
    const s = buildStatement([bill()], [advance({
      refunded: 221250, refundNumber: "RF/26-27/0001", refundedOn: "2026-12-18", state: "refunded",
    })]);
    const r = retraction(rowOf(s, "refund"), s);
    expect(r.can).toBe(false);
  });

  it("removes a payment from its bill, and says the invoice goes back to being owed", () => {
    const s = buildStatement(
      [bill({ payments: [{ id: "p9", date: "2026-12-17", amount: 221250, method: "NEFT / RTGS" }] })],
      [],
    );
    const r = retraction(rowOf(s, "payment"), s);
    expect(r.can).toBe(true);
    if (!r.can) return;
    expect(r.action).toEqual({ do: "delete-payment", billId: "b1", paymentId: "p9" });
    expect(r.warning).toMatch(/back to being owed/);
  });

  it("deletes a tracker bill, warning that its payments go too", () => {
    const s = buildStatement(
      [bill({ payments: [{ id: "p9", amount: 1000 }] })],
      [],
    );
    const r = retraction(rowOf(s, "invoice"), s);
    expect(r.can).toBe(true);
    if (!r.can) return;
    expect(r.action).toEqual({ do: "delete-bill", billId: "b1" });
    expect(r.warning).toMatch(/payments recorded against this invoice go with it/);
  });

  it("sends an invoice raised in the CRM to the screen that owns it", () => {
    /* Deleting the ledger's copy would leave the invoice in existence and
       missing from the customer's account — worse than no button. */
    const s = buildStatement([bill({ id: "doc:q7" })], []);
    const r = retraction(rowOf(s, "invoice"), s);
    expect(r.can).toBe(false);
    if (r.can) return;
    expect(r.why).toMatch(/Invoices screen/);
  });

  it("sends a CRM invoice's 'marked paid' credit to the same place", () => {
    /* That credit is the invoice's STATUS, not a payment record. There is
       nothing here to delete, and the bill id holds a colon of its own —
       which is why the payment id is read from the end. */
    const s = buildStatement([{
      id: "doc:q7", invoiceNo: "TTPL/2026-27/400", invoiceDate: "2026-12-17",
      amount: 5000, currency: "INR",
      payments: [{ id: "q7:paid", amount: 5000, method: "marked paid in the CRM" }],
    }], []);
    const r = retraction(rowOf(s, "payment"), s);
    expect(r.can).toBe(false);
    if (r.can) return;
    expect(r.why).toMatch(/status on the Invoices screen/);
  });

  it("refuses a row it does not recognise rather than guessing", () => {
    const r = retraction({
      id: "something-else", kind: "invoice", on: "2026-12-17", label: "x",
      invoiceNo: "", change: 0, currency: "INR", balance: null, writtenOff: false,
    });
    expect(r.can).toBe(false);
  });
});
