import { fmtDate } from "../dates";
import type { SalesDocument } from "./create";
import type { DocType } from "./model";

/**
 * The best and final price — the "no regret price", in the words used in
 * Indian IT tendering, where a buyer goes back to every bidder and asks
 * for the number they will not regret losing on.
 *
 * ── WHAT IT IS, AND WHAT IT IS NOT ───────────────────────────────────
 *
 * It is the SAME quotation at a higher revision. Same number, same thread,
 * same deal, one more revision — so "what did we last quote them" still
 * has one answer, and the customer's reference does not change under them
 * halfway through a negotiation.
 *
 * It is NOT a separate document type and NOT a second numbering series.
 * Both were considered. Both mean a deal's price history lives under two
 * numbers, and every report that counts quotations has to learn about the
 * second one.
 *
 * ── WHY ONLY A QUOTATION ─────────────────────────────────────────────
 *
 * A proforma is already a request to pay a settled figure, and an invoice
 * is a demand. Neither is an offer under negotiation, so "our best and
 * final price" on one would be describing a conversation that is over. A
 * purchase order is us buying, where the price is the supplier's.
 *
 * ── THE WORDING IS LOAD-BEARING ──────────────────────────────────────
 *
 * This is sent to say a price will not improve. It must not claim more
 * than that: it supersedes EARLIER REVISIONS OF THIS QUOTATION, which is
 * exactly and only what a higher revision of one number does. It does not
 * claim to override the terms, the GeM conditions, or anything the company
 * has quoted under another number.
 */

/** Only a quotation can carry a final price. */
export const canBeFinal = (docType: DocType): boolean => docType === "quotation";

export const isFinalOffer = (doc: { finalOffer?: boolean }, docType: DocType): boolean =>
  canBeFinal(docType) && !!doc.finalOffer;

/** What the document calls itself once it is final. */
export const FINAL_TITLE = "FINAL QUOTATION";

/** The heading over the note on the page. */
export const FINAL_HEADING = "FINAL PRICE";

/**
 * Mark it, and move the revision on.
 *
 * IDEMPOTENT ON PURPOSE. Sending the same final price twice — because the
 * first email bounced, or the buyer asked for it again — is one offer, not
 * two, and must not read as a fresh revision each time. Changing the price
 * afterwards is a decision for a person: see clearFinalOffer.
 */
export function markAsFinal(doc: SalesDocument): SalesDocument {
  if (doc.finalOffer) return doc;
  return { ...doc, finalOffer: true, revisionNo: Number(doc.revisionNo ?? 0) + 1 };
}

/**
 * Take the mark off, leaving the revision where it is.
 *
 * The revision is not wound back, because the customer may already have
 * the document that carries it. Two documents at one revision number, one
 * of them final and one not, is the thing this avoids.
 */
export function clearFinalOffer(doc: SalesDocument): SalesDocument {
  return doc.finalOffer ? { ...doc, finalOffer: false } : doc;
}

/** The note that prints on the document itself. */
/* Structurally typed, not Pick<SalesDocument>: buildDocumentModel holds
   the document as a plain record, and this is read from in there. */
export function finalOfferNote(doc: { validUntil?: string | null }): string[] {
  const until = fmtDate(doc.validUntil);
  return [
    "This is our best and final price for this requirement.",
    "It supersedes all earlier revisions of this quotation.",
    until
      ? `The prices above are held until ${until} and are subject to revision after that date.`
      : "The prices above are subject to revision once this quotation's validity has lapsed.",
  ];
}

/** The subject line. Says final in the first two words, because that is
 *  the whole point of the email and it is read in a preview pane. */
export function finalOfferSubject(doc: Pick<SalesDocument, "number">, counterparty: string): string {
  return `Final price — Quotation ${doc.number}${counterparty ? ` — ${counterparty}` : ""}`;
}

/**
 * The body.
 *
 * Deliberately shorter than the standard send. It is read by somebody who
 * already knows what is attached and is looking for one number and one
 * date, so it does not re-explain the quotation.
 */
export function finalOfferMessage(
  doc: Pick<SalesDocument, "number" | "revisionNo" | "validUntil" | "billContact" | "preparedBy">,
): string {
  const until = fmtDate(doc.validUntil);
  const revision = Number(doc.revisionNo ?? 0);
  return [
    doc.billContact ? `Dear ${doc.billContact},` : "",
    "",
    "Further to our discussions, please find attached our best and final price "
      + `for this requirement — Quotation ${doc.number}${revision ? `, revision ${revision}` : ""}.`,
    "",
    "This supersedes all earlier revisions of this quotation"
      + (until ? `, and the prices are held until ${until}.` : "."),
    "",
    "We would be glad to proceed on your confirmation.",
    "",
    "Best regards,",
    doc.preparedBy || "",
  ].filter((line, i, all) => !(line === "" && (i === 0 || all[i - 1] === ""))).join("\n");
}
