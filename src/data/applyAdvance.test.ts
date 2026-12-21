import { describe, expect, it } from "vitest";
import { owedOn, whyNot } from "./applyAdvance";
import type { ReceiptVoucher } from "../domain/receipts/voucher";

/**
 * Whether an advance may go against a bill, and how much is left on it.
 *
 * The arithmetic of applying one is domain/receipts/refund.applyAdvance,
 * tested there. These are the refusals — each one a way the money could
 * go wrong, and each one said in words rather than by greying a button
 * out and leaving somebody to guess.
 *
 * All names and figures are invented.
 */

const advance = (over: Partial<ReceiptVoucher> = {}): ReceiptVoucher => ({
  id: "rv1",
  ownerId: "u1",
  companyId: "co1",
  customerId: "c1",
  customerName: "TEST Customer - ignore",
  number: "RV/26-27/0001",
  receivedOn: "2026-12-17",
  amount: 221250,
  currency: "INR",
  state: "issued",
  adjusted: 0,
  refunded: 0,
  ...over,
} as ReceiptVoucher);

const bill = (over: Record<string, unknown> = {}) => ({
  amount: 221250,
  currency: "INR",
  status: "open",
  payments: [],
  ...over,
});

describe("what is still owed on a bill", () => {
  it("takes off the payments already on it", () => {
    expect(owedOn(bill({ payments: [{ amount: 100000 }, { amount: 21250 }] }))).toBe(100000);
  });

  it("is nothing once it is settled, never a negative", () => {
    expect(owedOn(bill({ payments: [{ amount: 221250 }] }))).toBe(0);
    /* An overpayment is a credit elsewhere, not a negative debt here —
       and a negative "still owed" would make the advance dialog offer
       to apply a negative amount. */
    expect(owedOn(bill({ payments: [{ amount: 300000 }] }))).toBe(0);
  });

  it("reads a bill with no payments at all", () => {
    expect(owedOn(bill({ payments: undefined }))).toBe(221250);
  });

  it("does not trip over a figure typed as text", () => {
    expect(owedOn({ amount: "221250", payments: [{ amount: "21250" }] })).toBe(200000);
  });
});

describe("whether this advance may go against this bill", () => {
  it("says yes when there is money on it and money owed", () => {
    expect(whyNot(advance(), bill())).toBe("");
  });

  it("REFUSES TO ADD A DOLLAR TO A RUPEE", () => {
    /* ₹100 of a dollar advance is not ₹100. Converting needs a rate and
       a decision about WHICH rate, and getting it wrong produces a
       figure that looks authoritative and is not. */
    expect(whyNot(advance({ currency: "USD" }), bill({ currency: "INR" })))
      .toBe("The advance is in USD and the invoice is in INR.");
    expect(whyNot(advance({ currency: "USD" }), bill({ currency: "USD" }))).toBe("");
  });

  it("treats a missing currency as rupees on both sides", () => {
    expect(whyNot(advance({ currency: "" }), bill({ currency: undefined }))).toBe("");
  });

  it("refuses an advance with nothing left on it", () => {
    expect(whyNot(advance({ adjusted: 221250 }), bill())).toMatch(/nothing left/);
    expect(whyNot(advance({ refunded: 221250 }), bill())).toMatch(/nothing left/);
  });

  it("refuses a cancelled advance", () => {
    expect(whyNot(advance({ state: "cancelled" }), bill())).toMatch(/nothing left|cancelled/);
  });

  it("refuses a bill that is already settled", () => {
    expect(whyNot(advance(), bill({ payments: [{ amount: 221250 }] })))
      .toBe("That invoice is already settled.");
  });

  it("REFUSES ONE THAT WAS WRITTEN OFF", () => {
    /* Crediting a bill somebody gave up on would quietly turn a
       write-off back into revenue. */
    expect(whyNot(advance(), bill({ status: "written_off" })))
      .toBe("That invoice was written off.");
  });

  it("allows a part-used advance against a part-paid bill", () => {
    expect(whyNot(advance({ adjusted: 100000 }), bill({ payments: [{ amount: 50000 }] }))).toBe("");
  });
});

describe("marking how much of an advance has been used", () => {
  /**
   * The demo store stands in for the database here, so what this proves
   * is the SHAPE of the write: two fields, and nothing else touched.
   *
   * WHAT IT CANNOT PROVE is the branch that matters most — that a write
   * the database refuses is reported rather than passing silently. That
   * needs row-level security and a signed-in user, so it is only
   * exercised against a real server. It is written as a thrown error for
   * exactly that reason: an allocation nobody was told had failed is
   * what was reported twice, and the statement now also carries
   * `unmarkedAdvance` so a half-landed one shows on screen even if the
   * error is missed.
   */
  it("TOUCHES THE TWO FIELDS AND NOTHING ELSE", async () => {
    const { markAdjusted, saveVoucher, listVouchers } = await import("./receiptVouchers");
    const original = advance({ id: "rv-mark", customerId: "cust-mark", reference: "UTR-9", notes: "keep me" });
    await saveVoucher(original);

    await markAdjusted("rv-mark", 100000, "issued");

    const back = (await listVouchers("cust-mark")).find((v) => v.id === "rv-mark")!;
    expect(back.adjusted).toBe(100000);
    expect(back.state).toBe("issued");
    /* The fields a full-row upsert would have rewritten from a stale
       copy — which is why this is an update and not an upsert. */
    expect(back.reference).toBe("UTR-9");
    expect(back.notes).toBe("keep me");
    expect(back.amount).toBe(221250);
  });

  it("marks it used up once nothing is left", async () => {
    const { markAdjusted, saveVoucher, listVouchers } = await import("./receiptVouchers");
    await saveVoucher(advance({ id: "rv-full", customerId: "cust-full" }));
    await markAdjusted("rv-full", 221250, "adjusted");
    const back = (await listVouchers("cust-full")).find((v) => v.id === "rv-full")!;
    expect(back.state).toBe("adjusted");
  });

  it("refuses to mark nothing at all", async () => {
    const { markAdjusted } = await import("./receiptVouchers");
    await expect(markAdjusted("", 1, "issued")).rejects.toThrow(/No receipt voucher/);
  });
});
