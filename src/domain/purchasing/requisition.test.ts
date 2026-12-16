import { describe, expect, it } from "vitest";
import {
  compareQuotes, hasClosed, isAComparison, landedUnitCost, mayStillAnswer,
  requisitionForVendor, sharesOfQuote, type Requisition, type VendorQuote,
} from "./requisition";

/**
 * The comparison is the whole point of the system: two quotes for the
 * same line are almost never comparable as typed, and picking the
 * smallest number in that mess is how a buyer talks themselves into the
 * dearer quote.
 */

const REQ: Requisition = {
  id: "req-1", ownerId: "u1", number: "TZ/REQ/2627/0001", state: "sent",
  currency: "INR", closesAt: "2026-12-20",
  customerId: "c-99", customerName: "Acme Manufacturing India Pvt Ltd",
  privateNotes: "Acme will pay 30 days; do not tell the vendor that",
  lines: [
    { id: "l1", desc: "HP EliteBook 840 G11", qty: 10, unit: "Nos." },
    { id: "l2", desc: "Microsoft 365 Business Standard", qty: 25, unit: "User" },
  ],
};

const quote = (p: Partial<VendorQuote>): VendorQuote => ({
  vendorId: "v1", vendorName: "Ingram", currency: "INR", lines: [], ...p,
});

describe("what the vendor is allowed to see", () => {
  it("TAKES THE CUSTOMER OFF THE REQUEST BEFORE IT GOES OUT", () => {
    /* A distributor who can see whose order this is has been handed the
       one thing a reseller sells. Some of them sell direct. */
    const out = requisitionForVendor(REQ) as Record<string, unknown>;
    expect(out.customerName).toBeUndefined();
    expect(out.customerId).toBeUndefined();
    expect(out.privateNotes).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain("Acme");
  });

  it("keeps everything a vendor needs to quote", () => {
    const out = requisitionForVendor(REQ);
    expect(out.number).toBe("TZ/REQ/2627/0001");
    expect(out.closesAt).toBe("2026-12-20");
    expect(out.lines).toHaveLength(2);
  });
});

describe("the landed cost of one unit", () => {
  it("is the price itself when there is nothing else to carry", () => {
    expect(landedUnitCost({
      line: { lineId: "l1", price: 104000 }, qty: 10,
      quote: quote({}), shareOfQuote: 1, fx: 1,
    })).toBe(104000);
  });

  it("CARRIES THE FREIGHT, which is what makes two quotes comparable", () => {
    /* 10 units at 104000, plus 20000 of freight across them. */
    expect(landedUnitCost({
      line: { lineId: "l1", price: 104000 }, qty: 10,
      quote: quote({ freight: 20000 }), shareOfQuote: 1, fx: 1,
    })).toBe(106000);
  });

  it("carries the duty the same way", () => {
    expect(landedUnitCost({
      line: { lineId: "l1", price: 100 }, qty: 10,
      quote: quote({ duty: 500 }), shareOfQuote: 1, fx: 1,
    })).toBe(150);
  });

  it("CONVERTS A FOREIGN QUOTE, rather than comparing dollars with rupees", () => {
    expect(landedUnitCost({
      line: { lineId: "l1", price: 1200 }, qty: 2,
      quote: quote({ currency: "USD" }), shareOfQuote: 1, fx: 84,
    })).toBe(100800);
  });

  it("LEAVES TAX OUT, because this company gets the GST back", () => {
    /* A vendor who charges GST must not look dearer than one who does
       not, when the difference costs nothing. */
    const withTax = landedUnitCost({
      line: { lineId: "l1", price: 1000, gst: 18 }, qty: 1,
      quote: quote({}), shareOfQuote: 1, fx: 1,
    });
    const without = landedUnitCost({
      line: { lineId: "l1", price: 1000, gst: 0 }, qty: 1,
      quote: quote({}), shareOfQuote: 1, fx: 1,
    });
    expect(withTax).toBe(without);
  });

  it("IGNORES A PRICE ON A LINE THE VENDOR SAID IT CANNOT SUPPLY", () => {
    /* Vendors do this: they leave last month's figure in the box and
       tick "cannot supply". Taking the number would rank them cheapest
       on something they have told you they do not have. */
    expect(landedUnitCost({
      line: { lineId: "l1", price: 95000, unable: true }, qty: 1,
      quote: quote({}), shareOfQuote: 1, fx: 1,
    })).toBeNull();
  });

  it("says nothing rather than zero when a vendor could not supply it", () => {
    expect(landedUnitCost({
      line: { lineId: "l1", price: 0, unable: true }, qty: 1,
      quote: quote({}), shareOfQuote: 1, fx: 1,
    })).toBeNull();
    expect(landedUnitCost({
      line: { lineId: "l1" }, qty: 1, quote: quote({}), shareOfQuote: 1, fx: 1,
    })).toBeNull();
  });
});

