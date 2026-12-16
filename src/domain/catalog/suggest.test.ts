import { describe, expect, it } from "vitest";
import {
  DEFAULT_HSN, catalogSuggestions, lineFromSuggestion, matchScore,
  mergeSuggestions, priceBookSuggestions, suggestionHint, type ProductSuggestion,
} from "./suggest";
import type { CatalogProduct } from "./types";
import type { PriceBookHit } from "../../data/priceBook";
import type { LineItem } from "../tax/types";

/**
 * REPORTED: "here product automatically must come when we start typing,
 * and its part number must automatically updated from pricelist."
 *
 * These are the two halves of that: which products answer what has been
 * typed, and what taking one puts on the line.
 */

const TODAY = "2026-12-16";

const product = (p: Partial<CatalogProduct>): CatalogProduct => ({
  id: "p" + Math.random().toString(36).slice(2, 8),
  name: "", publisher: "", licenseType: "", productId: "", skuId: "",
  termDuration: "", billingPlan: "", segment: "",
  costPrice: 0, sellPrice: 0, hsn: "", unit: "", active: true,
  createdAt: 0, updatedAt: 0,
  ...p,
});

const hit = (h: Partial<PriceBookHit>): PriceBookHit => ({
  itemId: "i" + Math.random().toString(36).slice(2, 8),
  oem: "Microsoft", sku: "", productName: "",
  category: null, licenceType: null, billingPlan: null, unit: null,
  currency: "INR", minPrice: 0, period: "2026-12",
  ...h,
});

const CATALOG: CatalogProduct[] = [
  product({ id: "c1", name: "Microsoft 365 Business Standard", publisher: "Microsoft", skuId: "CFQ7TTC0LDPB:0001", hsn: "998313", unit: "License", sellPrice: 10500, costPrice: 8900 }),
  product({ id: "c2", name: "Microsoft 365 E3", publisher: "Microsoft", skuId: "CFQ7TTC0LFLX:0001", sellPrice: 32000 }),
  product({ id: "c3", name: "Adobe Acrobat Pro DC", publisher: "Adobe", skuId: "65297934BA01A12", sellPrice: 15800 }),
  product({ id: "c4", name: "Retired antivirus bundle", publisher: "Symantec", skuId: "SYM-OLD-1", sellPrice: 100, active: false }),
];

describe("which products answer what was typed", () => {
  it("needs every word to match, so a second word narrows rather than widens", () => {
    const one = catalogSuggestions(CATALOG, "microsoft", TODAY).map((s) => s.desc);
    expect(one).toHaveLength(2);
    const two = catalogSuggestions(CATALOG, "microsoft e3", TODAY).map((s) => s.desc);
    expect(two).toEqual(["Microsoft 365 E3"]);
  });

  it("puts a part number typed in full at the top, however long the name", () => {
    const hits = catalogSuggestions(CATALOG, "65297934BA01A12", TODAY);
    expect(hits[0]?.desc).toBe("Adobe Acrobat Pro DC");
    expect(hits[0]?.sku).toBe("65297934BA01A12");
  });

  it("ranks the name that starts with the query above the one that merely contains it", () => {
    const list = [
      product({ id: "x", name: "Extended support for Acrobat", publisher: "Adobe", skuId: "X1" }),
      product({ id: "y", name: "Acrobat Standard", publisher: "Adobe", skuId: "Y1" }),
    ];
    expect(catalogSuggestions(list, "acrobat", TODAY).map((s) => s.desc))
      .toEqual(["Acrobat Standard", "Extended support for Acrobat"]);
  });

  it("suggests nothing at all for an empty query", () => {
    expect(catalogSuggestions(CATALOG, "   ", TODAY)).toEqual([]);
    expect(matchScore("Anything", "SKU", "", "")).toBe(-1);
  });

  it("leaves a retired product out", () => {
    expect(catalogSuggestions(CATALOG, "antivirus", TODAY)).toEqual([]);
  });

  it("carries the part number, brand, unit and HSN the catalog holds", () => {
    const [s] = catalogSuggestions(CATALOG, "business standard", TODAY);
    expect(s).toMatchObject({
      sku: "CFQ7TTC0LDPB:0001", brand: "Microsoft", unit: "License", hsn: "998313", rate: 10500,
    });
  });

  it("falls back to the service SAC code where the catalog carries none", () => {
    const [s] = catalogSuggestions(CATALOG, "E3", TODAY);
    expect(s?.hsn).toBe(DEFAULT_HSN);
  });

  it("leaves the rate blank rather than quoting zero for a price-on-request product", () => {
    const list = [product({ id: "z", name: "Managed service", sellPrice: 0 })];
    expect(catalogSuggestions(list, "managed", TODAY)[0]?.rate).toBe("");
  });

  it("snapshots the cost from the cheapest live vendor price, not the stale field", () => {
    const list = [product({
      id: "v", name: "Veeam Backup", skuId: "V-1", sellPrice: 50000, costPrice: 44000,
      vendorPrices: [
        { id: "a", vendor: "Ingram", cost: 41000, currency: "INR", validUntil: "2027-01-31", note: "" },
        { id: "b", vendor: "Redington", cost: 39500, currency: "INR", validUntil: "2027-01-31", note: "" },
      ],
    })];
    expect(catalogSuggestions(list, "veeam", TODAY)[0]?.cost).toBe(39500);
  });
});

