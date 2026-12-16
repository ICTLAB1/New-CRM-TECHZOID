import { describe, expect, it } from "vitest";
import {
  BASE_FONT_PT, buildItemColumns, CONTENT_WIDTH_MM, MEASURED_TABLE_WIDTH_MM, naturalWidth,
  SKU_LINE_CHARS, skuLines, splitDescription,
} from "./columns";
import { computeDocument } from "../tax/compute";
import type { ComputedRow } from "../tax/types";

const build = (o: Partial<Parameters<typeof buildItemColumns>[0]> = {}) =>
  buildItemColumns({ currency: "INR", taxType: "gst", columns: {}, ...o });

const natural = (o: Partial<Parameters<typeof buildItemColumns>[0]> = {}) =>
  buildItemColumns({ currency: "INR", taxType: "gst", columns: {}, ...o, tableWidthMm: null });

describe("the approved ten columns", () => {
  it("is exactly the design's column set, in order", () => {
    expect(build().map((c) => c.key)).toEqual([
      "num", "desc", "brand", "sku", "hsn", "qty", "unit", "rate", "disc", "taxable",
    ]);
  });

  it("totals exactly the 184mm content width", () => {
    expect(naturalWidth(natural())).toBe(MEASURED_TABLE_WIDTH_MM);
    expect(MEASURED_TABLE_WIDTH_MM).toBe(CONTENT_WIDTH_MM);
  });

  it("carries no per-row tax AMOUNT — those live in the summary block only", () => {
    // A per-row tax column would state the same figures twice and cost
    // the description its width. The HSN code is not a figure: it is a
    // classification, required against each line on a tax invoice, and
    // it was asked for.
    const keys = build().map((c) => c.key);
    expect(keys).not.toContain("gst");
    expect(keys).not.toContain("gstamt");
    expect(keys).toContain("hsn");
  });

  it("shows the HSN code on every kind of document", () => {
    /* Quotation, proforma, invoice and purchase order build from this
       one set, so there is nothing per-kind to assert — but the code
       must survive an exempt document, where there is no GST to state
       and the classification still applies. */
    expect(build({ taxType: "none" }).map((c) => c.key)).toContain("hsn");
  });

  it("keeps all ten columns for an exempt document", () => {
    // Nothing in this table depends on the tax regime.
    expect(build({ taxType: "none" })).toHaveLength(10);
    expect(naturalWidth(build({ taxType: "none" }))).toBeCloseTo(CONTENT_WIDTH_MM, 6);
  });
});

