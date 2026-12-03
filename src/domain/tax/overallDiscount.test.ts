import { describe, expect, it } from "vitest";
import { computeDocument, overallDiscountFor } from "./compute";
import type { TaxableDocument } from "./types";

/**
 * A discount on the whole quotation, on top of the per-line ones.
 *
 * THIS IS TAX ARITHMETIC, so the assertions are about figures and not about
 * wording. A discount shown on an invoice at the time of supply is excluded
 * from the transaction value — it reduces what tax is charged ON. Taking it
 * off the grand total instead would charge the customer tax on money they
 * were never asked for, and the document would not survive being checked.
 *
 * All figures invented.
 */

const doc = (over: Partial<TaxableDocument> = {}): TaxableDocument => ({
  taxType: "gst",
  billState: "Delhi",
  items: [{ id: "i1", qty: 1, rate: 1000, disc: 0, gst: 18 }],
  ...over,
} as TaxableDocument);

const SELLER = "Delhi";

describe("what the discount comes to", () => {
  it("TAKES A PLAIN AMOUNT as it is given", () => {
    expect(overallDiscountFor({ overallDiscType: "amount", overallDisc: 250 } as TaxableDocument, 1000)).toBe(250);
  });

  it("TAKES A PERCENTAGE OF THE SUBTOTAL, not of the grand total", () => {
    /* The subtotal is the lines after their own discounts and before tax,
       because that is where this discount lands. Ten per cent of a
       tax-inclusive total is a different, larger number, and which was
       meant is the argument this avoids. */
    expect(overallDiscountFor({ overallDiscType: "percent", overallDisc: 10 } as TaxableDocument, 1000)).toBe(100);
    expect(overallDiscountFor({ overallDiscType: "percent", overallDisc: 2.5 } as TaxableDocument, 1000)).toBe(25);
  });

  it("NEVER EXCEEDS THE SUBTOTAL", () => {
    /* A discount bigger than the document would make the taxable value
       negative and the tax negative with it. */
    expect(overallDiscountFor({ overallDiscType: "amount", overallDisc: 5000 } as TaxableDocument, 1000)).toBe(1000);
    expect(overallDiscountFor({ overallDiscType: "percent", overallDisc: 150 } as TaxableDocument, 1000)).toBe(1000);
  });

  it("treats nothing, nonsense and negatives as no discount", () => {
    for (const v of [undefined, null, 0, -50, "", "abc", NaN]) {
      expect(overallDiscountFor({ overallDiscType: "amount", overallDisc: v } as TaxableDocument, 1000), String(v)).toBe(0);
    }
  });

  it("is nothing when there is nothing to discount", () => {
    expect(overallDiscountFor({ overallDiscType: "amount", overallDisc: 100 } as TaxableDocument, 0)).toBe(0);
  });
});