describe("the price book's own rows", () => {
  it("opens at the minimum selling price, and says which month's list it is", () => {
    const [s] = priceBookSuggestions([hit({
      itemId: "pb1", productName: "Microsoft 365 E3", sku: "CFQ7TTC0LFLX:0001",
      minPrice: 29800, period: "2026-12", licenceType: "Annual", unit: "License",
    })]);
    expect(s).toMatchObject({
      source: "priceBook", rate: 29800, minPrice: 29800,
      priceBookItemId: "pb1", period: "2026-12", hsn: DEFAULT_HSN,
    });
  });
});

describe("one list out of the two", () => {
  const catalogSide = catalogSuggestions(CATALOG, "microsoft e3", TODAY);
  const bookSide = priceBookSuggestions([hit({
    itemId: "pb1", productName: "Microsoft 365 E3 (Annual)", sku: "CFQ7TTC0LFLX:0001", minPrice: 29800,
  })]);

  it("shows a product on both lists once, as its price book row", () => {
    const merged = mergeSuggestions(catalogSide, bookSide);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.source).toBe("priceBook");
    /* THE FLOOR IS WHAT MATTERS: a line without a price book id is a line
       the database's send-lock never checks. */
    expect(merged[0]?.priceBookItemId).toBe("pb1");
  });

  it("carries the catalog's cost across, so the margin is not lost with the duplicate", () => {
    const withCost = catalogSuggestions(
      [product({ id: "c2", name: "Microsoft 365 E3", publisher: "Microsoft", skuId: "CFQ7TTC0LFLX:0001", sellPrice: 32000, costPrice: 27000 })],
      "E3", TODAY,
    );
    expect(mergeSuggestions(withCost, bookSide)[0]?.cost).toBe(27000);
  });

  it("carries a real HSN/SAC across, which the price book never has", () => {
    const withHsn = catalogSuggestions(
      [product({ id: "c9", name: "Microsoft 365 E3", skuId: "CFQ7TTC0LFLX:0001", hsn: "998313" })],
      "E3", TODAY,
    );
    expect(mergeSuggestions(withHsn, bookSide)[0]?.hsn).toBe("998313");
  });

  it("keeps catalog-only products, after the rows that carry a floor", () => {
    const merged = mergeSuggestions(catalogSuggestions(CATALOG, "microsoft", TODAY), bookSide);
    expect(merged.map((s) => s.source)).toEqual(["priceBook", "catalog"]);
  });
});

