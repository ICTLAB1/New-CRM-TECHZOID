import { describe, expect, it } from "vitest";
import { computeDocument, overallDiscountFor } from "./compute";
import type { TaxableDocument } from "./types";

/** The same rounding the engine uses, so the test compares like with like. */
const round2 = (n: number) => Math.round(n * 100) / 100;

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
    expect(t.lineDiscount).toBe(100);
    expect(t.overallDiscount).toBe(90);
    /* EVERYTHING off the document, which is what has to reconcile with the
       figures either side of it on the page. */
    expect(t.discount).toBe(190);
    expect(t.gross - t.discount).toBe(t.taxable);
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
      const subtotal = Math.round(t.rows.reduce((a, r) => a + (r.gross - r.lineDisc), 0) * 100) / 100;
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
    expect(before.lineDiscount).toBe(before.discount);
    expect(before.taxable).toBe(1000);
    expect(before.taxTotal).toBe(180);
    expect(before.grand).toBe(1180);
  });
});

describe("the document ties out, line by line", () => {
  /* ── THE BUG THIS EXISTS FOR ──────────────────────────────────────
     A quotation row reads "unit price x qty, less discount, equals
     taxable value", and somebody checks it with a calculator. That is the
     most ordinary thing that happens to a quotation.

     It did not add up. The Discount column printed the line's own Disc %
     while the Taxable Value had the document-wide share taken off it as
     well, so every line of a discounted quotation was short by its share
     and the customer's arithmetic disagreed with ours by a visible
     amount. Reported from a real quotation, not caught here, which is why
     this is now a property over many documents rather than one example. */

  const rnd = (() => { let s = 20261203; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();

  it("EVERY LINE: gross − discount === taxable, over 2000 documents", () => {
    for (let n = 0; n < 2000; n += 1) {
      const items = Array.from({ length: 1 + Math.floor(rnd() * 5) }, (_, i) => ({
        id: `r${i}`,
        qty: 1 + Math.floor(rnd() * 40),
        rate: Math.round(rnd() * 2_000_00) / 100,
        disc: Math.round(rnd() * 4000) / 100,
        gst: [0, 5, 12, 18, 28][Math.floor(rnd() * 5)]!,
      }));
      const d = doc({
        items,
        overallDiscType: rnd() > 0.5 ? "percent" : "amount",
        overallDisc: rnd() > 0.2 ? Math.round(rnd() * 5000) / 100 : 0,
      });
      const t = computeDocument(d, SELLER);

      /* IN WHOLE PAISE, because the gap being measured is itself smaller
         than floating-point noise: `0.010000000002` is one paisa, and a
         test that reads it as more than one would fail for a reason that
         has nothing to do with discounts.

         ONE PAISA IS ALLOWED, AND IS NOT THIS FEATURE'S. gross, the line
         discount and the taxable value are each rounded from the
         unrounded figures independently — round2(a) − round2(b) is not
         always round2(a − b) — so a line could already land a paisa out
         before any of this existed. Closing that would mean rounding the
         taxable value differently, which changes the tax on documents
         nobody has touched. The gap this test is about was the size of
         the discount, not of a paisa. */
      for (const r of t.rows) {
        const paise = Math.abs(Math.round((r.gross - r.discAmt - r.taxable) * 100));
        expect(paise, `${JSON.stringify(d)} line ${r.id}: ${r.gross} − ${r.discAmt} ≠ ${r.taxable}`)
          .toBeLessThanOrEqual(1);
      }
      /* And the foot of the page, against the lines above it: at most a
         paisa per line, from the same source. */
      const feet = Math.abs(Math.round((t.gross - t.discount - t.taxable) * 100));
      expect(feet, JSON.stringify(d)).toBeLessThanOrEqual(t.rows.length);
      /* The two discount rows must account for the whole of it. */
      const split = Math.abs(Math.round((t.lineDiscount + t.overallDiscount - t.discount) * 100));
      expect(split, JSON.stringify(d)).toBeLessThanOrEqual(t.rows.length);
    }
  });

  it("TIES OUT EXACTLY on the figures from a real quotation", () => {
    /* 130 x 12,019 and 7 x 19,606 — the two Power BI lines that showed
       the problem — with 5% off the total. */
    const t = computeDocument(doc({
      items: [
        { id: "p1", qty: 130, rate: 12019, disc: 0, gst: 18 },
        { id: "p2", qty: 7, rate: 19606, disc: 0, gst: 18 },
      ],
      overallDiscType: "percent", overallDisc: 5,
    }), SELLER);

    expect(t.gross).toBe(1_699_712);
    expect(t.overallDiscount).toBe(84_985.6);
    for (const r of t.rows) {
      expect(round2(r.gross - r.discAmt), `line ${r.id}`).toBe(r.taxable);
    }
    expect(round2(t.gross - t.discount)).toBe(t.taxable);
    expect(t.taxable).toBe(1_614_726.4);
  });
});
