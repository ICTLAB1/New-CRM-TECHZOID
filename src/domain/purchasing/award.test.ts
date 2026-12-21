import { describe, expect, it } from "vitest";

import { cheapestAwards, orderSubtotal, ordersFromAwards } from "./award";
import { compareQuotes, type Requisition, type VendorQuote } from "./requisition";

/**
 * Awarding a requirement and raising the orders.
 *
 * The questions worth guarding are the ones that cost money when they go
 * wrong: does the order say what the supplier will actually invoice, do
 * the charges quoted once get split honestly when only part of a quote
 * is awarded, and does a line nobody can supply ever become an order
 * line at a figure the CRM made up.
 *
 * Every supplier, part number and price below is invented.
 */

const req: Requisition = {
  id: "r1",
  ownerId: "u1",
  number: "TZ/RFQ/26-27/0004",
  state: "closed",
  currency: "INR",
  lines: [
    { id: "L1", desc: "Laptop, 14 inch", sku: "TESTSKU-1", qty: 10, unit: "Nos", hsn: "8471" },
    { id: "L2", desc: "Memory, 16GB", sku: "TESTSKU-2", qty: 20, unit: "Nos" },
    { id: "L3", desc: "Licence, annual", qty: 15, unit: "Seats" },
  ],
};

const alpha: VendorQuote & { id: string } = {
  id: "q-alpha",
  vendorId: "v-alpha",
  vendorName: "TEST Alpha Distribution - ignore",
  currency: "INR",
  freight: 2000,
  duty: 0,
  paymentTerms: "30 days",
  validUntil: "2027-01-31",
  lines: [
    { lineId: "L1", price: 60000, gst: 18, leadDays: 7, warranty: "3 years" },
    { lineId: "L2", price: 4000, gst: 18, leadDays: 4 },
    { lineId: "L3", price: 1500, gst: 18, leadDays: 1 },
  ],
};

const beta: VendorQuote & { id: string } = {
  id: "q-beta",
  vendorId: "v-beta",
  vendorName: "TEST Beta Supplies - ignore",
  currency: "INR",
  freight: 0,
  duty: 0,
  paymentTerms: "Advance",
  lines: [
    { lineId: "L1", price: 61000, gst: 18, leadDays: 3 },
    { lineId: "L2", price: 3800, gst: 18, leadDays: 10, remarks: "ships from Singapore" },
    { lineId: "L3", unable: true },
  ],
};

const quotes = [alpha, beta];
const rows = compareQuotes(req, quotes);

describe("where the buyer starts from", () => {
  it("suggests the cheapest landed candidate on every line", () => {
    const picked = cheapestAwards(rows);
    /* Alpha carries freight, which lands on its lines by value; Beta
       carries none. The suggestion is whatever that works out to, and
       the point is that each line is decided on its own. */
    expect(Object.keys(picked).sort()).toEqual(["L1", "L2", "L3"]);
    expect(picked["L3"]).toBe("v-alpha");
  });

  it("LEAVES OUT A LINE NOBODY PRICED", () => {
    /* Not quoting is not the same as quoting nothing. Handing the line
       to whoever happened to answer is how an order goes out for
       something the supplier never agreed to supply. */
    const bare: Requisition = { ...req, lines: [{ id: "L9", desc: "Something nobody quoted", qty: 1 }] };
    expect(cheapestAwards(compareQuotes(bare, quotes))).toEqual({});
  });
});

