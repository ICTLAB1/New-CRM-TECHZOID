import { describe, expect, it } from "vitest";

import { lineMatch } from "./lineMatch";
import type { BillLine, PurchaseBill } from "./purchaseBill";

/**
 * The match, line by line.
 *
 * THE INVOICE THIS EXISTS FOR passes a value match: the right total,
 * made of the wrong lines. Twelve laptops where ten were ordered and
 * three docks that were never ordered at all, adding up to roughly what
 * the order was for. Totals cannot see it; lines can.
 *
 * It must also be honest about what it did not look at. A bill filed
 * without lines is not a pass, and a clean result that quietly covered
 * an unchecked invoice would be worse than no check.
 *
 * Every supplier, part and figure below is invented.
 */

const money = (n: number, c: string): string => `${c} ${n.toFixed(2)}`;

const order = (over: Record<string, unknown> = {}) => ({
  id: "po1",
  currency: "INR",
  taxType: "igst",
  items: [
    { id: "a", desc: "Laptop", qty: 10, rate: 50000, disc: 0, gst: 18 },
    { id: "b", desc: "Dock", qty: 10, rate: 5000, disc: 0, gst: 18 },
  ],
  receipts: [{ id: "r1", lines: [{ itemId: "a", qty: 10 }, { itemId: "b", qty: 10 }] }],
  ...over,
} as never);

const line = (over: Partial<BillLine> = {}): BillLine => ({
  id: "l1", itemId: "a", desc: "Laptop", qty: 10, rate: 50000, gst: 18, ...over,
});

const bill = (lines: BillLine[] | undefined, over: Partial<PurchaseBill> = {}): PurchaseBill => ({
  id: "b1", ownerId: "u1", companyId: "co1",
  poId: "po1", poNumber: "TZ/PO/26-27/0007",
  vendorId: null, vendorName: "TEST Alpha - ignore", vendorGstin: "",
  invoiceNo: "TS/26-27/5512", invoiceDate: "2026-12-15", dueDate: "",
  taxableValue: 500000, cgst: 0, sgst: 0, igst: 90000, total: 590000,
  currency: "INR", amountPaid: 0, status: "open", payments: [],
  lines, notes: "", createdAt: "", updatedAt: "",
  ...over,
} as PurchaseBill);

const run = (o: unknown, bills: PurchaseBill[]) => lineMatch(o as never, bills, money, "Delhi");

describe("what lines catch that totals cannot", () => {
  it("THE RIGHT TOTAL MADE OF THE WRONG LINES", () => {
    /* Twelve laptops where ten were ordered, and a part nobody asked
       for. The money comes to about the order's value, so a value match
       waves it through. */
    const r = run(order(), [bill([
      line({ qty: 12 }),
      line({ id: "l2", itemId: "", desc: "Carry case", qty: 3, rate: 2000 }),
    ])]);
    expect(r.findings.map((f) => f.kind).sort()).toEqual(["ahead-of-delivery", "not-ordered", "over-ordered"]);
    expect(r.findings.find((f) => f.kind === "over-ordered")!.what).toContain("billed for 12, ordered 10");
  });

  it("names a part that is not on the order at all", () => {
    const r = run(order(), [bill([line({ itemId: "", desc: "Carry case", qty: 3, rate: 2000 })])]);
    expect(r.findings[0]!.what).toContain('"Carry case", which is not on this order');
  });

  it("catches a line billed at a different rate from the one ordered", () => {
    const r = run(order(), [bill([line({ rate: 56000 })])]);
    const f = r.findings.find((x) => x.kind === "rate-differs")!;
    expect(f.what).toContain("billed at INR 56000.00, ordered at INR 50000.00");
  });

  it("COMPARES THE NET RATE, NOT THE LIST RATE", () => {
    /* Every negotiated line carries a discount. Comparing the printed
       rate would report all of them as differences, and a check that
       fires on everything catches nothing. */
    const discounted = order({
      items: [{ id: "a", desc: "Laptop", qty: 10, rate: 50000, disc: 10, gst: 18 }],
      receipts: [{ id: "r1", lines: [{ itemId: "a", qty: 10 }] }],
    });
    expect(run(discounted, [bill([line({ rate: 45000 })])]).findings).toEqual([]);
  });

  it("ADDS QUANTITIES UP ACROSS BILLS", () => {
    /* Two part-bills, each for less than was ordered, together for
       more. One at a time, both look fine. */
    const r = run(order(), [
      bill([line({ qty: 6 })]),
      bill([line({ qty: 6 })], { id: "b2", invoiceNo: "TS/26-27/5513" }),
    ]);
    expect(r.findings.find((f) => f.kind === "over-ordered")!.what).toContain("billed for 12, ordered 10");
  });

  it("says when a line is billed ahead of what was booked in", () => {
    const partIn = order({ receipts: [{ id: "r1", lines: [{ itemId: "a", qty: 4 }] }] });
    const r = run(partIn, [bill([line({ qty: 10 })])]);
    expect(r.findings.find((f) => f.kind === "ahead-of-delivery")!.what)
      .toContain("billed for 10, only 4 booked in");
  });

  it("says so differently when nothing has arrived at all", () => {
    const r = run(order({ receipts: [] }), [bill([line({ qty: 10 })])]);
    expect(r.findings.find((f) => f.kind === "ahead-of-delivery")!.what).toContain("none booked in yet");
  });
});

describe("what it stays quiet about", () => {
  it("says nothing when the lines agree with the order and the goods", () => {
    const r = run(order(), [bill([line(), line({ id: "l2", itemId: "b", desc: "Dock", qty: 10, rate: 5000 })])]);
    expect(r.findings).toEqual([]);
    expect(r.checked).toBe(true);
  });

  it("does not complain about a part shipment billed for its own part", () => {
    const partIn = order({ receipts: [{ id: "r1", lines: [{ itemId: "a", qty: 4 }] }] });
    expect(run(partIn, [bill([line({ qty: 4 })])]).findings).toEqual([]);
  });

  it("ignores a cancelled bill's lines", () => {
    const r = run(order(), [bill([line({ qty: 99 })], { status: "cancelled" })]);
    expect(r.findings).toEqual([]);
    expect(r.checked).toBe(false);
  });

  it("ignores a rate adrift by rounding", () => {
    expect(run(order(), [bill([line({ rate: 50000.004 })])]).findings).toEqual([]);
  });
});

describe("what it admits it did not check", () => {
  it("NAMES THE BILLS THAT CARRY NO LINES", () => {
    /* Every bill filed before lines were captured is in this case. A
       clean result that silently covered them would be worse than no
       check at all. */
    const r = run(order(), [
      bill([line()]),
      bill(undefined, { id: "b2", invoiceNo: "TS/26-27/5513" }),
    ]);
    expect(r.findings).toEqual([]);
    expect(r.unchecked).toEqual(["TS/26-27/5513"]);
    expect(r.checked).toBe(true);
  });

  it("reports nothing checked when no bill has lines", () => {
    const r = run(order(), [bill(undefined)]);
    expect(r.checked).toBe(false);
    expect(r.unchecked).toEqual(["TS/26-27/5512"]);
  });

  it("still names a bill with no number of its own", () => {
    const r = run(order(), [bill(undefined, { invoiceNo: "" })]);
    expect(r.unchecked).toEqual(["(no number)"]);
  });
});