describe("what it does to the tax", () => {
  it("REDUCES THE TAXABLE VALUE, so tax is charged on the discounted figure", () => {
    /* 1000 − 100 = 900 taxable; 18% of 900 is 162, not 180. */
    const t = computeDocument(doc({ overallDiscType: "amount", overallDisc: 100 }), SELLER);
    expect(t.taxable).toBe(900);
    expect(t.taxTotal).toBe(162);
    expect(t.grand).toBe(1062);
  });

  it("IS NOT TAKEN OFF THE GRAND TOTAL", () => {
    /* The wrong implementation: tax on 1000 is 180, grand 1180, minus 100
       is 1080. The right answer is 1062. The difference IS the tax on the
       discount, and it is the customer's money. */
    const t = computeDocument(doc({ overallDiscType: "amount", overallDisc: 100 }), SELLER);
    expect(t.grand).not.toBe(1080);
    expect(t.grand).toBe(1062);
  });

  it("SPREADS ACROSS DIFFERENT TAX RATES, each slab losing its own share", () => {
    /* 1000 at 18% and 1000 at 5%. A 200 discount takes 100 from each, so
       the slabs become 900@18% = 162 and 900@5% = 45. A discount applied
       at one blended rate could not produce this. */
    const t = computeDocument(doc({
      items: [
        { id: "i2", qty: 1, rate: 1000, disc: 0, gst: 18 },
        { id: "i3", qty: 1, rate: 1000, disc: 0, gst: 5 },
      ],
      overallDiscType: "amount", overallDisc: 200,
    }), SELLER);
    expect(t.taxable).toBe(1800);
    expect(t.slabs[18]!.taxable).toBe(900);
    expect(t.slabs[18]!.tax).toBe(162);
    expect(t.slabs[5]!.taxable).toBe(900);
    expect(t.slabs[5]!.tax).toBe(45);
    expect(t.taxTotal).toBe(207);
  });

  it("SPREADS IN PROPORTION, not evenly", () => {
    /* 3000 and 1000: a 400 discount is 300 and 100, not 200 each. */
    const t = computeDocument(doc({
      items: [
        { id: "i4", qty: 1, rate: 3000, disc: 0, gst: 18 },
        { id: "i5", qty: 1, rate: 1000, disc: 0, gst: 5 },
      ],
      overallDiscType: "amount", overallDisc: 400,
    }), SELLER);
    expect(t.rows[0]!.taxable).toBe(2700);
    expect(t.rows[1]!.taxable).toBe(900);
  });

  it("APPLIES AFTER THE LINE DISCOUNTS, not instead of them", () => {
    /* 1000 less 10% is 900; then 90 off the document is 810. */
    const t = computeDocument(doc({
      items: [{ id: "i6", qty: 1, rate: 1000, disc: 10, gst: 18 }],
      overallDiscType: "amount", overallDisc: 90,
    }), SELLER);
    expect(t.discount).toBe(100);
    expect(t.overallDiscount).toBe(90);
    expect(t.discountTotal).toBe(190);
    expect(t.taxable).toBe(810);
  });

  it("A PERCENTAGE IS OF THE DISCOUNTED SUBTOTAL, not of the gross", () => {
    /* 1000 less 10% on the line is 900. Ten per cent of the document is
       then 90, not 100 — taking it from the gross would quietly give away
       more than the percentage printed on the page. */
    const t = computeDocument(doc({
      items: [{ id: "p1", qty: 1, rate: 1000, disc: 10, gst: 18 }],
      overallDiscType: "percent", overallDisc: 10,
    }), SELLER);
    expect(t.overallDiscount).toBe(90);
    expect(t.taxable).toBe(810);
  });

  it("CHARGES NO TAX ON AN EXEMPT DOCUMENT, discount or not", () => {
    const t = computeDocument(doc({ taxType: "none", overallDiscType: "amount", overallDisc: 100 }), SELLER);
    expect(t.taxTotal).toBe(0);
    expect(t.taxable).toBe(900);
    expect(t.grand).toBe(900);
  });
});

