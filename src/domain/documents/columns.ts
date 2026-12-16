import { fmtMoneyCellPdf } from "../currency/format";
import type { ComputedRow } from "../tax/types";
import { isOn, type ColumnToggles } from "./template";
import { inlineSpec } from "./productDetails";

/**
 * The items table, per the approved TechZoid quotation design.
 *
 * THIS IS THE SHARED DEFINITION. The PDF renderer and the on-screen preview
 * both build their table from this one function — which columns appear, in
 * what order, how wide, how each cell is formatted. They drifted apart once
 * and it took a byte-level comparison to catch; a single definition is what
 * stops it happening again. Do not add a column to one renderer only.
 *
 * Ten columns, totalling exactly the 184mm content width at 13mm margins:
 *
 *   Sr. No. | Product / Service Description | Brand | Part / SKU | HSN / SAC
 *           | Qty | Unit | Unit Price (INR) | Discount (INR) | Taxable Value (INR)
 *
 * Widths are measured against worst-case content — 7-figure Indian-grouped
 * totals, 12-character Microsoft SKUs, "Kaspersky", "Project", multi-line
 * descriptions. Changing one means re-measuring in a rendered PDF image, not
 * by eye.
 *
 * TAX AMOUNTS ARE NOT IN THIS TABLE. The design carries CGST/SGST/IGST in
 * the summary block only, so a per-row tax column would state the same
 * figures twice and cost the description its width. The taxable value each
 * row contributes is the last column.
 *
 * THE HSN/SAC CODE IS, since it was asked for. It is a classification and
 * not a figure — on a tax invoice it is required against each line — so it
 * does not duplicate the summary in the way an amount would. It costs the
 * description 10mm all the same; see the note on the column itself.
 *
 * MONEY CELLS CARRY A BARE NUMBER. The header already names the currency.
 * Repeating "Rs." in every cell pushed large figures onto a second line
 * mid-number — "Rs. 376,6 / 56.00" — which looks broken to a customer.
 */

export type ColumnKey =
  | "num" | "desc" | "brand" | "sku" | "hsn" | "qty" | "unit" | "rate" | "disc" | "taxable";

export type Align = "left" | "center" | "right";

/** Cell padding in millimetres, per class. Values are v1's, measured. */
export type PadClass = "default" | "tight" | "money";

export const PADDING_MM: Record<PadClass, { top: number; bottom: number; left: number; right: number }> = {
  default: { top: 1.6, bottom: 1.6, left: 1.6, right: 1.6 },
  tight: { top: 1.6, bottom: 1.6, left: 0.8, right: 0.8 },
  money: { top: 1.6, bottom: 1.6, left: 1, right: 1 },
};

/** Body font size when a column does not override it. */
export const BASE_FONT_PT = 6.6;

/**
 * The money columns, which are set apart from the rest of the row.
 *
 * BOLD, AND IN THE BODY FACE RATHER THAN COURIER, BECAUSE OF PAPER. These
 * figures were 5.9pt regular Courier — a typewriter face whose strokes are
 * thin by design — and a laser printer rendered them grey. The numbers a
 * customer checks first came out the faintest thing on the page, under a
 * product name set in bold.
 *
 * COURIER WAS THERE TO LINE THE DIGITS UP, and nothing is lost by dropping
 * it: the cells are right-aligned and every amount carries two decimals, so
 * the decimal points land in the same place whatever the face. Helvetica's
 * digits are all one width, so the figures above and below each other line
 * up as well.
 *
 * MEASURED, NOT CHOSEN. At 7.4pt bold the longest figure these columns can
 * meet — "12,34,56,789.00", twelve crore and fifteen characters — measures
 * 18.7mm against the 19.0mm a 21mm column leaves inside its padding, and
 * 20.9mm against the 22.0mm of the taxable value column. The face it
 * replaced held fourteen characters at 5.9pt, so this is both larger and
 * roomier. Re-measure in a rendered PDF before changing any of it.
 */
export const MONEY_FONT_PT = 7.4;

