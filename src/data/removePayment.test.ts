import { describe, expect, it } from "vitest";

import {
  billFromRow, billToRow, blankBill, listBills, removePayment, saveBill,
  type PaymentBill,
} from "./paymentTracker";

/**
 * Taking a payment back off a bill.
 *
 * REPORTED, from a customer's statement: the same money had been recorded
 * twice — once as a payment on the invoice, once as an advance — and
 * there was no way to take either off.
 *
 * THE BILL HAS TO START BEING CHASED AGAIN. A bill marked paid by a
 * payment that is then removed, and left marked paid, has had its balance
 * quietly written off and the customer is never asked for it. That rule
 * lives in statusAfterPayments; this checks the correction goes through
 * it.
 *
 * These run against the in-memory store the preview build uses, which is
 * the same code path minus the network.
 */

const billWith = async (payments: { id: string; amount: number }[]) => {
  const b = blankBill("u1", null);
  return saveBill({
    ...b,
    id: `b-${Math.random().toString(36).slice(2)}`,
    invoiceNo: "TTPL/2026-27/399",
    customerId: "c1",
    amount: 221250,
    status: "open",
    payments: payments.map((p) => ({
      ...p, date: "2026-12-17", method: "Bank Transfer / NEFT / RTGS", reference: "N7781",
    })),
  });
};

const reread = async (id: string) => (await listBills(null)).find((b) => b.id === id)!;

describe("removing a payment from a bill", () => {
  it("takes the payment off and reduces what has been paid", async () => {
    const bill = await billWith([{ id: "p1", amount: 100000 }, { id: "p2", amount: 21250 }]);
    await removePayment(bill.id, "p2");

    const after = await reread(bill.id);
    expect(after.payments.map((p) => p.id)).toEqual(["p1"]);
    expect(after.amountPaid).toBe(100000);
  });

  it("starts chasing a bill that was only paid by the payment removed", async () => {
    const bill = await billWith([{ id: "p9", amount: 221250 }]);
    expect((await saveBill({ ...bill, status: "paid" })).status).toBe("paid");

    await removePayment(bill.id, "p9");

    const after = await reread(bill.id);
    expect(after.status).toBe("open");
    expect(after.amountPaid).toBe(0);
  });

  it("leaves a bill written off written off", async () => {
    /* That is a decision somebody made about a debt, not arithmetic. */
    const bill = await billWith([{ id: "p9", amount: 1000 }]);
    await saveBill({ ...bill, status: "written_off" });

    await removePayment(bill.id, "p9");

    expect((await reread(bill.id)).status).toBe("written_off");
  });

  it("says so rather than silently doing nothing when the payment has gone", async () => {
    const bill = await billWith([{ id: "p9", amount: 1000 }]);
    await expect(removePayment(bill.id, "p-nope")).rejects.toThrow(/no longer on this invoice/);
    /* And the bill is untouched. */
    expect((await reread(bill.id)).payments).toHaveLength(1);
  });

  it("says so when the invoice itself has gone", async () => {
    await expect(removePayment("b-nope", "p1")).rejects.toThrow(/no longer here/);
  });

  it("refuses an empty id rather than guessing at one", async () => {
    await expect(removePayment("", "p1")).rejects.toThrow(/No payment to remove/);
    await expect(removePayment("b1", "")).rejects.toThrow(/No payment to remove/);
  });
});

/**
 * The row's data blob is shared, so saving a bill must not empty it.
 *
 * FOUND while wiring invoices to their quotations: `toRow` rebuilt
 * `data` from the two fields it knew about, so the WhatsApp send log the
 * SERVER writes there was dropped the next time anybody saved that bill
 * in a browser. A store that forgets what it was not expecting is a
 * store nothing else can safely build on.
 */
describe("saving a bill", () => {
  /* THROUGH THE ROW, not through the demo store. The demo store keeps
     whole objects, so a save-and-reread there proves nothing about the
     database round-trip — this exact test passed while `toRow` was
     dropping the server's own data. */
  const roundTrip = (b: PaymentBill) => billFromRow({
    ...billToRow(b),
    /* The columns a real row carries back that toRow does not write. */
    id: b.id, created_at: b.createdAt,
  });

  it("keeps what the server put in the row that this file knows nothing about", async () => {
    const bill = await billWith([]);
    /* As the WhatsApp tax-invoice send does, server-side. */
    const withLog: PaymentBill = {
      ...bill,
      extra: { whatsappSends: [{ wamid: "wamid.X", status: "accepted" }] },
    };

    const after = roundTrip(withLog);
    expect((after.extra?.whatsappSends as unknown[])?.length).toBe(1);
  });

  it("lets this file's own fields win over a stale copy in that blob", async () => {
    /* `extra` is spread first on purpose. An old `payments` left in
       there must not overwrite the live one. */
    const bill = await billWith([{ id: "p1", amount: 500 }]);
    const after = roundTrip({ ...bill, extra: { payments: [], notes: "stale" } });
    expect(after.payments).toHaveLength(1);
    expect(after.notes).toBe(bill.notes);
  });

  it("keeps the quotation the invoice bills", async () => {
    const bill = await billWith([]);
    const after = roundTrip({
      ...bill,
      against: { source: "quotation", id: "q1", number: "TZ/QT/2627/0117" },
    });
    expect(after.against).toEqual({
      source: "quotation", id: "q1", number: "TZ/QT/2627/0117",
    });
  });

  it("refuses a half-written link rather than storing one nobody can read", async () => {
    /* An id with no number is a bill claiming a document that cannot be
       named on screen. */
    const bill = await billWith([]);
    expect(roundTrip({ ...bill, against: { source: "quotation", id: "q1", number: "" } }).against)
      .toBeNull();
    /* And the live store agrees with the demo one. */
    await saveBill({ ...bill, against: { source: "quotation", id: "q1", number: "" } });
    expect((await reread(bill.id)).against).toBeNull();
  });
});
