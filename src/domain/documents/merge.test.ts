import { describe, expect, it } from "vitest";
import { canMerge, cancelledNote, mergeBlockers, mergeQuotations } from "./merge";
import type { DocSettings, SalesDocument } from "./create";

/**
 * Merging quotations. All names and figures invented.
 *
 * A quotation is an offer a customer can accept, so the cases worth most
 * attention are the ones this REFUSES — each refused combination would
 * otherwise print a document with wrong money on it.
 */

const SETTINGS = { quotePrefix: "TZ/QT", quoteSeq: 169, defaultCurrency: "INR" } as unknown as DocSettings;

const q = (over: Partial<SalesDocument> = {}): SalesDocument => ({
  id: "q" + Math.random().toString(36).slice(2, 7),
  number: "TZ/QT/2026-27/0165",
  objType: "quotation",
  customerId: "cust-girsu",
  billName: "Girsu Company", billState: "Delhi", billCountry: "India",
  currency: "USD", taxType: "gst", status: "Sent",
  date: "2026-11-24", validUntil: "2026-12-31",
  items: [{ id: "a", desc: "AutoCAD Toolsets", qty: 1, rate: 1458, disc: 0, gst: 18 }],
  ...over,
} as unknown as SalesDocument);

describe("what merging refuses", () => {
  it("REFUSES TWO DIFFERENT CUSTOMERS", () => {
    /* One Bill To on a document: merging would show one customer the
       other's prices, which is a confidentiality problem before it is an
       arithmetic one. */
    const why = mergeBlockers([q(), q({ number: "TZ/QT/2026-27/0168", customerId: "cust-other" })]);
    expect(why.join(" ")).toContain("a different customer");
    expect(canMerge([q(), q({ customerId: "cust-other" })])).toBe(false);
  });

  it("REFUSES TWO CURRENCIES, because there is no rate to convert at", () => {
    const why = mergeBlockers([q({ currency: "USD" }), q({ number: "X-2", currency: "INR" })]);
    expect(why.join(" ")).toContain("a different currency");
  });

  it("REFUSES TWO TAX REGIMES", () => {
    /* The totals block prints one regime, so half the lines would sit
       under a heading that does not describe them. */
    expect(mergeBlockers([q({ taxType: "gst" }), q({ number: "X-2", taxType: "none" })]).join(" "))
      .toContain("a different tax regime");
  });

  it("REFUSES TWO BILLING STATES, which decide CGST+SGST versus IGST", () => {
    expect(mergeBlockers([q({ billState: "Delhi" }), q({ number: "X-2", billState: "Maharashtra" })]).join(" "))
      .toContain("a different billing state");
  });

  it("REFUSES A CANCELLED QUOTATION, which was withdrawn on purpose", () => {
    const why = mergeBlockers([q(), q({ number: "TZ/QT/2026-27/0168", status: "Cancelled" })]);
    expect(why.join(" ")).toContain("cancelled");
    expect(why.join(" ")).toContain("TZ/QT/2026-27/0168");
  });

  it("refuses a single quotation, and says what to do", () => {
    expect(mergeBlockers([q()])).toEqual(["Pick at least two quotations to merge."]);
    expect(mergeBlockers([])).toEqual(["Pick at least two quotations to merge."]);
  });

  it("refuses a set with no lines at all", () => {
    expect(mergeBlockers([q({ items: [] }), q({ number: "X-2", items: [] })]).join(" "))
      .toContain("any lines");
  });

  it("REPORTS EVERY REASON AT ONCE, not just the first", () => {
    /* Somebody who ticked four documents should be told what is wrong with
       the set, rather than fixing one thing and meeting the next. */
    const why = mergeBlockers([
      q(),
      q({ number: "X-2", customerId: "other", currency: "EUR", billState: "Goa" }),
    ]);
    expect(why.length).toBeGreaterThanOrEqual(3);
  });

  it("allows an expired quotation — it is stale, not withdrawn", () => {
    /* Which is the case in front of us: consolidating an expired quote
       with a current one is exactly what this is for. */
    expect(canMerge([q({ status: "Expired" }), q({ number: "X-2", status: "Sent" })])).toBe(true);
  });
});

