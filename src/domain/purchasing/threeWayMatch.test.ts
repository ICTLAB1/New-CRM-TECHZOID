import { describe, expect, it } from "vitest";

import { threeWayMatch } from "./threeWayMatch";
import type { PurchaseBill } from "./purchaseBill";

/**
 * Ordered, received, billed — compared against each other.
 *
 * The failures this is for all cost real money and all look ordinary on
 * the day: a supplier billing before anything shipped, billing for more
 * than turned up, or a bill filed against the wrong order so one
 * supplier's invoice sits on another's account.
 *
 * What it must NOT do is cry wolf. Freight is added at dispatch, part
 * shipments are billed in full, prices move. A match that flags every
 * invoice teaches the accountant to click past it, and then it catches
 * nothing at all.
 *
 * Every supplier, number and figure below is invented.
 */

const money = (n: number, c: string): string => `${c} ${n.toFixed(2)}`;

const order = (over: Record<string, unknown> = {}) => ({
  id: "po1",
  currency: "INR",
  taxType: "igst",
  vendorName: "TEST Alpha Distribution - ignore",
  vendorGstin: "07AAACT0000A1Z5",
  items: [
    { id: "a", desc: "Laptop", qty: 10, rate: 50000, disc: 0, gst: 18 },
    { id: "b", desc: "Dock", qty: 10, rate: 5000, disc: 0, gst: 18 },
  ],
  receipts: [],
  ...over,
} as never);

const bill = (over: Partial<PurchaseBill> = {}): PurchaseBill => ({
  id: "b1",
  ownerId: "u1",
  companyId: "co1",
  poId: "po1",
  poNumber: "TZ/PO/26-27/0007",
  vendorId: null,
  vendorName: "TEST Alpha Distribution - ignore",
  vendorGstin: "07AAACT0000A1Z5",
  invoiceNo: "TS/26-27/5512",
  invoiceDate: "2026-12-15",
  dueDate: "",
  taxableValue: 550000,
  cgst: 0,
  sgst: 0,
  igst: 99000,
  total: 649000,
  currency: "INR",
  amountPaid: 0,
  status: "open",
  payments: [],
  notes: "",
  createdAt: "",
  updatedAt: "",
  ...over,
} as PurchaseBill);

/** Everything delivered. */
const allIn = [{ id: "r1", lines: [{ itemId: "a", qty: 10 }, { itemId: "b", qty: 10 }] }];
/** Only the laptops. */
const halfIn = [{ id: "r1", lines: [{ itemId: "a", qty: 10 }] }];

const match = (o: unknown, bills: PurchaseBill[]) =>
  threeWayMatch(o as never, bills, money, "Delhi");

describe("the three figures", () => {
  it("values the order on what it was for, tax excluded", () => {
    expect(match(order(), []).ordered).toBe(550000);
  });

  it("values what arrived pro rata, line by line", () => {
    /* The laptops are in, the docks are not: 500,000 of 550,000. */
    expect(match(order({ receipts: halfIn }), []).received).toBe(500000);
  });

  it("COMPARES TAXABLE VALUE AGAINST TAXABLE VALUE", () => {
    /* The bill's total carries GST and the order's taxable value does
       not. Comparing those two would report every invoice ever filed as
       18% over, which is the fastest way to make a warning worthless. */
    const r = match(order({ receipts: allIn }), [bill()]);
    expect(r.billed).toBe(550000);
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe("matched");
  });

  it("leaves a cancelled bill out of what was billed", () => {
    const r = match(order({ receipts: allIn }), [bill(), bill({ id: "b2", status: "cancelled" })]);
    expect(r.billed).toBe(550000);
  });
});

describe("what it stops somebody paying", () => {
  it("SAYS SO WHEN A BILL ARRIVES BEFORE THE GOODS", () => {
    /* The one that matters most. Paying for goods nobody has seen is
       how a supplier gets paid for a shipment that never left. */
    const r = match(order(), [bill()]);
    expect(r.findings.map((f) => f.kind)).toContain("billed-ahead");
    expect(r.findings[0]!.what).toContain("nothing has been booked in");
  });

  it("says so when more is billed than has turned up", () => {
    const r = match(order({ receipts: halfIn }), [bill()]);
    /* 550,000 billed against 500,000 received — 10% over, past the
       freight allowance. */
    expect(r.findings.map((f) => f.kind)).toContain("billed-ahead");
    expect(r.findings[0]!.what).toContain("Freight would explain a little of it");
  });

  it("says so when more is billed than was ordered", () => {
    const r = match(order({ receipts: allIn }), [bill({ taxableValue: 700000 })]);
    expect(r.findings.map((f) => f.kind)).toContain("over-billed");
  });

  it("CATCHES A BILL FILED AGAINST THE WRONG SUPPLIER'S ORDER", () => {
    /* It puts one supplier's money on another's account, and the
       mistake is ordinary: the picker lists orders, and two of them
       look alike. Compared on GSTIN, because names are typed
       differently every time. */
    const r = match(order({ receipts: allIn }), [bill({ vendorGstin: "29AAACT1111A1Z9" })]);
    expect(r.findings.map((f) => f.kind)).toContain("wrong-supplier");
    expect(r.findings.find((f) => f.kind === "wrong-supplier")!.what).toContain("TS/26-27/5512");
  });

  it("says so when the supplier delivered more than was ordered", () => {
    const over = [{ id: "r1", lines: [{ itemId: "a", qty: 14 }, { itemId: "b", qty: 10 }] }];
    expect(match(order({ receipts: over }), []).findings.map((f) => f.kind)).toContain("over-delivered");
  });

  it("DOES NOT LET AN OVER-DELIVERY LICENCE AN OVER-BILLING", () => {
    /* If the extra four laptops counted towards what was received, a
       bill for them would match and go through — paying for goods this
       company never ordered. */
    const over = [{ id: "r1", lines: [{ itemId: "a", qty: 14 }, { itemId: "b", qty: 10 }] }];
    const r = match(order({ receipts: over }), [bill({ taxableValue: 750000 })]);
    expect(r.received).toBe(550000);
    expect(r.findings.map((f) => f.kind)).toContain("billed-ahead");
  });
});

describe("what it stays quiet about", () => {
  it("ALLOWS FREIGHT, WHICH IS NEVER ON THE ORDER", () => {
    /* A match that flags every invoice teaches people to click past it,
       and then it catches nothing. */
    const r = match(order({ receipts: allIn }), [bill({ taxableValue: 562000 })]);
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe("matched");
  });

  it("says nothing at all before anything has been billed", () => {
    const r = match(order({ receipts: allIn }), []);
    expect(r.findings).toEqual([]);
    expect(r.verdict).toBe("nothing-yet");
  });

  it("does not complain about a part shipment billed for its own part", () => {
    const r = match(order({ receipts: halfIn }), [bill({ taxableValue: 500000 })]);
    expect(r.findings).toEqual([]);
  });

  it("does not read a missing GSTIN as a different supplier", () => {
    /* Plenty of real bills are filed before somebody has the GSTIN.
       Absent is not a mismatch. */
    const r = match(order({ receipts: allIn }), [bill({ vendorGstin: "" })]);
    expect(r.findings.map((f) => f.kind)).not.toContain("wrong-supplier");
  });

  it("ignores a difference of paise", () => {
    const r = match(order({ receipts: allIn }), [bill({ taxableValue: 550000.004 })]);
    expect(r.findings).toEqual([]);
  });
});
