import { describe, expect, it } from "vitest";
import { emailCompanyFrom } from "./emailIdentity";
import { UAE_ARM, armFor } from "../company/arms";

/**
 * Which company the EMAIL is from.
 *
 * The quotation PDF was put right weeks ago; the message carrying it was
 * not. A UAE customer got a correct F.Z.E document inside an envelope
 * headed "TechZoid Technologies Private Limited", with the Indian
 * wordmark, the Delhi address, and a GSTIN the sender does not hold.
 */

const SETTINGS = {
  company: {
    name: "TechZoid Technologies Private Limited",
    address: "Rohini\nNew Delhi", phone: "+91 11 4567 8900",
    email: "sales@techzoidtechnologies.com", website: "www.techzoidtechnologies.com",
    gstin: "07AAFCT1234A1Z5", pan: "AAFCT1234A", cin: "U72900DL2019PTC123456",
    tagline: "Connect, Communicate & Collaborate",
  },
};
const ORIGIN = "https://crm.ttpldelhi.com";

const india = () => emailCompanyFrom(SETTINGS, { origin: ORIGIN });
const uae = () => emailCompanyFrom(SETTINGS, { origin: ORIGIN, arm: UAE_ARM });

describe("an Indian customer's email is untouched", () => {
  it("still comes from the Indian company", () => {
    expect(india().name).toBe("TechZoid Technologies Private Limited");
    expect(india().gstin).toBe("07AAFCT1234A1Z5");
    expect(india().logo).toContain("/brand/company-logo.png");
  });
});

describe("a UAE customer's email comes from the UAE company", () => {
  it("is headed with the F.Z.E name", () => {
    expect(uae().name).toBe("TECHZOID TECHNOLOGIES - F.Z.E");
  });

  /* Artwork is not proof-read the way a line of type is, which is why
     the text was fixed weeks before the picture was. The Indian mark
     reads "TECHNOLOGIES PRIVATE LIMITED" in the artwork itself. */
  it("carries the F.Z.E wordmark, not the Indian one", () => {
    expect(uae().logo).toContain("/brand/company-logo-uae.png");
    expect(uae().logo).not.toContain("/brand/company-logo.png");
  });

  it("gives the Ajman address", () => {
    expect(uae().addressLines?.join(" ")).toContain("Ajman");
    expect(uae().addressLines?.join(" ")).not.toContain("Delhi");
  });

  /* ── THE ONE THAT WOULD COST MONEY ─────────────────────────────────
     GSTIN, PAN and CIN are Indian registrations. The Ajman company
     holds none of them, and a number the sender does not hold is worse
     on a letterhead than no number at all. */
  it("prints no Indian registration numbers", () => {
    expect(uae().gstin).toBe("");
    expect(uae().pan).toBe("");
    expect(uae().cin).toBe("");
  });

  it("does not list the Delhi office under the Ajman letterhead", () => {
    expect(uae().offices).toBeUndefined();
    expect(uae().phones).toBeUndefined();
  });

  it("uses the UAE phone number", () => {
    expect(uae().phone).toContain("+971");
  });
});

describe("the arm is chosen by the same rule as the document", () => {
  it("diverts a UAE customer", () => {
    const a = armFor("United Arab Emirates", null);
    expect(emailCompanyFrom(SETTINGS, { origin: ORIGIN, arm: a }).name)
      .toBe("TECHZOID TECHNOLOGIES - F.Z.E");
  });

  it("leaves everyone else alone", () => {
    for (const c of ["India", "Saudi Arabia", "United Kingdom", ""]) {
      expect(emailCompanyFrom(SETTINGS, { origin: ORIGIN, arm: armFor(c, null) }).name)
        .toBe("TechZoid Technologies Private Limited");
    }
  });
});

describe("what Settings can and cannot change", () => {
  it("takes the UAE email address once it is entered", () => {
    const a = armFor("United Arab Emirates", { email: "accounts@techzoid.ae" });
    expect(emailCompanyFrom(SETTINGS, { origin: ORIGIN, arm: a }).email)
      .toBe("accounts@techzoid.ae");
  });

  /* The wordmark is a file in the repository, not a field. The one way
     this could go wrong is a UAE message reverting to the Indian mark,
     which is the fault being fixed. */
  it("cannot be talked out of the F.Z.E wordmark", () => {
    const a = armFor("United Arab Emirates", { logoPath: "/brand/company-logo.png" } as any);
    expect(emailCompanyFrom(SETTINGS, { origin: ORIGIN, arm: a }).logo)
      .toContain("/brand/company-logo-uae.png");
  });
});
