export type TaxType = "gst" | "vat" | "sales_tax" | "none";

export const TAX_TYPES: ReadonlyArray<readonly [TaxType, string]> = [
  ["gst", "GST (India)"],
  ["vat", "VAT"],
  ["sales_tax", "Sales Tax"],
  ["none", "No Tax / Exempt"],
];

export function taxTypeLabel(taxType: string | null | undefined): string {
  return TAX_TYPES.find((t) => t[0] === taxType)?.[1] ?? "Tax";
}

/** A single line on a quotation / proforma / order. Legacy rows may be
 *  missing anything but `id`, so every numeric field is read defensively. */
export interface LineItem {
  id: string;
  desc?: string;
  subDesc?: string;
  /** True while the specification above is the one the chosen product
   *  brought with it and nobody has touched. It is what lets a second
   *  choice on the same line replace the first product's features
   *  instead of leaving them under a different product's name — and
   *  what stops anything ever overwriting a line somebody typed. Cleared
   *  the moment that box is edited. */
  specsAuto?: boolean;
  /** True while that specification is an AI DRAFT NOBODY HAS READ. The
   *  editor says so on the line, in as many words. It is cleared the
   *  moment the box is edited — reading it and leaving it alone is not
   *  the same as having checked it, but typing in it is. */
  specsAi?: boolean;
  brand?: string;
  sku?: string;
  hsn?: string;
  qty?: number | string;
  unit?: string;
  rate?: number | string;
  /** Discount percentage, applied before tax. */
  disc?: number | string;
  /** UNIT cost, captured when the product was picked from the catalog.
   *  Internal: it is what the margin is worked out from, and it is never
   *  rendered onto the document a customer sees. Absent on a line nobody
   *  has costed, which is "unknown", not "free" — see domain/margin. */
  cost?: number | string;

  /** The id this line had on the document it was copied from.
   *
   *  WHY A LINE NEEDS TO REMEMBER WHERE IT CAME FROM. Costs live in their
   *  own Admin-only table, keyed by document and line. Every copy —
   *  quotation to proforma to order — mints fresh line ids, so without
   *  this the chain is broken and an Admin would re-enter the same costs
   *  at each stage of one deal, which is the kind of chore that gets a
   *  feature abandoned. The database follows this back to the source
   *  line and copies its cost across. See supabase/087_carry_line_costs.
   *
   *  Carried by the copy, never typed, and meaningless to the customer:
   *  it is not rendered on any document. */
  sourceLineId?: string;
  /** Per-item tax rate percentage. Named `gst` for database compatibility —
   *  it carries the rate for every regime, not only GST. */
  gst?: number | string;
  /** The price book row this line came from, when it came from one. It
   *  says WHERE THE PRICE CAME FROM and nothing more: it used to be what
   *  made the floor apply, and the database's send-lock read this exact
   *  field, until the discount approvals were removed — see
   *  supabase/079_drop_discount_approval.sql. */
  priceBookItemId?: string;
  /** The minimum selling price when this line was added, for showing. A
   *  reference figure, never a rule: nothing anywhere refuses a line for
   *  being under it, and this number travelled in a browser besides. */
  minPrice?: number;
  /** A price an Admin approved for this line, back when a discount below
   *  the minimum had to be approved. Nothing writes it any more; it is
   *  read nowhere and kept only so that documents filed with one on them
   *  still load unchanged. */
  approvedPrice?: number;
}

export interface ComputedRow extends LineItem {
  gross: number;
  /** EVERYTHING that came off this line — its own Disc % plus its share of
   *  any document-wide discount. What the Discount column prints, so that
   *  `gross - discAmt === taxable` holds on the printed row. */
  discAmt: number;
  /** This line's own Disc %, in money. */
  lineDisc: number;
  taxable: number;
  tax: number;
  total: number;
}

export interface TaxSlab {
  taxable: number;
  tax: number;
}

/** One row of the HSN/SAC summary: every line sharing an HSN/SAC code,
 *  folded into its taxable value and tax. Rows with no HSN/SAC set are left
 *  out — there is nothing to group them under. */
export interface HsnGroup {
  hsn: string;
  /** The tax rate this code's lines carry. Lines under one HSN/SAC share a
   *  rate in practice, so the first line's rate stands for the group. */
  rate: number;
  taxable: number;
  tax: number;
}

/** The minimum a document must supply to be totalled. Deliberately narrow:
 *  totals must never depend on anything but these. */
export interface TaxableDocument {
  items?: LineItem[] | null;
  taxType?: string | null;
  /** Buyer's state. Compared against the seller's to pick CGST+SGST vs IGST. */
  billState?: string | null;
  roundOff?: boolean | null;
  /** A discount on the whole document, on top of any per-line ones.
   *  "amount" is in the document's currency; "percent" is of the subtotal
   *  AFTER line discounts and BEFORE tax. */
  overallDiscType?: "amount" | "percent" | null;
  overallDisc?: number | string | null;
}

export interface DocumentTotals {
  rows: ComputedRow[];
  gross: number;
  /**
   * EVERY discount on the document, so that `gross - discount === taxable`
   * at the foot of the page exactly as it does on each line.
   *
   * IT USED TO MEAN THE LINE DISCOUNTS ONLY, which was the same number
   * until a document-wide discount existed and wrong the moment one did:
   * the summary said less had come off than the lines had actually given
   * up, and the figures either side of it did not reconcile.
   */
  discount: number;
  /** The part of it the lines carried on their own — the Disc % typed on
   *  each row. What lets the summary print the document-wide discount as
   *  its own line without the two double-counting. */
  lineDiscount: number;
  /** The document-wide discount, apportioned across the lines before tax.
   *  What was actually given, which can be a little under what was asked
   *  for when a share is clamped to the line it falls on. */
  overallDiscount: number;
  taxable: number;
  taxTotal: number;
  /** true when seller and buyer are in the same state (CGST+SGST). */
  intra: boolean;
  grand: number;
  roundDiff: number;
  slabs: Record<number, TaxSlab>;
  /** Sorted by HSN/SAC code, ascending — the order the summary prints in. */
  hsnGroups: HsnGroup[];
  cgst: number;
  sgst: number;
  igst: number;
}