describe("what taking a suggestion puts on the line", () => {
  const line: LineItem = {
    id: "l1", desc: "Micros", qty: 25, unit: "Nos", rate: 1, disc: 7, gst: 18,
    priceBookItemId: "old-row", minPrice: 9000, cost: 8000, approvedPrice: 8500,
  };
  const picked: ProductSuggestion = {
    key: "k", source: "priceBook", desc: "Microsoft 365 E3", brand: "Microsoft",
    sku: "CFQ7TTC0LFLX:0001", hsn: "998313", unit: "License", rate: 29800,
    priceBookItemId: "pb1", minPrice: 29800, period: "2026-12", hint: "",
  };

  it("fills in the description, part number, brand, HSN, unit and rate", () => {
    expect(lineFromSuggestion(line, picked)).toMatchObject({
      desc: "Microsoft 365 E3", sku: "CFQ7TTC0LFLX:0001", brand: "Microsoft",
      hsn: "998313", unit: "License", rate: 29800,
    });
  });

  it("leaves quantity, discount and tax rate as they were typed", () => {
    expect(lineFromSuggestion(line, picked)).toMatchObject({ qty: 25, disc: 7, gst: 18 });
  });

  it("replaces the floor rather than keeping the one the old product carried", () => {
    const next = lineFromSuggestion(line, picked);
    expect(next.priceBookItemId).toBe("pb1");
    expect(next.minPrice).toBe(29800);
  });

  it("clears the floor when the new product has none", () => {
    const fromCatalog: ProductSuggestion = {
      ...picked, source: "catalog", priceBookItemId: undefined, minPrice: undefined, period: undefined, cost: 24000,
    };
    const next = lineFromSuggestion(line, fromCatalog);
    /* A floor left behind would be enforced against a product it was
       never quoted for. */
    expect(next.priceBookItemId).toBeUndefined();
    expect(next.minPrice).toBeUndefined();
  });

  it("clears a cost the old product brought, so no margin is reported from it", () => {
    expect(lineFromSuggestion(line, picked).cost).toBeUndefined();
  });

  it("clears an approved price, which was granted for the product that has just gone", () => {
    expect(lineFromSuggestion(line, picked).approvedPrice).toBeUndefined();
  });

  it("does not wipe a typed rate with a blank one", () => {
    const noPrice: ProductSuggestion = { ...picked, rate: "" };
    expect(lineFromSuggestion({ ...line, rate: 4200 }, noPrice).rate).toBe(4200);
  });
});

describe("what the second line says", () => {
  /* REPORTED, with a screenshot: five rows all reading "Microsoft 365
     Business Standard", differing only in term and billing plan — and
     those were last in the line, behind the brand and a twenty-four
     character part number, so they were the first thing the ellipsis
     ate. */

  it("PUTS THE TERM AND THE BILLING PLAN FIRST, ahead of the part number", () => {
    const [s] = priceBookSuggestions([hit({
      productName: "Microsoft 365 Business Standard", oem: "Microsoft",
      sku: "CFQ7TTC0LDPB:1P1M:Monthly", licenceType: "P1M", billingPlan: "Monthly",
    })]);
    expect(s?.hint).toBe("P1M · Monthly · CFQ7TTC0LDPB:1P1M:Monthly");
  });

  it("does not spend the width saying Microsoft twice", () => {
    expect(suggestionHint("Microsoft 365 E3", "Microsoft", ["Annual"])).toBe("Annual");
  });

  it("keeps the brand when the name does not already carry it", () => {
    expect(suggestionHint("Acrobat Pro DC", "Adobe", ["65302526BA01A12"]))
      .toBe("Adobe · 65302526BA01A12");
  });

  it("drops the pieces a list did not fill in", () => {
    expect(suggestionHint("Managed service", "", [null, undefined, "", "SVC-01"])).toBe("SVC-01");
  });

  it("tells two rows of the same product apart", () => {
    const hints = priceBookSuggestions([
      hit({ productName: "Microsoft 365 Business Standard", sku: "A:1P1M", licenceType: "P1M", billingPlan: "Monthly" }),
      hit({ productName: "Microsoft 365 Business Standard", sku: "A:1P1Y", licenceType: "P1Y", billingPlan: "Annual" }),
    ]).map((s) => s.hint);
    expect(new Set(hints).size).toBe(2);
  });
});
