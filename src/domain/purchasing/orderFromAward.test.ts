import { describe, expect, it } from "vitest";

import { ordersFromAwards } from "./award";
import { purchaseOrderFromAward } from "./orderFromAward";
import type { Requisition, VendorQuote } from "./requisition";
import type { Vendor } from "./vendor";
import type { DocSettings } from "../documents/create";

/**
 * The awarded lines becoming a purchase order somebody can send.
 *
 * What matters is that the document says what the supplier will
 * invoice, that the details that have to be right — GSTIN, address —
 * come from the supplier master rather than from a price list, and that
 * it arrives as a DRAFT: nothing here issues anything or steps past the
 * approval rule.
 *
 * Every supplier, address and figure below is invented.
 */

const settings = { purchaseOrderPrefix: "TZ/PO/", purchaseOrderSeq: 11 } as unknown as DocSettings;
const user = { id: "u1", name: "A Tester" };

const req: Requisition = {
  id: "r1",
  ownerId: "u1",
  number: "TZ/RFQ/26-27/0004",
  state: "closed",
  currency: "INR",
  lines: [
    { id: "L1", desc: "Laptop, 14 inch", sku: "TESTSKU-1", hsn: "8471", qty: 10, unit: "Nos" },
    { id: "L2", desc: "Memory, 16GB", qty: 20, unit: "Nos" },
  ],
};

const quote: VendorQuote & { id: string } = {
  id: "q1",
  vendorId: "v1",
  vendorName: "TEST Alpha Distribution - ignore",
  currency: "INR",
  freight: 0,
  paymentTerms: "30 days",
  validUntil: "2027-01-31",
  lines: [
    { lineId: "L1", price: 60000, gst: 18, leadDays: 7 },
    { lineId: "L2", price: 4000, gst: 18, leadDays: 12 },
  ],
};

const vendor: Vendor = {
  id: "v1",
  ownerId: "u1",
  name: "TEST Alpha Distribution - ignore",
  gstin: "07AAACT0000A1Z5",
  address: "Plot 00, Nowhere Industrial Area",
  city: "Testville",
  pincode: "110000",
  state: "Delhi",
  country: "India",
  contacts: [
    { id: "c0", name: "Not For Quotes", email: "other@example.test" },
    { id: "c1", name: "A Quote Desk", email: "quotes@example.test", phone: "+91 00000 00000", forQuotes: true },
  ],
};

const build = (awards: Record<string, string>, over: { vendor?: Vendor | null } = {}) => {
  const { orders } = ordersFromAwards({ req, quotes: [quote], awards });
  return purchaseOrderFromAward(orders[0]!, {
    req, settings, user, vendor: over.vendor === undefined ? vendor : over.vendor,
  });
};

describe("the purchase order the award produces", () => {
  it("ARRIVES AS A DRAFT WITH A NUMBER STILL TO BE ALLOCATED", () => {
    /* Nothing is issued to a supplier by raising it. The real number is
       given by the database on first save, which autoNumber is what
       asks for — a number fixed here would collide with the next order
       somebody raises by hand. */
    const po = build({ L1: "v1" });
    expect(po.autoNumber).toBe(true);
    expect(po.ownerId).toBe("u1");
  });

  it("puts the quoted rate on the line, with the quantity asked for", () => {
    const po = build({ L1: "v1", L2: "v1" });
    expect(po.items.map((i) => [i.desc, i.qty, i.rate, i.gst])).toEqual([
      ["Laptop, 14 inch", 10, 60000, 18],
      ["Memory, 16GB", 20, 4000, 18],
    ]);
  });

  it("NEVER DISCOUNTS A LINE", () => {
    /* The rate is what the supplier quoted. A discount column on a
       purchase order is this company telling the supplier what to
       charge, which is not a thing an order gets to do. */
    const po = build({ L1: "v1", L2: "v1" });
    expect(po.items.every((i) => i.disc === 0)).toBe(true);
  });

  it("TAKES THE SUPPLIER'S DETAILS FROM THE SUPPLIER RECORD", () => {
    /* A quote is a price. The GSTIN and address that have to be right
       on a purchase order are the ones somebody checked on the supplier
       master. */
    const po = build({ L1: "v1" });
    expect(po.vendorGstin).toBe("07AAACT0000A1Z5");
    expect(po.vendorAddress).toContain("Nowhere Industrial Area");
    expect(po.vendorAddress).toContain("110000");
    expect(po.vendorState).toBe("Delhi");
  });

  it("writes to the contact who handles quotes, not whoever is first", () => {
    const po = build({ L1: "v1" });
    expect(po.vendorContact).toBe("A Quote Desk");
    expect(po.vendorEmail).toBe("quotes@example.test");
  });

  it("still names the supplier when there is no record for them", () => {
    const po = build({ L1: "v1" }, { vendor: null });
    expect(po.vendorName).toBe("TEST Alpha Distribution - ignore");
    expect(po.vendorGstin).toBe("");
  });

  it("says which requirement it answers, and how long the prices hold", () => {
    const po = build({ L1: "v1" });
    expect(po.referenceNo).toBe("TZ/RFQ/26-27/0004");
    expect(po.notes).toContain("TZ/RFQ/26-27/0004");
    expect(po.notes).toContain("2027-01-31");
  });

  it("PROMISES THE LONGEST LEAD TIME, NOT THE QUICKEST LINE", () => {
    /* The order is complete when the last line arrives. */
    const po = build({ L1: "v1", L2: "v1" });
    expect(po.deliveryTerms).toContain("12 working days");
  });

  it("takes the supplier's payment terms", () => {
    expect(build({ L1: "v1" }).paymentTerms).toBe("30 days");
  });
});
