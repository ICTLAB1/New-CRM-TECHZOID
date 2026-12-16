import { describe, expect, it } from "vitest";
import { buildDocumentModel } from "./model";
import { DEFAULT_DOC_TEMPLATE } from "./template";
import { buildItemColumns, CONTENT_WIDTH_MM } from "./columns";
import { computeDocument } from "../tax/compute";

/**
 * The request for quotation, as a supplier receives it.
 *
 * THE WHOLE RISK IN THIS DOCUMENT is that somebody reads it as an order.
 * It goes out on the same letterhead as a purchase order, to the same
 * distributors, with the same table — so every place the two differ is
 * a case here.
 */

const DOC = {
  id: "rfq-1",
  number: "TZ/RFQ/2627/0001",
  date: "2026-12-16",
  validUntil: "2026-12-22",
  preparedBy: "Abhinav Jain",
  vendorName: "Redington (India) Limited",
  vendorGstin: "33AAACR5074P1ZK",
  currency: "INR",
  taxType: "gst",
  terms: ["Prices quoted must be unit prices in INR, exclusive of GST."],
  items: [
    { id: "1", desc: "HP EliteBook 840 G11", sku: "9G0K8PT", hsn: "84713010", qty: 10, unit: "Nos.", rate: 0, disc: 0, gst: 18 },
  ],
};

const SETTINGS = { company: { name: "TechZoid Technologies Private Limited", state: "Delhi" } };

const build = (docType: "rfq" | "purchase_order" = "rfq") =>
  buildDocumentModel({
    doc: DOC,
    settings: SETTINGS,
    totals: computeDocument(DOC, "Delhi"),
    docType,
    template: DEFAULT_DOC_TEMPLATE,
    bankAccount: {},
  } as never);

describe("a request for quotation is not an order", () => {
  it("says what it is, in the biggest words on the page", () => {
    expect(build().title).toBe("REQUEST FOR QUOTATION");
  });

  it("SIGNS OFF SAYING IT IS NOT AN ORDER", () => {
    /* The purchase order's line — "this purchase order is subject to the
       terms and conditions stated herein" — on a document asking for
       prices is one a supplier could reasonably read as an instruction
       to ship. */
    expect(build().footer.closing).toContain("not an order");
    expect(build().footer.closing).not.toContain("purchase order");
  });

  it("ASKS NOBODY TO SIGN ANYTHING", () => {
    /* A purchase order carries a Supplier Acknowledgement box. There is
       nothing to acknowledge here: the answer to this document is a
       price, not a signature. */
    expect(build().signature.acceptance).toBeNull();
    expect(build("purchase_order").signature.acceptance).not.toBeNull();
  });

  it("names itself on its own terms annexure", () => {
    expect(build().termsPage?.subtitle).toContain("Annexure to Request for Quotation");
  });

  it("asks for a reply by a date, rather than promising delivery on one", () => {
    const labels = build().details.map((p) => p[0]);
    expect(labels).toContain("RFQ No.");
    expect(labels).toContain("Reply By");
    expect(labels).not.toContain("PO No.");
    expect(labels).not.toContain("Required By");
  });

  it("tells the renderer there is nothing to total", () => {
    expect(build().isRfq).toBe(true);
    expect(build("purchase_order").isRfq).toBe(false);
  });

  it("is addressed to the supplier, like the order it will become", () => {
    expect(build().parties).toHaveLength(1);
    expect(JSON.stringify(build().parties)).toContain("Redington");
  });
});

describe("its table carries no prices", () => {
  const cols = buildItemColumns({ currency: "INR", taxType: "gst", columns: {}, unpriced: true });

  it("DROPS THE MONEY COLUMNS, because stating a price is the opposite of asking for one", () => {
    const keys = cols.map((c) => c.key);
    expect(keys).not.toContain("taxable");
    expect(keys.filter((k) => k === "rate")).toHaveLength(1);
    expect(cols.find((c) => c.key === "taxable")).toBeUndefined();
  });

  it("gives the vendor two empty columns to answer in", () => {
    const price = cols.find((c) => c.key === "rate")!;
    const lead = cols.find((c) => c.key === "disc")!;
    expect(price.head).toContain("YOUR UNIT PRICE");
    expect(lead.head).toBe("LEAD TIME");
    /* EMPTY, not zero. A zero would be a price this company had made up
       on the vendor's behalf. */
    expect(price.get({} as never, 0)).toBe("");
    expect(lead.get({} as never, 0)).toBe("");
  });

  it("still fills the page exactly, like every other document's table", () => {
    const total = cols.reduce((n, c) => n + c.w, 0);
    expect(total).toBe(CONTENT_WIDTH_MM);
  });

  it("gives the description the width the money columns gave up", () => {
    const priced = buildItemColumns({ currency: "INR", taxType: "gst", columns: {} });
    const descPriced = priced.find((c) => c.key === "desc")!.w;
    const descUnpriced = cols.find((c) => c.key === "desc")!.w;
    /* A requirement is described in words when the buyer does not know
       the part number — which is exactly why they are asking. */
    expect(descUnpriced).toBeGreaterThan(descPriced);
  });

  it("keeps the part number and HSN, which are what a vendor quotes against", () => {
    expect(cols.map((c) => c.key)).toContain("sku");
    expect(cols.map((c) => c.key)).toContain("hsn");
  });
});