describe("measured metrics (golden)", () => {
  /* Width, type size and padding only work as a SET. A narrow column at
     default padding wraps mid-number. Changing any value here means
     re-measuring in a rendered PDF image, not adjusting until a test passes. */
  const GOLDEN: Record<string, { w: number; fontSize: number; pad: string; mono: boolean }> = {
    num:     { w: 11, fontSize: 6.6, pad: "default", mono: false },
    /* 37, not the 48 it had: most of the HSN column came out of it. */
    desc:    { w: 37, fontSize: 6.6, pad: "default", mono: false },
    /* 14, not 16: a fitted logo, or a word no longer than "Kaspersky". */
    brand:   { w: 14, fontSize: 6.3, pad: "tight",   mono: false },
    /* STAYS AT 20. Narrowing this was the first attempt and it split a
       fifteen-character Adobe part number across two lines, which is
       worse than not having the column.
       NOT COURIER ANY MORE, and a size larger: reported as "bad and not
       clear" off a printed page, which is what thin Courier strokes look
       like under a laser printer. Thirteen caps of 5.8pt Helvetica
       measure 17.3mm against 18.4mm. */
    sku:     { w: 20, fontSize: 5.8, pad: "tight",   mono: false },
    /* Eight digits of Helvetica at 6pt measure 9.4mm against 12.4mm —
       and read as digits rather than as grey. */
    hsn:     { w: 14, fontSize: 6,   pad: "tight",   mono: false },
    qty:     { w: 12, fontSize: 6.6, pad: "tight",   mono: false },
    /* 10, not 11: it holds "Device", "License", "Project", "Nos.". */
    unit:    { w: 10, fontSize: 6.2, pad: "tight",   mono: false },
    /* The figures a customer checks first: bold, in the body face, and the
       largest thing in the row. See MONEY_FONT_PT for the measurement. */
    rate:    { w: 21, fontSize: 7.4, pad: "money",   mono: false },
    disc:    { w: 21, fontSize: 7.4, pad: "money",   mono: false },
    taxable: { w: 24, fontSize: 7.4, pad: "money",   mono: false },
  };

  it("matches the measured values for every column", () => {
    const cols = natural();
    expect(cols.map((c) => c.key)).toEqual(Object.keys(GOLDEN));
    for (const col of cols) {
      expect({ w: col.w, fontSize: col.fontSize, pad: col.pad, mono: col.mono }, col.key)
        .toEqual(GOLDEN[col.key]);
    }
  });

  it("gives money columns money padding, never default", () => {
    for (const key of ["rate", "disc", "taxable"] as const) {
      expect(natural().find((c) => c.key === key)!.pad, key).toBe("money");
    }
  });

  it("sets every money column bold, and larger than the row around it", () => {
    /* PAPER, not screens. These were 5.9pt regular Courier — a typewriter
       face with strokes thin enough that a laser printer renders them grey,
       under a product name set in bold. */
    for (const key of ["rate", "disc", "taxable"] as const) {
      const col = natural().find((c) => c.key === key)!;
      expect(col.bold, key).toBe(true);
      expect(col.fontSize, key).toBeGreaterThan(BASE_FONT_PT);
    }
  });

  it("leaves room for twelve crore on a line, which is what the size was measured against", () => {
    /* Helvetica bold digits are 0.556em and its comma and full stop 0.278,
       so "12,34,56,789.00" is 11 x 0.556 + 4 x 0.278 = 7.23em. At 7.4pt
       that is 18.9mm, inside the 19.0mm a 21mm column leaves. A column
       narrowed or a size raised past this wraps a figure mid-number —
       re-measure in a rendered PDF rather than trusting this sum. */
    const em = (text: string) =>
      [...text].reduce((w, ch) => w + (/[0-9]/.test(ch) ? 0.556 : 0.278), 0);
    const mm = (pt: number) => pt * 0.352778;
    for (const [key, widest] of [["rate", "12,34,56,789.00"], ["disc", "12,34,56,789.00"], ["taxable", "1,23,45,67,890.12"]] as const) {
      const col = natural().find((c) => c.key === key)!;
      const inside = col.w - 2;
      expect(mm(em(widest) * col.fontSize), key).toBeLessThan(inside);
    }
  });
});

describe("money cells", () => {
  const totals = computeDocument(
    { items: [{ id: "1", desc: "Item", qty: 25, rate: 18900, disc: 25, gst: 18 }], taxType: "gst" },
    "Delhi",
  );
  const row = totals.rows[0] as ComputedRow;

  it("names the currency in the header, once", () => {
    const cols = build({ currency: "USD" });
    expect(cols.find((c) => c.key === "rate")!.head).toBe("UNIT PRICE\n(USD)");
    expect(cols.find((c) => c.key === "taxable")!.head).toBe("TAXABLE VALUE\n(USD)");
  });

  it("carries a bare number in the cell — never a currency prefix", () => {
    for (const key of ["rate", "disc", "taxable"] as const) {
      for (const currency of ["INR", "USD", "KWD", "JPY", "PKR"]) {
        const col = build({ currency }).find((c) => c.key === key)!;
        expect(col.get(row, 0), `${key}/${currency}`).toMatch(/^-?[0-9,.]+$/);
      }
    }
  });

  it("groups INR in lakhs and crores, as the approved design renders it", () => {
    const cell = (key: string) => build().find((c) => c.key === key)!.get(row, 0);
    expect(cell("rate")).toBe("18,900.00");
    expect(cell("disc")).toBe("1,18,125.00");
    expect(cell("taxable")).toBe("3,54,375.00");
  });

  it("shows the discount as an amount, not a percentage", () => {
    // The design's column is "DISCOUNT (INR)" — a rupee figure, not "25%".
    expect(build().find((c) => c.key === "disc")!.get(row, 0)).not.toContain("%");
  });

  it("shows each row's taxable value, which the summary then totals", () => {
    expect(build().find((c) => c.key === "taxable")!.get(row, 0)).toBe("3,54,375.00");
  });

  it("respects each currency's decimal places", () => {
    const cell = (currency: string) => build({ currency }).find((c) => c.key === "rate")!.get(row, 0);
    expect(cell("JPY")).toBe("18,900");
    expect(cell("KWD")).toBe("18,900.000");
  });
});

