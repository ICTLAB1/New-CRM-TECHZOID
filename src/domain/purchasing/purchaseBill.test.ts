import { describe, expect, it } from "vitest";

import {
  billProblem, billWarning, billedOnOrder, computedTotal, outstandingOf,
  overBilledWarning, paidOf, payablesByVendor, statusAfterPayments, taxOf, taxShape,
  type PurchaseBill,
} from "./purchaseBill";

/**
 * ASKED FOR: nothing is bought without a purchase order, and the vendor's
 * invoice against it is uploaded with the figures the accountant will key
 * into Tally.
 */

const bill = (o: Partial<PurchaseBill> = {}): PurchaseBill => ({
  id: "pb1",
  ownerId: "u1",
  companyId: "co1",
  poId: "po1",
  poNumber: "TZ/PO/2026-27/0083",
  vendorId: null,
  vendorName: "Redington (India) Limited",
  vendorGstin: "33AAACR5074P1ZK",
  invoiceNo: "RED/26-27/5512",
  invoiceDate: "2026-12-18",
  dueDate: "",
  taxableValue: 100000,
  cgst: 0,
  sgst: 0,
  igst: 18000,
  total: 118000,
  currency: "INR",
  amountPaid: 0,
  status: "open",
  payments: [],
  notes: "",
  createdAt: "",
  updatedAt: "",
  ...o,
});

const money = (n: number, c: string) => `${c} ${n.toFixed(2)}`;

describe("the figures the accountant keys in", () => {
  it("adds the tax heads and foots the invoice", () => {
    expect(taxOf(bill())).toBe(18000);
    expect(computedTotal(bill())).toBe(118000);
    expect(taxOf(bill({ igst: 0, cgst: 9000, sgst: 9000 }))).toBe(18000);
  });

  it("says when it does not foot, and still lets it be filed", () => {
    /* Vendors do print invoices that do not add up, and an accountant
       with a bill they cannot record anywhere is worse off. */
    const wrong = bill({ total: 118500 });
    expect(billProblem(wrong)).toBeNull();
    expect(billWarning(wrong)).toMatch(/comes to 118000\.00, and the invoice says 118500\.00/);
  });

  it("says when CGST and SGST differ, which is a transposed digit nearly every time", () => {
    expect(billWarning(bill({ igst: 0, cgst: 9000, sgst: 900, total: 109900 })))
      .toMatch(/two halves of one rate/);
  });

  it("notices an invoice with no tax at all", () => {
    expect(billWarning(bill({ igst: 0, total: 100000 })))
      .toMatch(/exempt or nil-rated/);
  });

  it("is quiet about an invoice that is simply correct", () => {
    expect(billWarning(bill())).toBeNull();
    expect(billWarning(bill({ igst: 0, cgst: 9000, sgst: 9000 }))).toBeNull();
  });

  it("names the shape of the supply", () => {
    expect(taxShape(bill())).toBe("IGST");
    expect(taxShape(bill({ igst: 0, cgst: 9000, sgst: 9000 }))).toBe("CGST + SGST");
    expect(taxShape(bill({ igst: 0 }))).toBe("no tax");
  });
});

