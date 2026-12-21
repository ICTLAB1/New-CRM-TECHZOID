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