export interface ItemColumn {
  key: ColumnKey;
  /** Header text. May contain a newline — the unit sits on its own line. */
  head: string;
  /** Width in millimetres on the A4 page. */
  w: number;
  align: Align;
  /** Monospaced in both renderers, so digits line up column-wise. */
  mono: boolean;
  bold: boolean;
  /** Type size in points. MEASURED against worst-case content together with
   *  the width and padding below — the three only work as a set. */
  fontSize: number;
  /** Cell padding class. "tight" buys ~1.6mm of content width in a narrow
   *  column; "12.00" and "18%" do not fit at default padding and wrap
   *  mid-number without it. */
  pad: PadClass;
  /** Muted text, for the row number and sub-description. */
  muted: boolean;
  get: (row: ComputedRow, index: number) => string;
}

/** Total width available between the page margins, and the measured base. */
export const CONTENT_WIDTH_MM = 184;
export const MEASURED_TABLE_WIDTH_MM = 184;
/** Text columns may be squeezed no narrower than this before they wrap badly. */
export const MIN_TEXT_COL_MM = 12;

interface ColumnSpec extends Omit<ItemColumn, "head" | "get"> {
  head: string | ((ctx: BuildCtx) => string);
  get: ItemColumn["get"];
  /** Always shown, whatever the toggles say. */
  always?: boolean;
  /** Hidden when this optional column is switched off in settings. */
  toggle?: keyof ColumnToggles;
}

interface BuildCtx {
  currency: string;
  taxType: string;
}

/** How many characters of the part number fit on one line of its column.
 *  Thirteen upper-case Helvetica characters at 5.8pt measure 17.3mm
 *  against the 18.4mm available; see the note on the column. */
export const SKU_LINE_CHARS = 13;

/**
 * A part number, broken at the seams it already has.
 *
 * Price book part numbers carry the term and the billing plan —
 * "CFQ7TTC0LDPB:1P1Y:Annual" — and are too long for the column at any
 * size this table can carry. Left to the renderer they broke on width,
 * mid-token. The colons and dots are where such a number is composed, so
 * they are where it is taken apart: the pieces keep the separator that
 * ends them and are packed greedily, a piece too long for a line of its
 * own going out whole rather than being cut (the renderer still wraps
 * what will not fit, which is a worse break but never a lost character).
 *
 * Returns the lines joined with newlines — both renderers already draw a
 * multi-line cell, because the description has always been one.
 */
export function skuLines(sku: unknown, budget = SKU_LINE_CHARS): string {
  const text = String(sku ?? "").trim();
  if (text.length <= budget) return text;

  /* Each piece keeps the separator that ended it, so joining the lines
     back up gives the part number exactly as it was typed. */
  const pieces = text.match(/[^:.]*[:.]?/g)?.filter(Boolean) ?? [text];
  const lines: string[] = [];
  for (const piece of pieces) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + piece.length <= budget) {
      lines[lines.length - 1] = last + piece;
    } else {
      lines.push(piece);
    }
  }
  return lines.join("\n");
}

