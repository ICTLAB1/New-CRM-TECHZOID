import { describe, expect, it } from "vitest";
import {
  applyAdvance, blankRefund, refundable, refundProblem, refundTax, stateAfterRefund,
  type RefundVoucher,
} from "./refund";
import { blankVoucher, type ReceiptVoucher } from "./voucher";

const receipt = (over: Partial<ReceiptVoucher> = {}): ReceiptVoucher => ({
  ...blankVoucher("u1", "co1"),
  id: "rv-1",
  customerId: "c1",
  customerName: "Acme Manufacturing India Pvt Ltd",
  number: "RV/26-27/0001",
  receivedOn: "2026-12-17",
  amount: 118000,
  description: "Advance against supply of Microsoft 365 licences",
  supply: "services",
  taxRate: 18,
  placeOfSupply: "Delhi",
  sellerState: "Delhi",
  ...over,
});

const refund = (against: ReceiptVoucher, over: Partial<RefundVoucher> = {}): RefundVoucher => ({
  ...blankRefund("u1", "co1", against),
  number: "RF/26-27/0001",
  refundedOn: "2027-01-10",
  ...over,
});

describe("what is left to refund", () => {
  it("is the whole advance when nothing has been done with it", () => {
    expect(refundable(receipt())).toBe(118000);
  });

  it("is only the unused part of one already set against an invoice", () => {
    expect(refundable(receipt({ adjusted: 18000 }))).toBe(100000);
  });

  it("is nothing on a cancelled or already refunded voucher", () => {
    expect(refundable(receipt({ state: "cancelled" }))).toBe(0);
    expect(refundable(receipt({ state: "refunded" }))).toBe(0);
  });
});

describe("a refund voucher, raised against its receipt", () => {
  it("carries the number and date of the receipt it answers", () => {
    /* Rule 51(e). It is the only particular pointing at another
       document, and it is why a "payment returned" email cannot do this
       job. */
    const r = blankRefund("u1", "co1", receipt());
    expect(r.againstNumber).toBe("RV/26-27/0001");
    expect(r.againstDate).toBe("2026-12-17");
    expect(r.againstId).toBe("rv-1");
  });

  it("offers the whole unused advance by default", () => {
    expect(blankRefund("u1", "co1", receipt()).amount).toBe(118000);
    expect(blankRefund("u1", "co1", receipt({ adjusted: 18000 })).amount).toBe(100000);
  });

  it("takes the supply's description and currency from the receipt", () => {
    const r = blankRefund("u1", "co1", receipt());
    expect(r.description).toBe("Advance against supply of Microsoft 365 licences");
    expect(r.currency).toBe("INR");
  });
});

describe("the tax on a refund", () => {
  it("returns the whole of what was paid on a whole refund", () => {
    const against = receipt();
    const t = refundTax(refund(against), against);
    expect(t.taxable).toBe(100000);
    expect(t.tax).toBe(18000);
    expect(t.total).toBe(118000);
    expect(t.cgst).toBe(9000);
    expect(t.sgst).toBe(9000);
  });

  it("returns the corresponding part of a part refund, and says it is one", () => {
    const against = receipt();
    const t = refundTax(refund(against, { amount: 59000 }), against);
    expect(t.taxable).toBe(50000);
    expect(t.tax).toBe(9000);
    expect(t.total).toBe(59000);
    expect(t.notes[0]).toMatch(/part refund of receipt voucher RV\/26-27\/0001/);
  });

  it("does not recompute the tax from the rate", () => {
    /* The receipt settled the rate and the inclusive question. A refund
       returns what was PAID; recomputing would quietly correct an
       earlier voucher and leave the two disagreeing about one sum. */
    const against = receipt({ amountIsInclusive: false, amount: 100000 });
    const t = refundTax(refund(against, { amount: 100000 }), against);
    expect(t.taxable).toBe(100000);
    expect(t.tax).toBe(18000);
    expect(t.total).toBe(118000);
  });

  it("returns no tax on a goods advance, because none was paid", () => {
    const against = receipt({ supply: "goods" });
    const t = refundTax(refund(against), against);
    expect(t.tax).toBe(0);
    expect(t.rate).toBeNull();
  });

  it("returns IGST where IGST was paid", () => {
    const against = receipt({ placeOfSupply: "Maharashtra" });
    const t = refundTax(refund(against), against);
    expect(t.igst).toBe(18000);
    expect(t.cgst).toBe(0);
  });

  it("never lets the two halves disagree with the tax by a paisa", () => {
    const against = receipt({ amount: 1000.33, taxRate: 5 });
    const t = refundTax(refund(against, { amount: 333.11 }), against);
    expect(t.cgst + t.sgst).toBeCloseTo(t.tax, 2);
  });

  it("apportions nothing from a receipt of nothing, rather than dividing by zero", () => {
    const against = receipt({ amount: 0 });
    const t = refundTax(refund(against, { amount: 0 }), against);
    expect(Number.isFinite(t.tax)).toBe(true);
    expect(t.tax).toBe(0);
  });
});

