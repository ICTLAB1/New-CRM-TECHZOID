import type { ComputedRow } from "../tax/types";

/**
 * Where a long product description prints.
 *
 * ── WHAT WENT WRONG ──────────────────────────────────────────────────
 *
 * The specification box now fills itself in with what a product actually
 * is — a paragraph, 600 to 900 characters. That paragraph was printing
 * inside the items table, in a 37mm column at 6.6pt: four words to a
 * line, twenty-four lines for one product, a whole page for a single
 * item and five pages for two. Seen in a rendered PDF, which is the only
 * place it could have been seen.
 *
 * ── WHERE IT GOES INSTEAD ────────────────────────────────────────────
 *
 * The table keeps a SHORT form — the first sentence, which is the one
 * that says what the thing is — and the paragraph in full goes into a
 * PRODUCT DETAILS section below the table, across the whole 184mm width.
 * The same 700 characters take five or six lines there instead of
 * twenty-four, and the table stays a table: ten rows a customer can run
 * their eye down to find the price.
 *
 * This is also how it ought to have been designed. A line item answers
 * "what, how many, how much"; the detail answers "what exactly am I
 * buying", and those are different questions read at different moments.
 *
 * NOTHING IS DROPPED. Every word of the specification prints somewhere on
 * the document — the short form never replaces the full text, it points
 * at it.
 */

/** Longer than this in the table and the row stops being a row. Measured
 *  against the 37mm description column: about four lines of it. */
export const INLINE_SPEC_CHARS = 150;

/** A specification can run to a few short lines in the table before it is
 *  worth moving; this is the length at which it is. */
const SENTENCE_END = /(?<=[.!?])\s+/;

/**
 * The form that prints under the product's name inside the table.
 *
 * A short specification is left exactly as it is — "Annual Subscription",
 * "For 25 users", the three lines somebody typed. Only a paragraph is
 * shortened, and it is cut at a sentence rather than mid-clause, because
 * the first sentence of these descriptions is the one that says what the
 * product is.
 */
export function inlineSpec(subDesc: unknown): string {
  const text = String(subDesc ?? "").trim();
  if (text.length <= INLINE_SPEC_CHARS) return text;

  const first = text.split(SENTENCE_END)[0]?.trim() ?? "";
  if (first && first.length <= INLINE_SPEC_CHARS + 60) return first;

  /* No sentence end anywhere near: cut at a word. */
  const cut = text.slice(0, INLINE_SPEC_CHARS);
  const space = cut.lastIndexOf(" ");
  /* Three full stops, not an ellipsis character: jsPDF's built-in fonts
     substitute silently for anything outside Latin-1, and a customer
     reading a replacement glyph learns nothing. */
  return (space > 40 ? cut.slice(0, space) : cut).trim() + "...";
}

/** True when the table is showing less than the whole specification. */
export function isShortened(subDesc: unknown): boolean {
  const text = String(subDesc ?? "").trim();
  return text.length > INLINE_SPEC_CHARS && inlineSpec(text) !== text;
}

export const PRODUCT_DETAILS_HEADING = "PRODUCT DETAILS";

/**
 * One paragraph per line whose description was shortened, numbered to
 * match the table's Sr. No. so the reader can get from one to the other.
 *
 * Rows whose specification fitted in the table are not repeated here:
 * saying "Annual Subscription" twice on one page is noise, and a section
 * full of it would bury the lines that have something to say.
 */
export function productDetailLines(rows: readonly ComputedRow[]): string[] {
  const out: string[] = [];
  rows.forEach((row, i) => {
    if (!isShortened(row.subDesc)) return;
    const name = String(row.desc ?? "").trim();
    const text = String(row.subDesc ?? "").trim().replace(/\s*\n\s*/g, " ");
    /* These descriptions open with the product's own name — "Microsoft
       365 Business Standard includes…" — so printing the name in front
       of them says it twice in one line. The number alone is enough to
       find the row it belongs to. */
    /* The first words are enough: the line is "Adobe Acrobat Pro DC for
       Teams" and the paragraph opens "Adobe Acrobat Pro includes…", so
       an exact match would still have printed the name twice. */
    const opening = name.slice(0, 15).toLowerCase();
    const repeats = opening.length >= 6 && text.toLowerCase().startsWith(opening);
    /* A plain hyphen: jsPDF's built-in fonts cannot encode an em dash
       and substitute for it without saying so. */
    out.push(repeats || !name ? `${i + 1}. ${text}` : `${i + 1}. ${name} - ${text}`);
  });
  return out;
}