describe("cell content", () => {
  const totals = computeDocument(
    { items: [{ id: "1", qty: 3, rate: 100, disc: 0, gst: 18, unit: "License" }], taxType: "gst" },
    "Delhi",
  );
  const row = totals.rows[0] as ComputedRow;

  it("falls back to an em dash for a missing description", () => {
    expect(build().find((c) => c.key === "desc")!.get(row, 0)).toBe("—");
  });

  it("numbers rows from 1", () => {
    expect(build().find((c) => c.key === "num")!.get(row, 0)).toBe("1");
    expect(build().find((c) => c.key === "num")!.get(row, 49)).toBe("50");
  });

  it("renders empty strings, not 'undefined', for absent optional fields", () => {
    for (const col of build()) {
      expect(col.get(row, 0), col.key).not.toContain("undefined");
    }
  });
});

describe("splitting a description", () => {
  /* The PDF and the preview disagreed here: the PDF only drew the first line
     bold when there was a second one, so a single-line product name printed
     in the grey meant for specifications. */
  it("always yields a title, even with nothing beneath it", () => {
    expect(splitDescription("AutoCAD LT 2026")).toEqual({ title: "AutoCAD LT 2026", rest: "" });
  });

  it("keeps every specification line together", () => {
    expect(splitDescription("HP EliteBook 840\n14\" display\n16GB RAM")).toEqual({
      title: "HP EliteBook 840",
      rest: '14" display\n16GB RAM',
    });
  });

  it("survives an empty description", () => {
    expect(splitDescription("")).toEqual({ title: "", rest: "" });
    expect(splitDescription(null)).toEqual({ title: "", rest: "" });
  });
});

describe("breaking a part number", () => {
  /* REPORTED, off a printed quotation: a price book part number came out
     split mid-token, "CFQ7TTC0LDPB:1:P / 1Y:Annual". It is too long for
     the column at any size this table carries, so the question is only
     WHERE it breaks — and the colons are where the number is composed. */

  it("leaves a part number that fits on one line alone", () => {
    expect(skuLines("CFQ7TTC0LH1Y")).toBe("CFQ7TTC0LH1Y");
    expect(skuLines("9G0K8PT")).toBe("9G0K8PT");
  });

  it("BREAKS A MICROSOFT PART NUMBER AT ITS COLONS", () => {
    expect(skuLines("CFQ7TTC0LDPB:1P1Y:Annual")).toBe("CFQ7TTC0LDPB:\n1P1Y:Annual");
  });

  it("packs the pieces rather than putting each on its own line", () => {
    /* "000M:" and "P1Y:" fit together; "Annual" does not follow them. */
    expect(skuLines("CFQ7TTC0LDPB:000M:P1Y:Annual"))
      .toBe("CFQ7TTC0LDPB:\n000M:P1Y:\nAnnual");
  });

  it("breaks at a dot too, which is how the hardware SKUs are written", () => {
    expect(skuLines("DT.VT8SI.001.LONGERSTILL", 10)).toBe("DT.VT8SI.\n001.\nLONGERSTILL");
  });

  it("LOSES NOT ONE CHARACTER, whatever it does with the line breaks", () => {
    for (const sku of [
      "CFQ7TTC0LDPB:1P1Y:Annual", "CFQ7TTC0LDPB:000M:P1Y:Annual",
      "65302526BA01A12", "DT.VT8SI.001", "CFQ7TTC0LH18:0001",
    ]) {
      expect(skuLines(sku).split("\n").join("")).toBe(sku);
    }
  });

  it("keeps every line inside the budget where the seams allow it", () => {
    for (const line of skuLines("CFQ7TTC0LDPB:1P1Y:Annual").split("\n")) {
      expect(line.length).toBeLessThanOrEqual(SKU_LINE_CHARS);
    }
  });

  it("sends a long unbroken number out whole rather than cutting it", () => {
    /* No seam to break at. The renderer wraps it on width — a worse
       break, but never a lost character, which is the thing that
       matters when somebody copies this into a distributor portal. */
    expect(skuLines("ABCDEFGHIJKLMNOPQRSTUVWXYZ")).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  });

  it("survives an absent part number", () => {
    expect(skuLines(undefined)).toBe("");
    expect(skuLines(null)).toBe("");
    expect(skuLines("  ")).toBe("");
  });

  it("is what the column prints", () => {
    const col = build().find((c) => c.key === "sku")!;
    const row = { sku: "CFQ7TTC0LDPB:1P1Y:Annual" } as ComputedRow;
    expect(col.get(row, 0)).toBe("CFQ7TTC0LDPB:\n1P1Y:Annual");
  });
});