const SPECS: ColumnSpec[] = [
  { key: "num", head: "SR. NO.", w: 11, align: "center", mono: false, bold: false, fontSize: BASE_FONT_PT, pad: "default", muted: true, always: true,
    get: (_r, i) => String(i + 1) },
  /* Title on the first line, specification beneath it — the design's
     description cell is multi-line, and the sub-description was being
     captured in the editor and then never printed. Both renderers bold the
     first line and set the rest lighter. */
  { key: "desc", head: "PRODUCT / SERVICE DESCRIPTION", w: 37, align: "left", mono: false, bold: true, fontSize: BASE_FONT_PT, pad: "default", muted: false, always: true,
    /* The SHORT form of the specification, not the whole of it: a
       paragraph in a 37mm column is four words to a line and a page to
       an item. The full text prints below the table — see
       productDetails.ts. */
    get: (r) => [r.desc || "—", inlineSpec(r.subDesc)].filter(Boolean).join("\n") },
  /* Rendered as a logo where the brand has an approved asset configured, and
     as its name where it does not. Never a fabricated badge. */
  { key: "brand", head: "BRAND", w: 14, align: "center", mono: false, bold: false, fontSize: 6.3, pad: "tight", muted: false, always: true,
    get: (r) => r.brand || "" },
  /*
   * PART / SKU: HELVETICA, NOT COURIER, AND BROKEN AT THE COLONS.
   *
   * REPORTED, with a screenshot of a printed quotation: "this font is
   * also bad and not clear." Two things were wrong, and both arrived
   * with the price book.
   *
   * THE FACE. 5.4pt Courier is a typewriter face with strokes thin by
   * design, and a laser printer renders it grey — the same complaint the
   * money columns answered by dropping Courier. Nothing is lost here
   * either: a part number is not a column of figures to be lined up
   * digit under digit, it is a string somebody copies into a
   * distributor's portal, and it has to be readable to be copied.
   *
   * THE BREAK. A catalog SKU is twelve to fifteen characters; a price
   * book one is twenty-four — "CFQ7TTC0LDPB:1P1Y:Annual" — because the
   * term and the billing plan are part of it. That does not fit on one
   * line at any size this table can carry, so it wraps; and left to
   * wrap on width it broke wherever the millimetre ran out, mid-token,
   * which is how "CFQ7TTC0LDPB:1:P / 1Y:Annual" reached a customer.
   * skuLines() breaks it at the colons and dots instead, which are the
   * seams the part number already has.
   *
   * MEASURED, NOT CHOSEN. At 5.8pt Helvetica, thirteen upper-case
   * characters measure 17.3mm against the 18.4mm this column leaves
   * inside tight padding, and "CFQ7TTC0LDPB:" — the longest single
   * piece a Microsoft part number produces — measures 16.4mm. Both fit.
   * Re-measure in a rendered PDF before changing any of it.
   */
  { key: "sku", head: "PART / SKU", w: 20, align: "center", mono: false, bold: false, fontSize: 5.8, pad: "tight", muted: false, always: true,
    get: (r) => skuLines(r.sku) },
  /*
   * HSN / SAC, PER LINE.
   *
   * It was deliberately left out once, on the grounds that the summary
   * block below the table already states it and a per-row column costs
   * the description its width. Both halves of that are still true — the
   * description gives up 10mm for this — and it was asked for anyway,
   * which is the right call: on a tax invoice an HSN against each line
   * is a statutory requirement, not a nicety, and a buyer reconciling a
   * quotation against the invoice that follows it wants to see the same
   * codes in the same place on both.
   *
   * 14mm: eight digits of Helvetica at 6pt measure 9.4mm against the
   * 12.4mm the column leaves inside tight padding, and the header "HSN /
   * SAC" measures 11.1mm. Both fit with room. Courier at 5.8pt was
   * 9.8mm and greyer — it went for the reason the part number beside it
   * did, which is that these are read and copied, not totalled.
   *
   * WHERE THE 14mm CAME FROM. Not from Part/SKU, which was the obvious
   * place and the wrong one: a fifteen-character Adobe part number needs
   * every one of its 20mm and broke across two lines at 16 — a part
   * number split in half is worse than no column at all. It comes from
   * the description (48 to 37), Brand (16 to 14, which only has to hold
   * a fitted logo or "Kaspersky") and Unit (11 to 10, which holds
   * "Device"). Re-measure in a rendered PDF before changing any of it.
   */
  { key: "hsn", head: "HSN / SAC", w: 14, align: "center", mono: false, bold: false, fontSize: 6, pad: "tight", muted: false, always: true,
    get: (r) => r.hsn || "" },
  { key: "qty", head: "QTY", w: 12, align: "center", mono: false, bold: false, fontSize: BASE_FONT_PT, pad: "tight", muted: false, always: true,
    get: (r) => String(r.qty ?? "") },
  { key: "unit", head: "UNIT", w: 10, align: "center", mono: false, bold: false, fontSize: 6.2, pad: "tight", muted: false, always: true,
    get: (r) => r.unit || "" },
  /* THE MONEY COLUMNS ARE BOLD AND A FULL SIZE LARGER than the rest of
     the row, and that is about PAPER rather than screens. Courier at 5.9pt
     has strokes thin enough that a laser printer renders them grey — the
     figures a customer checks first came out the faintest thing on the
     page, under a product name set in bold. The width for it comes from
     brand, part number and unit, which were each measured with room to
     spare; re-measured in a rendered PDF, not adjusted until a test
     passed. */
  { key: "rate", head: "", w: 21, align: "right", mono: false, bold: true, fontSize: MONEY_FONT_PT, pad: "money", muted: false, always: true,
    get: () => "" },
  { key: "disc", head: "", w: 21, align: "right", mono: false, bold: true, fontSize: MONEY_FONT_PT, pad: "money", muted: false, always: true,
    get: () => "" },
  { key: "taxable", head: "", w: 24, align: "right", mono: false, bold: true, fontSize: MONEY_FONT_PT, pad: "money", muted: false, always: true,
    get: () => "" },
];

