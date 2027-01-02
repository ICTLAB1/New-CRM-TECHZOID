import { describe, expect, it } from "vitest";
import { COUNTRIES } from "./countries";
import { cleanTaxId, taxIdLabel, taxIdProblem, usesGenericTaxId } from "./taxId";

describe("what a country calls its tax number", () => {
  it("calls it a TRN in the Emirates", () => {
    /* The arm this matters most for. A UAE invoice says TRN. */
    expect(taxIdLabel("United Arab Emirates")).toBe("TRN");
  });

  it("calls it a VAT number across the UK and Europe", () => {
    for (const c of ["United Kingdom", "Germany", "France", "Netherlands", "Spain"]) {
      expect(taxIdLabel(c), c).toBe("VAT number");
    }
  });

  it("uses each country's own word where it is not VAT", () => {
    expect(taxIdLabel("Australia")).toBe("ABN");
    expect(taxIdLabel("Singapore")).toBe("GST registration number");
    expect(taxIdLabel("Canada")).toBe("GST/HST number");
    expect(taxIdLabel("United States")).toBe("EIN");
  });

  it("falls back to something true rather than to GSTIN", () => {
    /* A country this table has never heard of must not be told its
       number is a GSTIN. The generic wording is correct everywhere. */
    expect(taxIdLabel("Paraguay")).toBe("Tax registration number");
    expect(taxIdLabel("")).toBe("Tax registration number");
    expect(taxIdLabel(undefined)).toBe("Tax registration number");
  });

  it("never calls anything a GSTIN", () => {
    /* The word belongs to the Indian field alone. If it ever appears
       here, a foreign number is about to print under it. */
    for (const c of COUNTRIES) {
      expect(taxIdLabel(c).toLowerCase(), c).not.toContain("gstin");
    }
  });

  it("gives every country in the picker a label", () => {
    for (const c of COUNTRIES) expect(taxIdLabel(c).length, c).toBeGreaterThan(2);
  });
});

describe("which countries are asked for one", () => {
  it("does not ask India, which has its own field", () => {
    /* A customer shown both a GSTIN box and a generic tax box would
       reasonably fill in both, and then the record holds the same
       number twice under two names. */
    expect(usesGenericTaxId("India")).toBe(false);
  });

  it("asks every country that is actually named", () => {
    expect(usesGenericTaxId("United Arab Emirates")).toBe(true);
    expect(usesGenericTaxId("United Kingdom")).toBe(true);
  });

  it("does not treat a missing country as a foreign one", () => {
    /* THIS ONE COST A REGRESSION. Our own company and a domestic
       supplier on a purchase order carry no country, and reading that
       as "abroad" printed their GSTINs under the heading "Tax
       registration number". The CRM is Indian by default; silence
       means India, not elsewhere. */
    expect(usesGenericTaxId("")).toBe(false);
    expect(usesGenericTaxId(undefined)).toBe(false);
    expect(usesGenericTaxId("   ")).toBe(false);
  });
});

describe("the sanity check on a typed tax number", () => {
  it("accepts a real Emirates TRN", () => {
    expect(taxIdProblem("100123456700003", "United Arab Emirates")).toBe("");
  });

  it("accepts a VAT number with its country prefix and spacing", () => {
    expect(taxIdProblem("GB 123 4567 89", "United Kingdom")).toBe("");
    expect(taxIdProblem("DE123456789", "Germany")).toBe("");
  });

  it("says nothing at all about an empty box", () => {
    /* The field is optional. An untouched box is not an error. */
    expect(taxIdProblem("", "United Arab Emirates")).toBe("");
    expect(taxIdProblem("   ", "United Arab Emirates")).toBe("");
  });

  it("catches a typo without inventing a format", () => {
    expect(taxIdProblem("1234", "United Arab Emirates")).toContain("too short");
    expect(taxIdProblem("1".repeat(25), "Germany")).toContain("too long");
    expect(taxIdProblem("not a number!", "Germany")).toContain("letters and digits");
  });

  it("names the number the way the customer's country does", () => {
    /* The complaint a UAE customer reads should say TRN, not GSTIN and
       not "tax registration number". */
    expect(taxIdProblem("123", "United Arab Emirates")).toContain("TRN");
    expect(taxIdProblem("123", "United Kingdom")).toContain("VAT number");
  });

  it("does not refuse a well-formed number from a country it has never heard of", () => {
    /* The rule must not turn away a real customer. */
    expect(taxIdProblem("PY80012345-6", "Paraguay")).toBe("");
  });
});

describe("tidying what was typed", () => {
  it("trims and collapses, and changes nothing else", () => {
    expect(cleanTaxId("  GB 123   4567 89 ")).toBe("GB 123 4567 89");
  });

  it("does not reformat, uppercase or strip punctuation", () => {
    /* What prints on an invoice is what the customer said their number
       is. Helpfully "correcting" it is how a wrong number gets filed. */
    expect(cleanTaxId("de123456789")).toBe("de123456789");
    expect(cleanTaxId("100-123-456")).toBe("100-123-456");
  });
});
