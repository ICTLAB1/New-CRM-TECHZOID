import { describe, expect, it } from "vitest";
import { armFor, armProblems, UAE_ARM, type Arm } from "./arms";

/* ──────────────────────────────────────────────────────────────────────
   A quotation to Elmar Marine Engineering LLC in Dubai went out with
   TechZoid Technologies Private Limited on the letterhead and the Indian
   company profile attached, from a techzoid.ae mailbox. The mail routing
   was right and the identity was never built.
   ────────────────────────────────────────────────────────────────────── */

describe("which company issues the document", () => {
  it("diverts a UAE customer to the UAE company", () => {
    expect(armFor("United Arab Emirates")?.legalName).toBe("TECHZOID TECHNOLOGIES - F.Z.E");
  });

  it("leaves India on the default company, rather than inventing an arm", () => {
    expect(armFor("India")).toBeNull();
  });

  /* Every other country keeps today's behaviour exactly. The Indian
     company exports to Singapore and Saudi; this change is about the UAE
     entity existing, not about rewriting who sells to everyone else. */
  it("leaves every other country alone", () => {
    expect(armFor("Saudi Arabia")).toBeNull();
    expect(armFor("Singapore")).toBeNull();
    expect(armFor("")).toBeNull();
  });

  it("does not care how the country was typed", () => {
    expect(armFor("united arab emirates")).not.toBeNull();
    expect(armFor("  United Arab Emirates  ")).not.toBeNull();
  });
});

describe("what the certificates say", () => {
  /* These are transcriptions, not decisions. A test pins them so that a
     later edit to the letterhead has to be a deliberate one. */
  it("carries the licence number from the commercial registry", () => {
    expect(UAE_ARM.registration.join(" ")).toContain("42287");
    expect(UAE_ARM.registration.join(" ")).toContain("Ajman Free Zone");
  });

  it("raises its documents in dirhams", () => {
    expect(UAE_ARM.currency).toBe("AED");
  });

  it("carries the Arabic legal name from the incorporation certificate", () => {
    expect(UAE_ARM.legalNameAr).toBe("تيكزويد تكنولوجيز - م.م.ح");
  });

  /* ── THE ONE THAT MATTERS MOST ──────────────────────────────────────

     105122230300001 is a CORPORATE TAX registration (Federal Decree-Law
     47 of 2022, a tax on profits), not a VAT registration (Decree-Law 8
     of 2017). Printing it on an invoice as "TRN" tells the customer and
     the FTA that the company is VAT registered. No VAT certificate was
     supplied, so it must appear nowhere on a customer document, and the
     arm must charge nothing. */
  it("never puts the corporate tax number on the letterhead", () => {
    expect(JSON.stringify(UAE_ARM)).not.toContain("105122230300001");
  });

  it("charges no tax until a VAT registration is actually configured", () => {
    expect(UAE_ARM.tax.kind).toBe("none");
    expect(UAE_ARM.tax.rate).toBe(0);
  });

  it("never mentions the Indian company", () => {
    const whole = JSON.stringify(UAE_ARM);
    expect(whole).not.toContain("Private Limited");
    expect(whole).not.toMatch(/GSTIN|\bPAN\b|\bCIN\b/);
  });
});

describe("settings override the papers", () => {
  it("takes a VAT registration once somebody enters one", () => {
    const arm = armFor("United Arab Emirates", {
      registration: ["TRN 100123456700003", "Licence No. 42287 · Ajman Free Zone"],
      tax: { kind: "vat", label: "VAT", rate: 5 },
    });
    expect(arm?.tax.rate).toBe(5);
    expect(arm?.registration[0]).toContain("TRN");
  });

  it("fills one field without blanking the rest", () => {
    const arm = armFor("United Arab Emirates", { email: "accounts@techzoid.ae" });
    expect(arm?.email).toBe("accounts@techzoid.ae");
    expect(arm?.legalName).toBe(UAE_ARM.legalName);
    expect(arm?.registration).toEqual(UAE_ARM.registration);
  });

  /* Somebody clearing a box in Settings must not silently produce a
     document with no company name on it. An empty box reads as "I have
     not filled this in", because nobody deletes their own legal name. */
  it("treats an emptied field as unset rather than as blank", () => {
    const arm = armFor("United Arab Emirates", { legalName: "", addressLines: [] });
    expect(arm?.legalName).toBe(UAE_ARM.legalName);
    expect(arm?.addressLines).toEqual(UAE_ARM.addressLines);
  });
});

describe("it says so before the document goes out", () => {
  const vatless = UAE_ARM;

  it("warns on an invoice that carries no tax, without blocking it", () => {
    const [p] = armProblems(vatless, "invoice");
    expect(p?.message).toContain("not a VAT registration");
    expect(p?.blocking).toBe(false);
  });

  /* A quotation with no tax line is an ordinary commercial document.
     Warning on every one of those would train people to ignore the
     warning that matters on the invoice. */
  it("stays quiet on a quotation", () => {
    expect(armProblems(vatless, "quote")).toHaveLength(0);
  });

  it("blocks charging VAT with no number to charge it under", () => {
    const bad: Arm = { ...UAE_ARM, tax: { kind: "vat", label: "VAT", rate: 5 } };
    const p = armProblems(bad, "invoice").find((x) => x.blocking);
    expect(p?.message).toContain("must show the number");
  });

  it("is satisfied once the TRN is there", () => {
    const good: Arm = {
      ...UAE_ARM,
      registration: ["TRN 100123456700003"],
      tax: { kind: "vat", label: "VAT", rate: 5 },
    };
    expect(armProblems(good, "invoice")).toHaveLength(0);
  });

  it("blocks a document that would carry no company name", () => {
    const bad: Arm = { ...UAE_ARM, legalName: "   " };
    expect(armProblems(bad, "quote")[0]?.blocking).toBe(true);
  });

  /* India returns no arm at all, and nothing about the Indian company's
     own setup is this module's business. */
  it("says nothing about the default company", () => {
    expect(armProblems(null, "invoice")).toHaveLength(0);
  });
});
