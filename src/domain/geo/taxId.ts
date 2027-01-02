/**
 * What a country calls the tax number a business puts on an invoice.
 *
 * WHY THIS EXISTS. The CRM was built for India, where the number is a
 * GSTIN, and "GSTIN" was written into the registration form, the customer
 * record and the party block of every document. A customer in Dubai holds
 * a TRN and one in Germany a VAT number; printing either under the word
 * GSTIN states a registration they do not hold, on paper their accounts
 * department has to file.
 *
 * The form also simply did not ask. Outside India the whole tax section
 * was hidden, so an international customer had nowhere to give a number
 * at all and the invoice went out without one.
 *
 * WHAT THIS IS NOT. It is not validation. A GSTIN has a checksum and the
 * CRM checks it; a TRN and a VAT number have formats that differ by
 * country and change by statute, and a wrong rule here would refuse a
 * real customer's real number. So the label is localised, the length is
 * sanity-checked, and what the customer types is what prints.
 *
 * India is deliberately absent from the table: a GSTIN is carried in its
 * own field, with its own checksum and its own register lookup, and
 * nothing here should tempt anyone to put one in the generic field.
 */

/** What the number is called, keyed by country exactly as COUNTRIES spells it. */
const LABELS: Readonly<Record<string, string>> = {
  /* GCC. The UAE's own wording on a tax invoice is "TRN", and the other
     five states of the GCC VAT framework follow the same habit. */
  "United Arab Emirates": "TRN",
  "Saudi Arabia": "VAT number",
  Bahrain: "VAT number",
  Oman: "VAT number",
  Qatar: "TRN",
  Kuwait: "TRN",

  /* The UK and the EU all say VAT, in their own languages; the English
     invoice says "VAT number" everywhere. Listed one by one rather than
     by a region test, because an EU member list that goes stale in code
     is worse than one that is plainly visible. */
  "United Kingdom": "VAT number",
  Ireland: "VAT number",
  Germany: "VAT number",
  France: "VAT number",
  Netherlands: "VAT number",
  Belgium: "VAT number",
  Luxembourg: "VAT number",
  Spain: "VAT number",
  Portugal: "VAT number",
  Italy: "VAT number",
  Austria: "VAT number",
  Poland: "VAT number",
  Sweden: "VAT number",
  Denmark: "VAT number",
  Finland: "VAT number",
  Norway: "VAT number",
  Switzerland: "VAT number",
  Greece: "VAT number",
  "Czech Republic": "VAT number",
  Romania: "VAT number",
  Hungary: "VAT number",

  /* Elsewhere the word changes with the tax. */
  Singapore: "GST registration number",
  Australia: "ABN",
  "New Zealand": "GST number",
  Canada: "GST/HST number",
  Malaysia: "SST number",
  "South Africa": "VAT number",
  Kenya: "KRA PIN",
  Nigeria: "TIN",
  Japan: "Corporate number",
  "Sri Lanka": "VAT number",
  Nepal: "VAT/PAN",
  Bangladesh: "BIN",

  /* The United States has no national VAT. A business invoice carries an
     EIN when it carries anything, and sales tax is a state matter settled
     with an exemption certificate rather than a number on our invoice. */
  "United States": "EIN",
};

/** The label to print and to put on the form, for any country. */
export function taxIdLabel(country?: string): string {
  const key = String(country ?? "").trim();
  return LABELS[key] ?? "Tax registration number";
}

/**
 * Whether this country's tax number is asked for at all.
 *
 * India is false because the GSTIN field covers it, and a customer shown
 * both would reasonably fill in both.
 *
 * SO IS AN ABSENT COUNTRY, and that is the more important half. This CRM
 * is Indian by default — the form opens on India, a document's
 * billCountry falls back to India, and plenty of older records and
 * internal parties (our own company on a purchase order, a domestic
 * supplier) carry no country at all. Reading a missing country as
 * "foreign" relabelled those parties' GSTINs as "Tax registration
 * number" on live purchase orders. Silence is not evidence of being
 * abroad; it has to be said.
 */
export function usesGenericTaxId(country?: string): boolean {
  const named = String(country ?? "").trim();
  return named !== "" && named !== "India";
}

/**
 * A sanity check, NOT a format rule.
 *
 * Every real tax number in the table above is between 8 and 20 characters
 * once spaces and punctuation are out. Anything shorter is a typo and
 * anything longer is a sentence. Nothing here refuses a well-formed
 * number this file has never heard of, which is the whole point: the
 * alternative is turning away a real customer over a rule invented here.
 */
export function taxIdProblem(value: string, country?: string): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const bare = raw.replace(/[\s.\-/]/g, "");
  const label = taxIdLabel(country);
  if (!/^[A-Za-z0-9]+$/.test(bare)) {
    return `A ${label} is letters and digits only.`;
  }
  if (bare.length < 8) return `That looks too short for a ${label}.`;
  if (bare.length > 20) return `That looks too long for a ${label}.`;
  return "";
}

/** Spaces collapsed and trimmed. What the customer typed, tidied — never reformatted. */
export function cleanTaxId(value: string): string {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

/**
 * The label a DOCUMENT prints beside the buyer's tax number.
 *
 * India answers "GSTIN" here and nowhere else in this file. The form is
 * a different question — there the GSTIN has its own box, its own
 * checksum and its own register lookup, so the generic field must not
 * offer itself as a second place to put one. A printed invoice has only
 * one row, and it has to be named correctly for whichever country the
 * buyer is in.
 */
export function invoiceTaxLabel(country?: string): string {
  return usesGenericTaxId(country) ? taxIdLabel(country) : "GSTIN";
}
