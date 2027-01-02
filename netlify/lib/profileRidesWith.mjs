/**
 * Which document the company profile is allowed to ride out with.
 *
 * ── THE BUG THIS EXISTS TO END ───────────────────────────────────────
 *
 * Reported: "when we are sending payment receipts etc to customers,
 * still company profile is going along with."
 *
 * companyProfileAttachment's own documentation says the profile is "to go
 * out beside a quotation". The rule was never written down anywhere a
 * computer could read it, so email-send asked a different question:
 *
 *     if (att.attachment) { ...attach the profile... }
 *
 * — which is "did this message carry any attachment at all". A receipt
 * voucher carries one. A tax invoice carries one. A purchase order
 * carries one. Every one of them went out with a two-megabyte company
 * introduction clipped to the back of it.
 *
 * ── WHY AN ALLOW-LIST AND NOT A DENY-LIST ────────────────────────────
 *
 * The send that actually caused the report passes NO docType at all — a
 * receipt voucher goes through email-send with the field empty. A list of
 * kinds to refuse would have to guess at that empty value, and would let
 * through every kind added later by default. The question is narrow and
 * answerable, so it is asked the narrow way: the profile rides with an
 * introduction, and anything this file does not recognise as one is not
 * one.
 *
 * ── WHAT COUNTS AS AN INTRODUCTION ───────────────────────────────────
 *
 * A quotation and a proforma are the documents that go to somebody who is
 * still deciding, which is when "here is who we are" earns its place.
 *
 * An invoice, a receipt, a purchase order and a payment confirmation all
 * go to somebody who has ALREADY decided. They have met us. The profile
 * there is not an introduction, it is a megabyte of marketing stapled to
 * a financial record — and, as companyProfileAttachment notes about
 * re-sending it, "both rude and a thing bulk filters notice".
 *
 * That last part is not incidental. These messages were going to spam.
 */

/**
 * The document kinds the profile may accompany.
 *
 * Lower case, exactly as the browser sends docType. Kept as a Set rather
 * than an || chain so adding a kind is one word in one place.
 */
export const INTRODUCTION_DOCUMENTS = new Set(["quotation", "proforma"]);

/**
 * @param docType the `docType` on the send, which may be absent
 * @returns whether the company profile belongs on this message
 */
export function profileRidesWith(docType) {
  /* A STRING, OR IT IS NOT A KIND. String(["quotation"]) is the word
     "quotation" — an array of one stringifies to its only element — so
     coercing first would answer yes to a value that is not a document
     kind at all. The endpoint always hands this a string; a function
     that quietly agrees with something else is a trap for whoever calls
     it next. */
  if (typeof docType !== "string") return false;

  /* An absent, empty or unrecognised kind is NOT an introduction. This is
     the line that fixes the reported bug: the receipt voucher send names
     no kind, and used to be let through by a test that only asked whether
     an attachment existed. */
  return INTRODUCTION_DOCUMENTS.has(docType.trim().toLowerCase());
}