describe("what stops a refund voucher being issued", () => {
  it("passes a complete one", () => {
    const against = receipt();
    expect(refundProblem(refund(against), against)).toBe("");
  });

  it("refuses one against an advance already set against an invoice", () => {
    /* Section 31(3)(e) allows this only where no tax invoice has been
       issued against the advance. */
    const against = receipt({ adjusted: 18000 });
    expect(refundProblem(refund(against, { amount: 1000 }), against))
      .toMatch(/only be issued where no invoice has been raised/);
  });

  it("refuses one against a cancelled receipt", () => {
    const against = receipt({ state: "cancelled" });
    expect(refundProblem(refund(against, { amount: 1000 }), against))
      .toMatch(/was cancelled/);
  });

  it("refuses a second refund of the same advance", () => {
    const against = receipt({ state: "refunded" });
    expect(refundProblem(refund(against, { amount: 1000 }), against))
      .toMatch(/Nothing is left/);
  });

  it("refuses to give back more than came in", () => {
    const against = receipt();
    expect(refundProblem(refund(against, { amount: 200000 }), against))
      .toMatch(/Only 118000 is left/);
  });

  it("refuses one with no amount", () => {
    const against = receipt();
    expect(refundProblem(refund(against, { amount: 0 }), against)).toMatch(/needs the amount/);
  });

  it("refuses one that does not name the receipt it answers", () => {
    const against = receipt();
    expect(refundProblem(refund(against, { againstNumber: "" }), against))
      .toMatch(/has to name the receipt voucher/);
  });

  it("refuses a serial the rules would not allow", () => {
    const against = receipt();
    expect(refundProblem(refund(against, { number: "TZ/REFUND/2026-27/0001" }), against))
      .toMatch(/at most 16/);
  });

  it("refuses one that does not describe the supply", () => {
    const against = receipt();
    expect(refundProblem(refund(against, { description: "" }), against))
      .toMatch(/describe the supply/);
  });
});

describe("what the receipt becomes afterwards", () => {
  it("is refunded once the whole of it has gone back", () => {
    expect(stateAfterRefund(receipt(), 118000)).toBe("refunded");
  });

  it("stays live after a part refund: the rest is still ours to set off", () => {
    expect(stateAfterRefund(receipt(), 59000)).toBe("issued");
  });

  it("is refunded when a part refund clears what was left of it", () => {
    expect(stateAfterRefund(receipt({ adjusted: 18000 }), 100000)).toBe("refunded");
  });
});

describe("setting an advance against an invoice", () => {
  it("records it as a payment, not a discount", () => {
    /* The invoice keeps its full taxable value and full tax; what the
       advance reduces is the amount payable. */
    const a = applyAdvance({ against: receipt(), owed: 236000, on: "2027-01-05" })!;
    expect(a.payment.amount).toBe(118000);
    expect(a.payment.method).toBe("Advance adjusted");
  });

  it("carries the receipt voucher's number as the reference", () => {
    /* So anybody reading either document can tie them together. */
    expect(applyAdvance({ against: receipt(), owed: 236000, on: "2027-01-05" })!.payment.reference)
      .toBe("RV/26-27/0001");
  });

  it("uses only what the invoice actually owes", () => {
    /* An advance bigger than the bill leaves the rest on the account for
       the next one rather than overpaying this one. */
    const a = applyAdvance({ against: receipt(), owed: 50000, on: "2027-01-05" })!;
    expect(a.payment.amount).toBe(50000);
    expect(a.adjusted).toBe(50000);
    expect(a.state).toBe("issued");
  });

  it("marks the voucher adjusted once all of it has been used", () => {
    const a = applyAdvance({ against: receipt(), owed: 118000, on: "2027-01-05" })!;
    expect(a.adjusted).toBe(118000);
    expect(a.state).toBe("adjusted");
  });

  it("adds to what was already used rather than replacing it", () => {
    const a = applyAdvance({ against: receipt({ adjusted: 18000 }), owed: 1000000, on: "2027-01-05" })!;
    expect(a.payment.amount).toBe(100000);
    expect(a.adjusted).toBe(118000);
    expect(a.state).toBe("adjusted");
  });

  it("leaves a part-refunded advance's remainder usable", () => {
    const a = applyAdvance({ against: receipt({ refunded: 18000 }), owed: 1000000, on: "2027-01-05" })!;
    expect(a.payment.amount).toBe(100000);
    expect(a.state).toBe("adjusted");
  });

  it("offers nothing when there is nothing left on the advance", () => {
    expect(applyAdvance({ against: receipt({ state: "refunded" }), owed: 50000, on: "2027-01-05" }))
      .toBeNull();
    expect(applyAdvance({ against: receipt({ adjusted: 118000 }), owed: 50000, on: "2027-01-05" }))
      .toBeNull();
  });

  it("offers nothing against an invoice that owes nothing", () => {
    expect(applyAdvance({ against: receipt(), owed: 0, on: "2027-01-05" })).toBeNull();
  });
});
