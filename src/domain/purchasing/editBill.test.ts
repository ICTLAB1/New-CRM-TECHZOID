import { describe, expect, it } from "vitest";
import { editProblem, editWarnings, mayEditBill } from "./editBill";
import type { PurchaseBill } from "./purchaseBill";

/**
 * ASKED FOR: "not able to open invoice as there is no clicking option
 * to open or edit it", and then "now do the edit option for filed
 * vendor bills".
 *
 * A filed bill is not a draft — money may have gone out against it and
 * the accountant has a copy. These rules are where correction is
 * allowed and rewriting history is not.
 */

const bill = (over: Partial<PurchaseBill> = {}): PurchaseBill => ({
  id: "pb1", ownerId: "u1", companyId: "c1",
  poId: "po1", poNumber: "TZ/PO/2026-27/0002",
  vendorId: null,
  vendorName: "Microgenesis Cadsoft Limited",
  vendorGstin: "33AAACR5074P1ZK",
  invoiceNo: "Sales_DL_1368_26-27",
  invoiceDate: "2026-12-20", dueDate: "2027-01-19",
  taxableValue: 300200, cgst: 27018, sgst: 27018, igst: 0,
  total: 354236, currency: "INR",
  amountPaid: 0, status: "open", payments: [],
  ...over,
} as PurchaseBill);

describe("which bills may be edited", () => {
  it("an open one", () => {
    expect(mayEditBill(bill()).ok).toBe(true);
  });

  it("a paid one — correcting a figure is ordinary", () => {
    expect(mayEditBill(bill({ status: "paid", amountPaid: 354236 })).ok).toBe(true);
  });

  it("a disputed one", () => {
    expect(mayEditBill(bill({ status: "disputed" })).ok).toBe(true);
  });

  /* Editing a cancelled bill would resurrect a record the books have
     already accounted for. */
  it("not a cancelled one", () => {
    const v = mayEditBill(bill({ status: "cancelled" }));
    expect(v.ok).toBe(false);
    expect(v.why).toMatch(/cancelled/i);
  });

  it("says what to do instead of just refusing", () => {
    expect(mayEditBill(bill({ status: "cancelled" })).why).toMatch(/new invoice/i);
  });

  it("not a bill that is not there", () => {
    expect(mayEditBill(null).ok).toBe(false);
    expect(mayEditBill(undefined).ok).toBe(false);
  });
});

describe("what an edit may not do", () => {
  it("allows an ordinary correction", () => {
    const before = bill();
    expect(editProblem(before, { ...before, taxableValue: 300000 })).toBe("");
  });

  /* Either the payment was wrong or the new figure is. Refusing says
     which question to ask. */
  it("refuses a total below what has already been paid", () => {
    const before = bill({ amountPaid: 354236, status: "paid" });
    const why = editProblem(before, { ...before, total: 100000 });
    expect(why).toMatch(/already been paid/i);
  });

  it("allows a total above what has been paid", () => {
    const before = bill({ amountPaid: 100000 });
    expect(editProblem(before, { ...before, total: 354236 })).toBe("");
  });

  it("allows any total when nothing has been paid", () => {
    const before = bill({ amountPaid: 0 });
    expect(editProblem(before, { ...before, total: 1 })).toBe("");
  });

  /* A rounding difference is not somebody under-stating a bill. */
  it("tolerates a rounding difference against the paid amount", () => {
    const before = bill({ amountPaid: 354236 });
    expect(editProblem(before, { ...before, total: 354235.8 })).toBe("");
  });

  /* The settled-order list and the three-way match both key off it. */
  it("refuses moving the bill to a different purchase order", () => {
    const before = bill();
    const why = editProblem(before, { ...before, poId: "po2" });
    expect(why).toMatch(/different purchase order/i);
  });

  it("refuses swapping the supplier for another company", () => {
    const before = bill();
    const why = editProblem(before, { ...before, vendorName: "Redington (India) Limited" });
    expect(why).toMatch(/Microgenesis/);
  });

  /* Correcting a spelling is the common case and must not be refused. */
  it("allows tidying the supplier's name", () => {
    const before = bill();
    expect(editProblem(before, { ...before, vendorName: "Microgenesis Cadsoft Ltd." })).toBe("");
    expect(editProblem(before, { ...before, vendorName: "MICROGENESIS  CADSOFT  PVT LTD" })).toBe("");
  });

  it("allows filling in a vendor name that was blank", () => {
    const before = bill({ vendorName: "" });
    expect(editProblem(before, { ...before, vendorName: "Microgenesis Cadsoft Limited" })).toBe("");
  });
});

describe("what an edit warns about without refusing", () => {
  it("changing the total on a bill that has been paid against", () => {
    const before = bill({ amountPaid: 100000 });
    const out = editWarnings(before, { ...before, total: 400000 });
    expect(out.join(" ")).toMatch(/already been paid/i);
  });

  it("nothing about the total when it has not changed", () => {
    const before = bill({ amountPaid: 100000 });
    const out = editWarnings(before, { ...before, vendorGstin: "29AAFCD5862R1ZM" });
    expect(out.join(" ")).not.toMatch(/Changing the total/i);
  });

  /* The accountant already filed a copy under the old number. */
  it("changing the invoice number", () => {
    const before = bill();
    const out = editWarnings(before, { ...before, invoiceNo: "Sales_DL_1369_26-27" });
    expect(out.join(" ")).toMatch(/accountant/i);
    expect(out.join(" ")).toMatch(/Sales_DL_1368_26-27/);
  });

  it("says the recorded payments are left alone", () => {
    const before = bill({
      amountPaid: 50000,
      payments: [{ id: "p1", amount: 50000 }] as PurchaseBill["payments"],
    });
    expect(editWarnings(before, before).join(" ")).toMatch(/payment\(s\) are recorded/i);
  });

  it("says nothing at all about an untouched, unpaid bill", () => {
    const before = bill();
    expect(editWarnings(before, before)).toEqual([]);
  });
});