/** Headers and cell getters that depend on the document's currency. */
const DYNAMIC: Partial<Record<ColumnKey, { head: (c: BuildCtx) => string; get: (c: BuildCtx) => ItemColumn["get"] }>> = {
  rate: {
    head: (c) => "UNIT PRICE\n(" + c.currency + ")",
    get: (c) => (r) => fmtMoneyCellPdf(r.rate, c.currency),
  },
  disc: {
    head: (c) => "DISCOUNT\n(" + c.currency + ")",
    get: (c) => (r) => fmtMoneyCellPdf(r.discAmt, c.currency),
  },
  taxable: {
    head: (c) => "TAXABLE VALUE\n(" + c.currency + ")",
    get: (c) => (r) => fmtMoneyCellPdf(r.taxable, c.currency),
  },
};

export interface BuildColumnsOptions {
  currency: string;
  taxType: string;
  columns: ColumnToggles;
  /**
   * A REQUEST FOR QUOTATION CARRIES NO PRICES. It is asking for them.
   * The three money columns come out and two empty ones go in, so a
   * vendor who prints the request and writes on it has somewhere to
   * write — and so that nobody can mistake the document for an order.
   */
  unpriced?: boolean;
  /** Width the table must fill. Defaults to the classic content width.
   *  Pass null to skip fitting and get the measured widths untouched. */
  tableWidthMm?: number | null;
}

/**
 * Build the visible column set for one document, already fitted to width.
 *
 * When columns are hidden, the Product Description column absorbs the freed
 * width so the table always fills the page instead of leaving a dead gap on
 * the right. When the table is narrower than its fixed columns need, the
 * shortfall comes out of the two text columns that wrap gracefully — never
 * out of the numeric ones, which are sized to the digit and would wrap
 * mid-figure.
 */
export function buildItemColumns(opts: BuildColumnsOptions): ItemColumn[] {
  const ctx: BuildCtx = { currency: opts.currency || "INR", taxType: opts.taxType || "gst" };
  if (opts.unpriced) return unpricedColumns(ctx, opts.tableWidthMm);

  const cols: ItemColumn[] = SPECS.filter((spec) => {
    if (spec.always) return true;
    return spec.toggle ? isOn(opts.columns[spec.toggle]) : true;
  }).map((spec) => {
    const dyn = DYNAMIC[spec.key];
    return {
      key: spec.key,
      head: dyn ? dyn.head(ctx) : (spec.head as string),
      w: spec.w,
      align: spec.align,
      mono: spec.mono,
      bold: spec.bold,
      fontSize: spec.fontSize,
      pad: spec.pad,
      muted: spec.muted,
      get: dyn ? dyn.get(ctx) : spec.get,
    };
  });

  if (opts.tableWidthMm !== null) fitToWidth(cols, opts.tableWidthMm ?? CONTENT_WIDTH_MM);
  return cols;
}

/** Distribute the difference between the columns' natural width and the
 *  available width. Mutates in place, as v1 did. */