describe("raising the orders", () => {
  it("raises one order per supplier, never one addressed to several", () => {
    const { orders } = ordersFromAwards({
      req, quotes, awards: { L1: "v-alpha", L2: "v-beta", L3: "v-alpha" },
    });
    expect(orders.map((o) => o.vendorId).sort()).toEqual(["v-alpha", "v-beta"]);
    const a = orders.find((o) => o.vendorId === "v-alpha")!;
    expect(a.lines.filter((l) => l.lineId).map((l) => l.lineId)).toEqual(["L1", "L3"]);
  });

  it("PUTS THE QUOTED PRICE ON THE ORDER, NOT THE LANDED COST", () => {
    /* Landed cost is how the comparison ranks suppliers: it folds in
       freight and leaves out the GST this company reclaims. An order
       priced that way would not match the invoice that follows, and the
       three-way match would fail on every line. */
    const { orders } = ordersFromAwards({ req, quotes, awards: { L1: "v-alpha" } });
    const line = orders[0]!.lines.find((l) => l.lineId === "L1")!;
    expect(line.rate).toBe(60000);
    expect(line.qty).toBe(10);
    expect(line.gst).toBe(18);
    expect(line.sku).toBe("TESTSKU-1");
    expect(line.hsn).toBe("8471");
  });

  it("carries the whole freight when the whole quote is awarded", () => {
    const { orders } = ordersFromAwards({
      req, quotes, awards: { L1: "v-alpha", L2: "v-alpha", L3: "v-alpha" },
    });
    const a = orders[0]!;
    expect(a.extras.freight).toBe(2000);
    expect(a.lines.some((l) => l.desc === "Freight, as quoted" && l.rate === 2000)).toBe(true);
  });

  it("SPLITS THE FREIGHT BY VALUE WHEN ONLY PART OF A QUOTE IS AWARDED", () => {
    /* Freight is quoted once for everything. Charging the supplier's
       whole freight on a third of the order overpays them; dropping it
       underpays. The share is the share of value awarded — the same
       apportionment the comparison ranked on, so the figure on the
       order is the figure the buyer was shown. */
    const { orders } = ordersFromAwards({ req, quotes, awards: { L3: "v-alpha" } });
    const a = orders[0]!;
    /* Alpha's quote is 600000 + 80000 + 22500 = 702500; L3 is 22500 of
       it, so a little over 3%. */
    expect(a.extras.freight).toBeGreaterThan(0);
    expect(a.extras.freight).toBeLessThan(2000);
    expect(a.lines.some((l) => l.desc.includes("the share of this order"))).toBe(true);
  });

  it("says nothing about freight when none was quoted", () => {
    const { orders } = ordersFromAwards({ req, quotes, awards: { L1: "v-beta" } });
    expect(orders[0]!.extras).toEqual({ freight: 0, duty: 0 });
    expect(orders[0]!.lines.every((l) => !l.desc.toLowerCase().includes("freight"))).toBe(true);
  });

  it("REFUSES A LINE THE SUPPLIER SAID THEY CANNOT SUPPLY", () => {
    /* The one that would be worst in the real world: an order going out
       for something the supplier has already said no to, at a rate the
       CRM invented because the field was blank. */
    const { orders, unordered } = ordersFromAwards({ req, quotes, awards: { L3: "v-beta" } });
    expect(orders).toEqual([]);
    expect(unordered).toHaveLength(3);
    expect(unordered.find((u) => u.lineId === "L3")!.why).toContain("cannot supply");
  });

  it("REFUSES A LINE THE SUPPLIER LEFT BLANK", () => {
    /* A blank is not a price of nothing. Letting it through puts a line
       on a purchase order at zero, which the supplier will invoice at
       their real figure — and the difference is found at payment time,
       after the goods have shipped. */
    const silent: VendorQuote & { id: string } = {
      ...beta,
      id: "q-silent",
      vendorId: "v-silent",
      vendorName: "TEST Silent Supplies - ignore",
      lines: [{ lineId: "L1", gst: 18 }, { lineId: "L2", price: 0, gst: 18 }],
    };
    const { orders, unordered } = ordersFromAwards({
      req,
      quotes: [...quotes, silent],
      awards: { L1: "v-silent", L2: "v-silent" },
    });
    expect(orders).toEqual([]);
    expect(unordered.find((u) => u.lineId === "L1")!.why).toContain("left the price blank");
    expect(unordered.find((u) => u.lineId === "L2")!.why).toContain("left the price blank");
  });

  it("refuses a supplier who never answered, rather than inventing a price", () => {
    const { orders, unordered } = ordersFromAwards({ req, quotes, awards: { L1: "v-ghost" } });
    expect(orders).toEqual([]);
    expect(unordered.find((u) => u.lineId === "L1")!.why).toContain("has not answered");
  });

  it("NAMES EVERY LINE THAT IS NOT BEING ORDERED", () => {
    /* Silence here would leave a requirement that looks fully ordered
       and is not, and nobody finds out until the customer asks where
       the rest of it is. */
    const { unordered } = ordersFromAwards({ req, quotes, awards: { L1: "v-alpha" } });
    expect(unordered.map((u) => u.lineId)).toEqual(["L2", "L3"]);
    expect(unordered[0]!.why).toContain("Nobody has been awarded");
  });

  it("takes the longest lead time of what it ordered, not the shortest", () => {
    /* The order is complete when the LAST line arrives. A promise built
       on the quickest line is a promise this company cannot keep. */
    const { orders } = ordersFromAwards({ req, quotes, awards: { L1: "v-beta", L2: "v-beta" } });
    expect(orders[0]!.leadDays).toBe(10);
  });

  it("carries the supplier's terms, their remark and the requirement number", () => {
    const { orders } = ordersFromAwards({ req, quotes, awards: { L2: "v-beta" } });
    const o = orders[0]!;
    expect(o.paymentTerms).toBe("Advance");
    expect(o.notes).toContain("TZ/RFQ/26-27/0004");
    expect(o.lines[0]!.subDesc).toContain("ships from Singapore");
  });

  it("keeps the quote row it came from, so the award can be recorded", () => {
    const { orders } = ordersFromAwards({ req, quotes, awards: { L1: "v-alpha" } });
    expect(orders[0]!.quoteId).toBe("q-alpha");
  });

  it("totals what was ordered, charges included", () => {
    const { orders } = ordersFromAwards({
      req, quotes, awards: { L1: "v-alpha", L2: "v-alpha", L3: "v-alpha" },
    });
    expect(orderSubtotal(orders[0]!)).toBe(600000 + 80000 + 22500 + 2000);
  });
});