describe("the merged quotation", () => {
  const a = q({ number: "TZ/QT/2026-27/0165", items: [
    { id: "x", desc: "AutoCAD Toolsets", qty: 1, rate: 1458, disc: 0, gst: 18 },
  ] } as Partial<SalesDocument>);
  const b = q({ number: "TZ/QT/2026-27/0168", items: [
    { id: "x", desc: "Acrobat Pro DC", qty: 2, rate: 342, disc: 0, gst: 18 },
    { id: "y", desc: "CorelDRAW", qty: 1, rate: 653, disc: 0, gst: 18 },
  ] } as Partial<SalesDocument>);
  const merged = mergeQuotations([a, b], SETTINGS, "2026-12-02");

  it("CARRIES EVERY LINE, in the order they were picked", () => {
    expect(merged.items.map((i) => i.desc)).toEqual(["AutoCAD Toolsets", "Acrobat Pro DC", "CorelDRAW"]);
  });

  it("GIVES EVERY LINE A FRESH ID, because the same product arrives twice with the same one", () => {
    /* Both fixtures use the id "x". Left alone, React keys collide and the
       editor edits two rows at once. */
    const ids = merged.items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("DOES NOT COMBINE REPEATED LINES", () => {
    /* Adding quantities is right only when rate and discount match, and
       silently wrong when they do not. */
    const twice = mergeQuotations([
      q({ items: [{ id: "p", desc: "M365", qty: 10, rate: 1000, disc: 0, gst: 18 }] } as Partial<SalesDocument>),
      q({ number: "X-2", items: [{ id: "p", desc: "M365", qty: 5, rate: 900, disc: 0, gst: 18 }] } as Partial<SalesDocument>),
    ], SETTINGS, "2026-12-02");
    expect(twice.items).toHaveLength(2);
    expect(twice.items.map((i) => i.qty)).toEqual([10, 5]);
  });

  it("comes back as a Draft, so nothing is sent before somebody looks", () => {
    expect(merged.status).toBe("Draft");
  });

  it("takes a NEW number from the series rather than reusing one", () => {
    expect(merged.number).not.toBe(a.number);
    expect(merged.number).not.toBe(b.number);
    /* autoNumber keeps the real allocation with the database, exactly as a
       duplicate does — the printed number must come from the series. */
    expect(merged.autoNumber).toBe(true);
  });

  it("is a new record, not one of the originals wearing a new number", () => {
    expect(merged.id).not.toBe(a.id);
    expect(merged.id).not.toBe(b.id);
  });

  it("RECORDS WHERE IT CAME FROM, internally", () => {
    /* Six months on, "why does this have both the licences and the
       laptops on it" should not depend on anybody remembering. */
    expect(merged.notes).toContain("TZ/QT/2026-27/0165");
    expect(merged.notes).toContain("TZ/QT/2026-27/0168");
  });

  it("keeps the customer and the commercial basis of the originals", () => {
    expect(merged.customerId).toBe("cust-girsu");
    expect(merged.currency).toBe("USD");
    expect(merged.taxType).toBe("gst");
    expect(merged.billState).toBe("Delhi");
  });

  it("LEAVES THE ORIGINALS UNTOUCHED — cancelling them is the caller's job", () => {
    /* It writes to records a customer may already hold, so it belongs
       where the save and the toast are, not in a pure function. */
    expect(a.status).toBe("Sent");
    expect(b.status).toBe("Sent");
  });
});

describe("the note left on each original", () => {
  it("names the quotation that replaced it", () => {
    expect(cancelledNote("TZ/QT/2026-27/0169")).toBe("Merged into TZ/QT/2026-27/0169.");
  });
});
