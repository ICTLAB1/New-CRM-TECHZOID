import { brandKeyFor } from "./brandLogo";
import type { LineItem } from "../tax/types";

/**
 * THE MICROSOFT PRICE REVISION, on the documents it actually affects.
 *
 * Microsoft is raising its prices from 1 January 2027, by up to 20–25%
 * depending on the product. Orders on the present prices have to be
 * confirmed by 25 December 2026; after that the company cannot hold
 * them. A customer deciding between quotations in December needs that
 * on the paper in front of them rather than in a sales call they may
 * not remember.
 *
 * ── TWO THINGS THAT MATTER ABOUT HOW IT IS BUILT ─────────────────────
 *
 * IT EXPIRES BY ITSELF. A notice telling somebody to order before 25
 * December is worse than nothing on a quotation raised in February —
 * it reads as a company that does not look at what it sends. The
 * dates below are the only place anything is stated, and the notice
 * stops appearing on documents dated on or after the increase takes
 * effect. Nobody has to remember to take it out.
 *
 * IT IS JUDGED ON THE DOCUMENT'S OWN DATE, not on today. A quotation
 * raised in December and reprinted in March has to print what it said
 * when it was issued; a customer holding the original and the reprint
 * must not find them different.
 *
 * WHEN THE PRICES CHANGE AGAIN, this file is what changes: the dates,
 * the percentages and the wording are all here, and the renderers read
 * them rather than restating them.
 */

/** The day the new prices take effect. ISO, so it compares as a string. */
export const PRICE_RISE_FROM = "2027-01-01";

/** The last day an order can be confirmed at the present prices. */
export const ORDER_BY = "2026-12-25";

/** As a reader sees them. Written out, because 01/01/27 is two dates. */
export const PRICE_RISE_FROM_LABEL = "1 January 2027";
export const ORDER_BY_LABEL = "25 December 2026";

/**
 * The range Microsoft has indicated, as a phrase.
 *
 * A PLAIN HYPHEN, not an en dash. jsPDF's built-in fonts cannot encode
 * one and substitute silently, so "20\u201325%" reaches a customer as
 * something else entirely. Nothing in this file that is printed may
 * carry a character outside Latin-1.
 */
export const RISE_RANGE = "up to 20-25%";

/** The heading on the block. Not parsed, so a colon is safe here. */
export const PRICE_NOTICE_HEADING = "IMPORTANT: MICROSOFT PRICE REVISION";

/**
 * The label on the clause, which IS parsed.
 *
 * NO COLON INSIDE IT. layoutClause takes everything up to the first
 * ": " as the label, so "IMPORTANT: MICROSOFT PRICE REVISION: ..."
 * would print a clause headed "IMPORTANT" with the rest of the heading
 * swallowed into the body. Registered in clauses.ts as a note label so
 * it is set apart from the numbered conditions rather than becoming
 * clause 21.
 */
export const PRICE_CLAUSE_LABEL = "MICROSOFT PRICE REVISION";

/**
 * Does this document carry anything from Microsoft?
 *
 * Read through brandKeyFor, which is what the item table already uses to
 * decide whether to draw a Microsoft logo — so a line the document shows
 * as Microsoft is a line this notice covers, and the two cannot disagree.
 * It matches the brand column and the description, because "Microsoft 365
 * Business Premium" is typed into the description far more often than
 * "Microsoft" is typed into the brand box.
 */
export function hasMicrosoftLine(items: readonly LineItem[] | null | undefined): boolean {
  return (items ?? []).some((it) => {
    const brand = brandKeyFor(String(it?.brand ?? ""));
    if (brand === "microsoft") return true;
    return brandKeyFor(String(it?.desc ?? "")) === "microsoft";
  });
}

/** Whether the notice still has anything to say on a document of this date. */
export function priceNoticeApplies(
  items: readonly LineItem[] | null | undefined,
  docDate: string | null | undefined,
): boolean {
  if (!hasMicrosoftLine(items)) return false;
  const on = String(docDate ?? "").slice(0, 10);
  /* A document with no usable date is treated as current: the alternative
     is silently dropping the notice from a quotation that needs it. */
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return true;
  return on < PRICE_RISE_FROM;
}

/**
 * The block printed on the document itself, above the terms.
 *
 * Written to be read by somebody deciding whether to sign this week.
 * It says what is changing, by how much, from when, what they have to
 * do and by when, and what happens if they do not — in that order, and
 * without the word "hurry" anywhere in it.
 *
 * THREE PARAGRAPHS, AND NOT FOUR. A fourth offering to bring a renewal
 * forward or split the order ran the block past the foot of page one,
 * and drawNoteBlocks flows rather than squeezes — so the last paragraph
 * of an important notice was orphaned at the top of page two under no
 * heading at all. A notice that has to be chased across a page break is
 * a notice that gets half read. Anything added here has to be measured
 * in a rendered PDF for the same reason.
 */
export function microsoftPriceNotice(
  items: readonly LineItem[] | null | undefined,
  docDate: string | null | undefined,
): { heading: string; lines: string[] } | null {
  if (!priceNoticeApplies(items, docDate)) return null;
  return {
    heading: PRICE_NOTICE_HEADING,
    lines: [
      `Microsoft has announced a revision of its published prices with effect from ${PRICE_RISE_FROM_LABEL}. `
      + `Across the affected subscriptions and licences the increase is ${RISE_RANGE}, varying by product, `
      + "term and billing plan.",
      `The prices quoted in this document are held on the present Microsoft price list. To be supplied at these `
      + `prices, your order must reach us, confirmed, on or before ${ORDER_BY_LABEL}. `
      + "This is the last date on which orders can be loaded with the distributor against the current list.",
      `Orders confirmed after ${ORDER_BY_LABEL} will be re-quoted at the revised prices, whatever this document `
      + "says. We are not able to carry the present prices beyond that date, and we would rather say so now than "
      + "surprise you with it in January.",
    ],
  };
}

/**
 * The same thing as a clause, for the terms and conditions.
 *
 * ONE SENTENCE PER POINT and labelled as a note rather than numbered —
 * see clauses.ts. It is a statement about the prices in this document,
 * not one of the conditions of supply, and numbering it among them
 * would put a December deadline between the warranty clause and the
 * jurisdiction clause for ever.
 */
export function microsoftPriceClause(
  items: readonly LineItem[] | null | undefined,
  docDate: string | null | undefined,
): string | null {
  if (!priceNoticeApplies(items, docDate)) return null;
  return (
    `${PRICE_CLAUSE_LABEL}: Microsoft prices are revised with effect from ${PRICE_RISE_FROM_LABEL}, `
    + `with an increase of ${RISE_RANGE} depending on the product, term and billing plan. `
    + `The Microsoft prices quoted here are valid only for orders confirmed on or before ${ORDER_BY_LABEL}; `
    + "orders confirmed after that date will be re-quoted at the revised prices irrespective of the "
    + "validity stated elsewhere in this document."
  );
}
