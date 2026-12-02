import { isExportCountry } from "../geo/countries";

/**
 * Whether a document is an export sale, and whether anybody should be told
 * it might not be.
 *
 * ── WHY TWO FACTS HAVE TO AGREE ──────────────────────────────────────
 *
 * An export from India is ZERO-RATED under the IGST Act — not exempt. The
 * difference is not pedantry: an exempt supply blocks input tax credit, a
 * zero-rated one preserves it, so printing the wrong word on a document
 * that binds can cost real money and contradicts the terms this CRM
 * already prints (see INTERNATIONAL_TERMS).
 *
 * Two things suggest an export, and either alone can lie:
 *
 *   THE CURRENCY ALONE LIES when an Indian customer is quoted in dollars.
 *   That happens — a licence priced by a vendor in USD, billed in India —
 *   and it is a perfectly ordinary domestic supply that still attracts
 *   GST. Zero-rating it because of the currency is under-charging tax on
 *   a taxable sale.
 *
 *   THE COUNTRY ALONE LIES the other way: an overseas customer quoted in
 *   rupees is either a mistake in the currency or a genuinely domestic
 *   arrangement, and guessing which one costs either the tax or the
 *   customer's trust.
 *
 * So agreement is required, and disagreement is REPORTED RATHER THAN
 * RESOLVED. The person writing the quotation knows which of the two
 * fields is wrong; this code does not, and quietly picking one would hide
 * the question at exactly the moment somebody could answer it.
 *
 * NOTHING HERE CHANGES A FIGURE. It decides what to say and what to warn
 * about; `computeDocument` is still the only thing that works out tax, and
 * it keys off `taxType` alone.
 */

export interface TaxPosture {
  /** Both facts agree this is an export, so GST is nil and zero-rated. */
  zeroRated: boolean;
  /** Empty when the two agree. Otherwise what to put in front of a person. */
  mismatch: string;
}

const INR = "INR";

export function exportPosture(
  country: string | null | undefined,
  currency: string | null | undefined,
): TaxPosture {
  const abroad = isExportCountry(country);
  const where = String(country ?? "").trim();
  /* NO CURRENCY MEANS RUPEES, as it does everywhere else in this CRM — a
     document is created with INR and a record that never had one set is an
     old domestic one, not a foreign sale. Deriving the flag from the
     defaulted value rather than the raw field: reading them separately is
     how an empty string became "not INR, therefore foreign", which warned
     on every legacy record that had no currency at all. */
  const money = String(currency ?? "").trim().toUpperCase() || INR;
  const foreignMoney = money !== INR;

  if (abroad && foreignMoney) return { zeroRated: true, mismatch: "" };
  if (!abroad && !foreignMoney) return { zeroRated: false, mismatch: "" };

  /* A BLANK COUNTRY READS AS INDIA, because isExportCountry says so and the
     rest of the CRM agrees. Worth naming separately all the same: "the
     customer is in India" is a claim, and on a record where nobody filled
     the country in it is a guess. Saying which it is tells the reader
     whether to change the currency or fill in the country. */
  if (foreignMoney) {
    return {
      zeroRated: false,
      mismatch: where
        ? `This quotation is in ${money} but the customer is in ${where}, so GST still applies. `
          + `Change the currency if this is a domestic sale, or the country if it is an export.`
        : `This quotation is in ${money} but no country is set, so it is being treated as domestic and GST applies. `
          + `Set the customer's country to zero-rate it as an export.`,
    };
  }

  return {
    zeroRated: false,
    mismatch: `This customer is in ${where} but the quotation is in rupees, so it is being treated as a domestic sale. `
      + `An export is normally priced in foreign currency and zero-rated — check the currency if that is what this is.`,
  };
}

/**
 * The tax line a non-taxable document should print.
 *
 * SILENCE WAS THE BUG. A document with `taxType: "none"` printed no tax
 * row at all, so Subtotal, Taxable Value and Grand Total sat there with
 * nothing between them and a reader could not tell whether the tax was
 * deliberately nil or simply forgotten. On a quotation a customer may act
 * on, those are very different things.
 *
 * AND IT ONLY CLAIMS AN EXPORT WHEN IT IS ONE. `taxType: "none"` covers
 * every reason a document carries no tax, not just exports — so a domestic
 * no-tax document says "Nil" and stops there rather than announcing an
 * export from India that is not happening.
 */
export function nilTaxRow(country: string | null | undefined): { label: string; value: string } {
  return isExportCountry(country)
    ? { label: "GST (zero-rated export)", value: "Nil" }
    : { label: "Tax", value: "Nil" };
}