describe("what stops a bill being filed", () => {
  it("refuses one that answers no purchase order", () => {
    /* The rule the business asked for: nothing is bought without one. */
    expect(billProblem(bill({ poId: "" }))).toMatch(/Nothing is bought without one/);
  });

  it("refuses one with nothing to identify it", () => {
    expect(billProblem(bill({ vendorName: " " }))).toMatch(/vendor's name/);
    expect(billProblem(bill({ invoiceNo: "" }))).toMatch(/invoice number/);
    expect(billProblem(bill({ invoiceDate: "18/12/2026" }))).toMatch(/invoice date/);
    expect(billProblem(bill({ total: 0 }))).toMatch(/invoice total/);
  });

  it("refuses CGST and IGST on one invoice", () => {
    /* Always a typo, and the one that makes a GSTR-2B reconciliation
       fail months later. */
    expect(billProblem(bill({ cgst: 9000, igst: 9000 })))
      .toMatch(/CGST and SGST, or IGST — not both/);
  });

  it("refuses a taxable value larger than the total", () => {
    expect(billProblem(bill({ taxableValue: 200000 }))).toMatch(/more than the invoice total/);
  });

  it("passes an ordinary invoice", () => {
    expect(billProblem(bill())).toBeNull();
  });
});

describe("what is still owed on one", () => {
  const part = bill({ payments: [{ id: "p1", date: "2026-12-20", amount: 50000, method: "NEFT", reference: "N1" }] });

  it("is the total less what has gone out", () => {
    expect(paidOf(part.payments)).toBe(50000);
    expect(outstandingOf(part)).toBe(68000);
  });

  it("never goes below nil, however much was paid", () => {
    expect(outstandingOf(bill({ payments: [{ id: "p1", date: "", amount: 200000, method: "", reference: "" }] })))
      .toBe(0);
  });

  it("marks a bill paid when the payments cover it", () => {
    expect(statusAfterPayments("open", 118000, 118000)).toBe("paid");
    expect(statusAfterPayments("open", 118000, 117999.999)).toBe("paid");
    expect(statusAfterPayments("paid", 118000, 50000)).toBe("open");
  });

  it("leaves a disputed or cancelled bill where somebody put it", () => {
    /* Those are decisions, not arithmetic. */
    expect(statusAfterPayments("disputed", 118000, 118000)).toBe("disputed");
    expect(statusAfterPayments("cancelled", 118000, 0)).toBe("cancelled");
  });
});

describe("what an order has been billed", () => {
  const first = bill();
  const second = bill({ id: "pb2", invoiceNo: "RED/26-27/5513", total: 20000, taxableValue: 16949, igst: 3051 });

  it("adds up the bills against it", () => {
    const summary = billedOnOrder("po1", [first, second, bill({ id: "pb3", poId: "other" })]);
    expect(summary.bills).toHaveLength(2);
    expect(summary.billed).toBe(138000);
    expect(summary.outstanding).toBe(138000);
  });

  it("leaves a cancelled bill out of the money but keeps it on the list", () => {
    /* Kept so its number stays accounted for; counted would overstate
       what the order cost. */
    const summary = billedOnOrder("po1", [first, bill({ id: "pb4", status: "cancelled", total: 99999 })]);
    expect(summary.bills).toHaveLength(2);
    expect(summary.billed).toBe(118000);
  });

  it("says when an order has been billed for far more than it was for", () => {
    const summary = billedOnOrder("po1", [bill({ total: 1200000 })]);
    expect(overBilledWarning(118000, summary, money)).toMatch(/Billed INR 1200000\.00 against an order for INR 118000\.00/);
  });

  it("is quiet about a little over — freight, a rate that moved", () => {
    const summary = billedOnOrder("po1", [bill({ total: 120000 })]);
    expect(overBilledWarning(118000, summary, money)).toBeNull();
  });

  it("says nothing when the order has no value to compare against", () => {
    expect(overBilledWarning(0, billedOnOrder("po1", [first]), money)).toBeNull();
  });
});

describe("what is owed to each vendor", () => {
  it("adds up the unpaid bills, worst first", () => {
    const rows = payablesByVendor([
      bill({ id: "a", vendorName: "Redington (India) Limited", total: 118000 }),
      bill({ id: "b", vendorName: "Ingram Micro India", total: 50000 }),
      bill({ id: "c", vendorName: "REDINGTON (INDIA) LIMITED", total: 30000, invoiceDate: "2026-11-01" }),
    ]);
    expect(rows[0]?.vendorName).toBe("Redington (India) Limited");
    expect(rows[0]?.bills).toBe(2);
    expect(rows[0]?.outstanding).toBe(148000);
    /* The oldest unpaid one, so the worst is findable. */
    expect(rows[0]?.oldest).toBe("2026-11-01");
    expect(rows[1]?.outstanding).toBe(50000);
  });

  it("leaves out what is settled or cancelled", () => {
    expect(payablesByVendor([
      bill({ payments: [{ id: "p", date: "", amount: 118000, method: "", reference: "" }] }),
      bill({ id: "x", status: "cancelled" }),
    ])).toHaveLength(0);
  });

  it("never adds two currencies together", () => {
    /* A total across currencies is a wrong number, and a wrong number in
       a payables list is one somebody pays from. */
    const rows = payablesByVendor([
      bill({ id: "a", total: 118000, currency: "INR" }),
      bill({ id: "b", invoiceNo: "RED/2", total: 1000, currency: "USD" }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.currency).sort()).toEqual(["INR", "USD"]);
  });
});