export function fitToWidth(cols: ItemColumn[], tableWidthMm: number): void {
  const used = cols.reduce((a, c) => a + c.w, 0);
  const spare = tableWidthMm - used;

  if (spare > 0.5) {
    const desc = cols.find((c) => c.key === "desc");
    if (desc) desc.w += spare;
    return;
  }
  if (spare < -0.5) {
    let deficit = -spare;
    const flexible = (["desc", "subDesc"] as const)
      .map((k) => cols.find((c) => c.key === k))
      .filter((c): c is ItemColumn => !!c);
    for (const col of flexible) {
      if (deficit <= 0) break;
      const canGive = Math.max(0, col.w - MIN_TEXT_COL_MM);
      const give = Math.min(canGive, deficit);
      col.w -= give;
      deficit -= give;
    }
  }
}

/** The natural (unfitted) width of a column set — the measured figure. */
export function naturalWidth(cols: readonly { w: number }[]): number {
  return cols.reduce((a, c) => a + c.w, 0);
}

/**
 * A line item's description, split into what it is and what it comes with.
 *
 * Both renderers ask this rather than deciding for themselves. They disagreed
 * once: the PDF only drew the first line in bold when there WAS a second one,
 * so a product with no sub-description printed its name in the grey meant for
 * specifications, while the preview showed it bold. One function, one answer.
 */
export interface DescriptionParts {
  /** The product name. Always present, always the strong line. */
  title: string;
  /** The specification beneath it, if any. */
  rest: string;
}

export function splitDescription(value: string | null | undefined): DescriptionParts {
  const [title = "", ...rest] = String(value ?? "").split("\n");
  return { title, rest: rest.join("\n") };
}

/* ── the request for quotation's own columns ──────────────────────────
   Same first seven as every other document, so a vendor reading it sees
   the familiar table — then two ruled, empty columns instead of the
   three money ones. They are wide because somebody may write in them by
   hand, and because "YOUR UNIT PRICE" is a wide heading.

   WIDTHS: 11 + 52 + 16 + 24 + 14 + 12 + 11 = 140, leaving 44 for the two
   blanks at 26 and 18. The description gets the width the money columns
   gave up, which is where a vendor needs it: a requirement is described
   in words, not in part numbers, when the buyer does not know the part
   number — which is why they are asking. */
function unpricedColumns(ctx: BuildCtx, tableWidthMm?: number | null): ItemColumn[] {
  const spec = SPECS.filter((c) => !["rate", "disc", "taxable"].includes(c.key));
  const widths: Partial<Record<ColumnKey, number>> = {
    num: 11, desc: 52, brand: 16, sku: 24, hsn: 14, qty: 12, unit: 11,
  };
  const cols: ItemColumn[] = spec.map((c) => ({
    key: c.key,
    head: typeof c.head === "function" ? c.head(ctx) : c.head,
    w: widths[c.key] ?? c.w,
    align: c.align,
    mono: c.mono,
    bold: c.bold,
    fontSize: c.fontSize,
    pad: c.pad,
    muted: c.muted,
    get: c.get,
  }));
  /* Left blank on purpose: the vendor fills these in, on the link or by
     hand. An empty cell with a heading over it is an invitation; a zero
     would be a price this company had made up on their behalf. */
  cols.push({
    key: "rate", head: "YOUR UNIT PRICE\n(" + ctx.currency + ")", w: 26, align: "center",
    mono: false, bold: false, fontSize: BASE_FONT_PT, pad: "default", muted: false, get: () => "",
  });
  cols.push({
    key: "disc", head: "LEAD TIME", w: 18, align: "center",
    mono: false, bold: false, fontSize: BASE_FONT_PT, pad: "default", muted: false, get: () => "",
  });
  const target = tableWidthMm === null ? null : (tableWidthMm ?? CONTENT_WIDTH_MM);
  if (target === null) return cols;
  const total = cols.reduce((n, c) => n + c.w, 0);
  const desc = cols.find((c) => c.key === "desc");
  if (desc && total !== target) desc.w = Math.max(MIN_TEXT_COL_MM, desc.w + (target - total));
  return cols;
}
