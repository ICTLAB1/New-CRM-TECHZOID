import { describe, expect, it } from "vitest";
import { exportPosture, nilTaxRow } from "./exportTax";

/**
 * What decides whether a quotation is an export, and what it says so.
 *
 * These are statements about tax on a document that binds, so the cases
 * that matter most are the ones where the two facts DISAGREE — because
 * that is where guessing costs either the tax or the customer's trust.
 */

describe("when the country and the currency agree", () => {
  it("ZERO-RATES AN OVERSEAS CUSTOMER PRICED IN FOREIGN CURRENCY", () => {
    expect(exportPosture("United States", "USD")).toEqual({ zeroRated: true, mismatch: "" });
    expect(exportPosture("Germany", "EUR")).toEqual({ zeroRated: true, mismatch: "" });
    expect(exportPosture("United Arab Emirates", "AED")).toEqual({ zeroRated: true, mismatch: "" });
  });

  it("leaves an ordinary Indian sale in rupees taxable, and says nothing", () => {
    expect(exportPosture("India", "INR")).toEqual({ zeroRated: false, mismatch: "" });
  });

  it("treats a blank country in rupees as the ordinary domestic case", () => {
    /* Most records in this CRM are Indian and many leave the country
       blank. Warning on all of them would train everybody to ignore it. */
    expect(exportPosture("", "INR")).toEqual({ zeroRated: false, mismatch: "" });
    expect(exportPosture(undefined, undefined)).toEqual({ zeroRated: false, mismatch: "" });
  });
});

describe("when they disagree", () => {
  it("DOES NOT ZERO-RATE A USD QUOTE TO AN INDIAN CUSTOMER", () => {
    /* The case that costs money. A licence priced by its vendor in dollars
       and billed in India is a domestic supply and still attracts GST;
       zero-rating it because of the currency is under-charging tax. */
    const out = exportPosture("India", "USD");
    expect(out.zeroRated).toBe(false);
    expect(out.mismatch).toContain("GST still applies");
    expect(out.mismatch).toContain("USD");
    expect(out.mismatch).toContain("India");
  });

  it("DOES NOT ZERO-RATE AN OVERSEAS CUSTOMER PRICED IN RUPEES", () => {
    const out = exportPosture("Singapore", "INR");
    expect(out.zeroRated).toBe(false);
    expect(out.mismatch).toContain("Singapore");
    expect(out.mismatch).toContain("domestic sale");
  });

  it("SAYS WHICH FIELD TO FIX when the country is simply missing", () => {
    /* "The customer is in India" would be a claim; on a record where
       nobody filled the country in it is a guess, and the reader needs to
       know which of the two fields to go and change. */
    const out = exportPosture("", "USD");
    expect(out.zeroRated).toBe(false);
    expect(out.mismatch).toContain("no country is set");
    expect(out.mismatch).not.toContain("the customer is in India");
  });

  it("is not thrown by case or stray spacing in the currency", () => {
    expect(exportPosture("France", " usd ").zeroRated).toBe(true);
    expect(exportPosture("India", "inr").mismatch).toBe("");
  });
});

describe("the tax line a non-taxable document prints", () => {
  it("NAMES THE ZERO-RATING for an export, rather than staying silent", () => {
    /* The document used to print no tax row at all, so a reader could not
       tell nil-on-purpose from forgotten. */
    expect(nilTaxRow("United States")).toEqual({ label: "GST (zero-rated export)", value: "Nil" });
  });

  it("DOES NOT CLAIM AN EXPORT ON A DOMESTIC NON-TAXABLE DOCUMENT", () => {
    /* taxType "none" covers every reason a document carries no tax. A
       domestic one announcing an export from India would be a false
       statement on a document that binds. */
    expect(nilTaxRow("India")).toEqual({ label: "Tax", value: "Nil" });
    expect(nilTaxRow("")).toEqual({ label: "Tax", value: "Nil" });
  });
});