describe("the arithmetic adds up", () => {
  it("GIVES AWAY EXACTLY WHAT IT SAYS, to the paisa", () => {
    /* Three lines sharing 100 round to 33.33 each and lose a paisa. A
       discount a paisa short of what the document states is a document
       that does not add up, and somebody has to explain it. */
    for (const n of [3, 6, 7, 11]) {
      const items = Array.from({ length: n }, () => ({ id: "i7", qty: 1, rate: 1000, disc: 0, gst: 18 }));
      const t = computeDocument(doc({ items, overallDiscType: "amount", overallDisc: 100 }), SELLER);
      const subtotal = 1000 * n;
      expect(t.overallDiscount, `${n} lines`).toBe(100);
      expect(t.taxable, `${n} lines`).toBe(subtotal - 100);
    }
  });

  it("the rows still sum to the totals", () => {
    const t = computeDocument(doc({
      items: [
        { id: "i8", qty: 2, rate: 1457.5, disc: 7, gst: 18 },
        { id: "i9", qty: 1, rate: 999.99, disc: 0, gst: 12 },
        { id: "i10", qty: 3, rate: 333.33, disc: 2.5, gst: 5 },
      ],
      overallDiscType: "percent", overallDisc: 7.5,
    }), SELLER);
    const rowSum = Math.round(t.rows.reduce((a, r) => a + r.taxable, 0) * 100) / 100;
    expect(rowSum).toBe(t.taxable);
    const taxSum = Math.round(t.rows.reduce((a, r) => a + r.tax, 0) * 100) / 100;
    expect(taxSum).toBe(t.taxTotal);
  });

  it("the HSN summary still matches the totals", () => {
    /* Everything downstream is built from the rows, which is why the
       discount had to land on them. */
    const t = computeDocument(doc({
      items: [
        { id: "i11", qty: 1, rate: 2000, disc: 0, gst: 18, hsn: "8471" },
        { id: "i12", qty: 1, rate: 1000, disc: 0, gst: 18, hsn: "9983" },
      ],
      overallDiscType: "amount", overallDisc: 300,
    }), SELLER);
    const hsnTaxable = Math.round(t.hsnGroups.reduce((a, g) => a + g.taxable, 0) * 100) / 100;
    expect(hsnTaxable).toBe(t.taxable);
    expect(t.hsnGroups.find((g) => g.hsn === "8471")!.taxable).toBe(1800);
    expect(t.hsnGroups.find((g) => g.hsn === "9983")!.taxable).toBe(900);
  });

  it("NEVER DRIVES A LINE BELOW NOTHING", () => {
    const t = computeDocument(doc({
      items: [{ id: "i13", qty: 1, rate: 100, disc: 0, gst: 18 }],
      overallDiscType: "amount", overallDisc: 1000,
    }), SELLER);
    expect(t.taxable).toBe(0);
    expect(t.taxTotal).toBe(0);
    expect(t.grand).toBe(0);
    expect(t.rows.every((r) => r.taxable >= 0)).toBe(true);
  });

  it("NEVER GIVES A LINE A BIGGER SHARE THAN THE LINE IS WORTH", () => {
    /* Found by trying 400,000 random documents rather than by reasoning:
       when the last line is tiny it absorbs the rounding remainder, and
       the remainder can exceed what that line is worth. These exact
       figures gave a 0.17 line a share of 0.19, which without the clamp
       made its taxable value −0.02 and its TAX NEGATIVE. */
    const rates = [2257.64, 2125.82, 2481.58, 4754.75, 4553.27, 0.17];
    const t = computeDocument(doc({
      items: rates.map((rate, i) => ({ id: `n${i}`, qty: 1, rate, disc: 0, gst: 18 })),
      overallDiscType: "percent", overallDisc: 100,
    }), SELLER);
    expect(t.rows.every((r) => r.taxable >= 0)).toBe(true);
    expect(t.rows.every((r) => r.tax >= 0)).toBe(true);
    expect(t.taxTotal).toBe(0);
  });

  it("REPORTS WHAT CAME OFF, not what was asked for", () => {
    /* When a share is clamped, the lines give away slightly less than the
       figure requested. A summary stating a bigger discount than the lines
       actually gave is a document that does not add up — so the reported
       figure is the sum of what was given, and this identity holds for
       every document. */
    const cases: TaxableDocument[] = [
      doc({ overallDiscType: "amount", overallDisc: 100 }),
      doc({ overallDiscType: "percent", overallDisc: 100 }),
      doc({
        items: [2257.64, 2125.82, 0.17].map((rate, i) => ({ id: `c${i}`, qty: 1, rate, disc: 0, gst: 18 })),
        overallDiscType: "percent", overallDisc: 100,
      }),
      doc({
        items: [{ id: "x", qty: 3, rate: 333.33, disc: 7, gst: 12 }],
        overallDiscType: "percent", overallDisc: 33.33,
      }),
    ];
    for (const c of cases) {
      const t = computeDocument(c, SELLER);
      const subtotal = Math.round(t.rows.reduce((a, r) => a + (r.gross - r.discAmt), 0) * 100) / 100;
      expect(Math.round((subtotal - t.overallDiscount) * 100) / 100).toBe(t.taxable);
    }
  });

  it("the CGST/SGST split still halves the reduced tax", () => {
    const t = computeDocument(doc({ overallDiscType: "amount", overallDisc: 100 }), SELLER);
    expect(t.intra).toBe(true);
    expect(t.cgst + t.sgst).toBe(t.taxTotal);
    expect(t.igst).toBe(162);
  });
});

describe("a document with no overall discount", () => {
  it("IS UNCHANGED — every other document in the product", () => {
    const before = computeDocument(doc(), SELLER);
    expect(before.overallDiscount).toBe(0);
    expect(before.discountTotal).toBe(before.discount);
    expect(before.taxable).toBe(1000);
    expect(before.taxTotal).toBe(180);
    expect(before.grand).toBe(1180);
  });
});