describe("splitting the freight", () => {
  it("SPLITS IT BY VALUE, not equally", () => {
    /* The laptop carries more of the freight than the licence that ships
       by email. Equal shares would make the licence look dear. */
    const q = quote({ lines: [
      { lineId: "l1", price: 100000 },
      { lineId: "l2", price: 1000 },
    ] });
    const shares = sharesOfQuote(q, (id) => (id === "l1" ? 1 : 1));
    expect(shares.get("l1")).toBeCloseTo(100000 / 101000, 6);
    expect(shares.get("l2")).toBeCloseTo(1000 / 101000, 6);
  });

  it("gives nothing to a line the vendor could not supply", () => {
    const q = quote({ lines: [
      { lineId: "l1", price: 1000 },
      { lineId: "l2", price: 0, unable: true },
    ] });
    const shares = sharesOfQuote(q, () => 1);
    expect(shares.get("l1")).toBe(1);
    expect(shares.get("l2")).toBeUndefined();
  });
});

describe("the comparison", () => {
  const ingram = quote({
    vendorId: "v1", vendorName: "Ingram", freight: 0,
    lines: [
      { lineId: "l1", price: 104000, leadDays: 14, warranty: "1 year" },
      { lineId: "l2", price: 9800, leadDays: 1 },
    ],
  });
  const redington = quote({
    vendorId: "v2", vendorName: "Redington", freight: 40000,
    lines: [
      { lineId: "l1", price: 102000, leadDays: 21, warranty: "3 years" },
      { lineId: "l2", price: 10100, leadDays: 1 },
    ],
  });

  it("CHOOSES ON LANDED COST, not on the number the vendor typed", () => {
    const rows = compareQuotes(REQ, [ingram, redington]);
    const laptops = rows.find((r) => r.lineId === "l1")!;
    /* Redington is cheaper on paper — 102,000 against 104,000 — and
       dearer once its 40,000 of freight is carried: its share of that
       across ten laptops is about 3,206 each, which puts it at 105,206.
       This is the case the whole comparison exists for. */
    expect(laptops.candidates.find((c) => c.vendorId === "v2")!.price).toBe(102000);
    expect(laptops.best!.vendorId).toBe("v1");
  });

  it("reports what the second best costs over the best", () => {
    const laptops = compareQuotes(REQ, [ingram, redington]).find((r) => r.lineId === "l1")!;
    expect(laptops.nextBestGap).toBeGreaterThan(0);
  });

  it("SHOWS A VENDOR WHO DID NOT ANSWER AS ABSENT, never as zero", () => {
    const rows = compareQuotes(REQ, [quote({ vendorId: "v3", lines: [{ lineId: "l1", price: 99000 }] })]);
    expect(rows.find((r) => r.lineId === "l2")!.candidates).toEqual([]);
    expect(rows.find((r) => r.lineId === "l2")!.best).toBeNull();
  });

  it("says a vendor could not supply a line rather than ranking it dearest", () => {
    const cannot = quote({ vendorId: "v4", vendorName: "Also", lines: [{ lineId: "l1", unable: true }] });
    const laptops = compareQuotes(REQ, [ingram, cannot]).find((r) => r.lineId === "l1")!;
    expect(laptops.candidates.find((c) => c.vendorId === "v4")!.unable).toBe(true);
    expect(laptops.best!.vendorId).toBe("v1");
  });

  it("keeps the lead time and warranty beside the price, for a person to weigh", () => {
    const laptops = compareQuotes(REQ, [ingram, redington]).find((r) => r.lineId === "l1")!;
    expect(laptops.candidates.find((c) => c.vendorId === "v2")!.warranty).toBe("3 years");
    expect(laptops.candidates.find((c) => c.vendorId === "v2")!.leadDays).toBe(21);
  });

  it("KNOWS WHEN IT IS NOT A COMPARISON AT ALL", () => {
    /* One quote is a price, not a choice. The screen says so rather than
       presenting a winner of a field of one. */
    expect(isAComparison(compareQuotes(REQ, [ingram]))).toBe(false);
    expect(isAComparison(compareQuotes(REQ, [ingram, redington]))).toBe(true);
  });

  it("converts before comparing", () => {
    const abroad = quote({
      vendorId: "v5", vendorName: "Overseas", currency: "USD",
      lines: [{ lineId: "l1", price: 1150 }],
    });
    const rows = compareQuotes(REQ, [ingram, abroad], (c) => (c === "USD" ? 84 : 1));
    /* 1150 x 84 = 96,600, which beats Ingram's 104,000. */
    expect(rows.find((r) => r.lineId === "l1")!.best!.vendorId).toBe("v5");
  });
});

describe("the reply-by date", () => {
  it("knows when it has passed", () => {
    expect(hasClosed({ closesAt: "2026-12-20" }, "2026-12-21")).toBe(true);
    expect(hasClosed({ closesAt: "2026-12-20" }, "2026-12-20")).toBe(false);
    expect(hasClosed({ closesAt: "" }, "2026-12-21")).toBe(false);
  });

  it("STILL TAKES A LATE QUOTE, because it may be the best price", () => {
    /* Refusing it means the buyer never sees it. It is taken, marked
       late, and the buyer decides what is fair to the others. */
    expect(mayStillAnswer({ state: "closed" })).toBe(true);
    expect(mayStillAnswer({ state: "sent" })).toBe(true);
  });

  it("takes nothing for a requirement that was never sent or was cancelled", () => {
    expect(mayStillAnswer({ state: "draft" })).toBe(false);
    expect(mayStillAnswer({ state: "cancelled" })).toBe(false);
    expect(mayStillAnswer({ state: "awarded" })).toBe(false);
  });
});
