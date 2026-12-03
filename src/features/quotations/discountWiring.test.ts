import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeDocument } from "../../domain/tax/compute";

/**
 * The discount box is bound to the field the tax engine reads.
 *
 * ── THE BUG THIS EXISTS FOR ──────────────────────────────────────────
 *
 * `set("overallDiscount")` instead of `set("overallDisc")` compiles, runs,
 * renders a box you can type in, and does nothing at all: the value lands
 * on a key nothing computes from, the totals never move, and the only
 * symptom is a customer asking why the discount is not on the quotation.
 *
 * That is not hypothetical. The Subscriptions screen shipped a new record
 * with an empty ownerId for exactly this reason — the field was a string,
 * the wrong value was a string, and nothing in TypeScript objected. These
 * are untyped `Record<string, any>` documents, so the compiler cannot help
 * here either.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * The binding lives in a nine-hundred-line component that needs an API, a
 * catalog, settings and a price book before it will mount. Reading the
 * source costs nothing, fails for the right reason, and says what to fix.
 * What the discount then DOES is proved properly in
 * domain/tax/overallDiscount.test.ts and domain/documents/model.test.ts.
 */

const SOURCE = readFileSync(join(import.meta.dirname, "DocumentEditor.tsx"), "utf8");

describe("the discount box in the editor", () => {
  it("BINDS TO THE FIELD NAMES THE TAX ENGINE READS", () => {
    /* Both of them. The amount alone, with the type bound to something
       else, silently treats every discount as a flat amount — so "10"
       meaning ten per cent takes off ten rupees. */
    expect(SOURCE, "the discount amount is not bound to doc.overallDisc")
      .toMatch(/onChange=\{set\("overallDisc"\)\}/);
    expect(SOURCE, "the discount type is not bound to doc.overallDiscType")
      .toMatch(/onChange=\{set\("overallDiscType"\)\}/);
  });

  it("READS ITS VALUES BACK from the same two fields", () => {
    /* A box bound for writing but reading something else looks empty every
       time the document is reopened, and the next person types the
       discount in again on top of the one already there. */
    expect(SOURCE).toMatch(/value=\{String\(doc\.overallDisc \?\? ""\)\}/);
    expect(SOURCE).toMatch(/doc\.overallDiscType === "percent"/);
  });

  it("OFFERS EXACTLY THE TWO TYPES THE ENGINE UNDERSTANDS", () => {
    /* A third option in this list is a discount that silently does
       nothing: overallDiscountFor treats anything that is not "percent" as
       a flat amount. */
    const options = [...SOURCE.matchAll(/<option value="(amount|percent)">/g)].map((m) => m[1]);
    expect(options).toEqual(["amount", "percent"]);
  });

  it("shows what came off from the computed total, never its own arithmetic", () => {
    /* The figure given can be a few paise under the figure asked for, and
       a discount larger than the document is clamped to it. A second
       calculation in the editor would disagree with the document in
       exactly the cases somebody queries. */
    expect(SOURCE).toMatch(/totals\.overallDiscount/);
  });
});

describe("the names this test is pinned to are the engine's", () => {
  it("MOVES THE TOTALS when those exact fields are set", () => {
    /* What makes the assertions above worth anything. If the engine is
       ever renamed, this fails here rather than leaving a source test
       cheerfully matching a dead string. */
    const doc = {
      items: [{ id: "a", qty: 1, rate: 1000, disc: 0, gst: 18 }],
      taxType: "gst" as const, billState: "Delhi", roundOff: false,
    };
    const plain = computeDocument(doc, "Delhi");
    const percent = computeDocument({ ...doc, overallDiscType: "percent", overallDisc: 10 }, "Delhi");
    const amount = computeDocument({ ...doc, overallDiscType: "amount", overallDisc: 100 }, "Delhi");

    expect(plain.overallDiscount).toBe(0);
    expect(percent.overallDiscount).toBe(100);
    expect(amount.overallDiscount).toBe(100);
    /* And it is BEFORE tax: 900 taxable, not 1000 taxed then reduced. */
    expect(percent.taxable).toBe(900);
    expect(percent.taxTotal).toBe(162);
  });
});
