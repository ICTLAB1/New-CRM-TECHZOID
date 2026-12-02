import type { DocSettings, SalesDocument } from "./create";
import { duplicateQuotation } from "./create";
import { TODAY } from "../dates";

/**
 * Merging several quotations into one.
 *
 * WHAT IT IS FOR. A customer gets quoted twice — once for licences in
 * November, once for hardware in December — and then asks for one document
 * covering both. Until now that meant retyping every line into a third
 * quotation and remembering to kill the first two.
 *
 * ── WHAT IT REFUSES, AND WHY EACH ONE IS NOT A PREFERENCE ────────────
 *
 * These are not fussiness; each would produce a document with wrong money
 * on it, and a quotation is an offer.
 *
 *   DIFFERENT CUSTOMERS. There is one Bill To on a document. Merging two
 *   customers' quotations would put one customer's prices in front of the
 *   other, which is a confidentiality breach as much as an arithmetic one.
 *
 *   DIFFERENT CURRENCIES. You cannot add dollars to rupees and print a
 *   total. There is no exchange rate in this CRM, and inventing one on a
 *   document somebody can accept would be worse than refusing.
 *
 *   DIFFERENT TAX REGIMES. GST and no-tax rows cannot share a summary: the
 *   totals block prints one regime, so half the lines would be taxed under
 *   a heading that does not describe them.
 *
 *   DIFFERENT BILL-TO STATES. Within GST, the state decides CGST+SGST
 *   versus IGST. Two states on one document means one of the two halves is
 *   computed under the wrong one.
 *
 *   A CANCELLED QUOTATION. It was withdrawn on purpose. Pulling its lines
 *   back into a live offer, silently, is how a price somebody retracted
 *   gets quoted again.
 *
 * ── WHAT IT DOES NOT DO ──────────────────────────────────────────────
 *
 * IT DOES NOT COMBINE REPEATED LINES. Ten licences on one quotation and
 * five on another stay two lines of ten and five. Adding them would be
 * right only when the rate and the discount match, and silently wrong when
 * they do not — and "silently wrong" on a priced line is the thing worth
 * avoiding. The merged document is a draft; anybody can combine them by
 * hand once they have looked.
 *
 * IT DOES NOT TOUCH THE ORIGINALS. `mergeQuotations` returns the new
 * document and nothing else. Cancelling the sources is the caller's doing,
 * from `cancelledNote` — because that writes to records a customer may
 * already be holding, and it belongs where the save and the toast are.
 */

/** Fields that must match across every quotation being merged. */
const MUST_MATCH: ReadonlyArray<readonly [keyof SalesDocument, string]> = [
  ["customerId", "a different customer"],
  ["currency", "a different currency"],
  ["taxType", "a different tax regime"],
  ["billState", "a different billing state"],
  ["billCountry", "a different billing country"],
];

/**
 * Why these quotations cannot be merged, in words for a person.
 *
 * Returns every reason rather than the first, so somebody who picked four
 * documents is told once what is wrong with the set instead of fixing one
 * problem and meeting the next.
 */
export function mergeBlockers(docs: readonly SalesDocument[]): string[] {
  const why: string[] = [];
  if (docs.length < 2) return ["Pick at least two quotations to merge."];

  const cancelled = docs.filter((d) => d.status === "Cancelled").map((d) => d.number);
  if (cancelled.length) {
    why.push(
      `${cancelled.join(" and ")} ${cancelled.length === 1 ? "was" : "were"} cancelled. `
      + "A cancelled quotation was withdrawn on purpose, so its lines are not pulled back into a live one.",
    );
  }

  const first = docs[0]!;
  for (const [field, label] of MUST_MATCH) {
    const odd = docs.filter((d) => String(d[field] ?? "") !== String(first[field] ?? ""));
    if (odd.length) {
      why.push(`${odd.map((d) => d.number).join(", ")} ${odd.length === 1 ? "has" : "have"} ${label}.`);
    }
  }

  if (!docs.some((d) => (d.items ?? []).length)) {
    why.push("None of these quotations has any lines on it.");
  }
  return why;
}

export const canMerge = (docs: readonly SalesDocument[]): boolean => mergeBlockers(docs).length === 0;

/** A line's id has to be unique within its document, and the same product
 *  quoted twice arrives with the same id from both. */
const freshId = (n: number): string => `m${n.toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/**
 * One draft quotation carrying every line from all of them.
 *
 * BUILT ON `duplicateQuotation`, so the number preview, the `autoNumber`
 * flag, the reset to Draft and the per-document fields that must not carry
 * across are handled in exactly one place. A merge that minted its own
 * number would be a second thing to keep in step with the series — and the
 * series is what a customer pays against.
 *
 * THE LINES KEEP THEIR ORDER, first quotation first, because that is the
 * order somebody picked them in and the order they will check them in.
 */
export function mergeQuotations(
  docs: readonly SalesDocument[],
  settings: DocSettings,
  today: string = TODAY(),
): SalesDocument {
  const base = duplicateQuotation(docs[0]!, settings, today, "quotation");
  const items = docs.flatMap((d, di) =>
    (d.items ?? []).map((it, ii) => ({ ...it, id: freshId(di * 1000 + ii) })),
  );

  const from = docs.map((d) => d.number).filter(Boolean);
  const trail = `Merged from ${from.join(", ")}.`;

  return {
    ...base,
    items,
    /* WHERE IT CAME FROM, ON THE RECORD. Six months later the question is
       always "why does this quotation have both the licences and the
       laptops on it", and the answer should not depend on somebody
       remembering. Kept in the internal note, not on the printed
       document — the customer asked for one quotation, not for a history
       of how it was assembled. */
    notes: [base.notes?.trim(), trail].filter(Boolean).join("\n"),
  };
}

/** What goes on each original once the merged draft exists. */
export const cancelledNote = (mergedNumber: string): string =>
  `Merged into ${mergedNumber}.`;
