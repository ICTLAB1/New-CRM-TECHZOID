import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDocumentModel } from "./model";
import { DEFAULT_DOC_TEMPLATE } from "./template";
import { computeDocument } from "../tax/compute";

/**
 * A quotation to Elmar Marine Engineering LLC in Dubai went out carrying
 * "TechZoid Technologies Private Limited", its Delhi address, its GSTIN
 * and its PAN — from a techzoid.ae mailbox, with the Indian company
 * profile attached.
 *
 * The branch rule had routed the mailbox correctly the whole time. The
 * letterhead came from settings.company, and there is only one of those,
 * so no document in the system had ever been issued by the UAE company.
 *
 * TechZoid Technologies - F.Z.E is a separate legal person incorporated
 * in Ajman Free Zone. When it sells, it REPLACES the Indian company on
 * the page — it does not appear beside it.
 */

const SETTINGS = {
  company: {
    name: "TechZoid Technologies Private Limited",
    address: "407 Pearl Business Park", city: "New Delhi", state: "Delhi", pincode: "110034",
    gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R", cin: "U72900DL2016PTC302635",
    phone: "+91 97114 92098", email: "sales@techzoidtechnologies.com",
    website: "www.techzoidtechnologies.com",
  },
  /* The "we also have an office there" block, which the Indian company
     prints and the UAE company must not. */
  uaeOffice: { address: "Ajman Free Zone", phone: "+971 58 939 7239", businessLicense: "42287" },
  defaultGst: 18,
};

const build = (billCountry: string, docType: any = "quote") => {
  const doc = {
    number: "TZ/QT/2026-27/0353",
    date: "2026-12-28",
    billName: "Elmar Marine Engineering LLC",
    billCountry,
    currency: billCountry === "India" ? "INR" : "AED",
    taxType: billCountry === "India" ? "gst" : "none",
    items: [{ id: "l1", description: "Autodesk AutoCAD", qty: 1, rate: 1000, gst: 0 }],
  };
  return buildDocumentModel({
    doc, settings: SETTINGS,
    totals: computeDocument(doc, "Delhi"),
    docType, template: DEFAULT_DOC_TEMPLATE,
    bankAccount: { name: "HDFC Bank Ltd", account: "50200058982457", ifsc: "HDFC0000331" },
  });
};

describe("a document for a UAE customer", () => {
  it("is issued by the UAE company, not the Indian one", () => {
    expect(build("United Arab Emirates").header.companyName)
      .toBe("TECHZOID TECHNOLOGIES - F.Z.E");
  });

  it("carries the Ajman address, not the Delhi one", () => {
    const lines = build("United Arab Emirates").header.addressLines.join(" | ");
    expect(lines).toContain("Ajman Free Zone C1 Building");
    expect(lines).not.toContain("Pearl Business Park");
    expect(lines).not.toContain("New Delhi");
  });

  /* THE ONE THAT WOULD COST REAL MONEY. A GSTIN under a UAE company's
     name states a registration that company does not hold, on a
     document a customer may file. */
  it("carries its own licence number and none of the Indian registrations", () => {
    const reg = build("United Arab Emirates").header.registration.join(" ");
    expect(reg).toContain("42287");
    expect(reg).not.toContain("GSTIN");
    expect(reg).not.toContain("PAN");
    expect(reg).not.toContain("CIN");
  });

  it("gives the UAE number to ring, not the Delhi landline", () => {
    const contact = build("United Arab Emirates").header.contactLine;
    expect(contact).toContain("+971");
    expect(contact).not.toContain("+91 97114");
  });

  /* Printing "and we also have an office in Ajman" underneath the Ajman
     company's own Ajman address reads as a third company again. */
  it("drops the secondary UAE office block from its own letterhead", () => {
    expect(build("United Arab Emirates").header.uaeOffice).toBeNull();
  });

  it("mentions the Indian company nowhere on the page", () => {
    const whole = JSON.stringify(build("United Arab Emirates").header);
    expect(whole).not.toContain("Private Limited");
    expect(whole).not.toContain("07AAGCT9158R1Z0");
  });

  /* The corporate tax registration is not a VAT registration, and only a
     VAT registration may appear on an invoice as a TRN. No VAT
     certificate exists, so the number appears nowhere. */
  it("never prints the corporate tax number", () => {
    expect(JSON.stringify(build("United Arab Emirates", "invoice")))
      .not.toContain("105122230300001");
  });
});

describe("every other document is untouched", () => {
  it("still issues an Indian document from the Indian company", () => {
    const m = build("India");
    expect(m.header.companyName).toBe("TechZoid Technologies Private Limited");
    expect(m.header.registration.join(" ")).toContain("GSTIN");
    expect(m.header.addressLines.join(" ")).toContain("New Delhi");
  });

  it("still prints the secondary UAE office on the Indian company's paper", () => {
    expect(build("India").header.uaeOffice).not.toBeNull();
  });

  /* The Indian company exports to plenty of places. This change is about
     the UAE entity existing, not about who sells to everyone else. */
  it("leaves an export to Saudi Arabia on the Indian company", () => {
    expect(build("Saudi Arabia").header.companyName)
      .toBe("TechZoid Technologies Private Limited");
  });
});

/* ────────────────────────────────────────────────────────────────────
   THE MASTHEAD IS A PICTURE, AND THE PICTURE NAMES A COMPANY.

   Getting the header text right was not enough, and the rendered proof
   showed it: the supplied masthead and footer are artwork with the
   Indian company's name, its ISO certifications and both its office
   addresses baked into the pixels. The renderer chose that artwork by
   testing whether the company name STARTED WITH "techzoid" — which
   "TECHZOID TECHNOLOGIES - F.Z.E" does. So the UAE company's quotation
   came out under the Indian company's letterhead, and no setting could
   have corrected it, because Settings cannot reach inside a PNG.

   Sharing a brand is not being the same company.
   ──────────────────────────────────────────────────────────────────── */
describe("the supplied artwork belongs to one legal person", () => {
  it("is withheld from the UAE company, whose name would otherwise match", () => {
    expect(build("United Arab Emirates").header.suppliedArtwork).toBe(false);
  });

  it("is still used for the company it depicts", () => {
    expect(build("India").header.suppliedArtwork).toBe(true);
  });

  /* The renderer has to actually consult it. A model that reports the
     right answer to a renderer still deciding for itself is the same
     bug with a test on top of it. */
  it("is what the renderer decides on, not the name's first word", () => {
    const src = readFileSync(
      new URL("../../documents/pdf/render.ts", import.meta.url), "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    /* ASSERTED AS INTENT, NOT AS A LINE OF SOURCE. This pinned the
       exact spelling `const BANDED = m.header.suppliedArtwork`, and
       broke the moment the renderer grew a third band mode — typeset
       bands for an arm — even though what it was protecting was
       untouched. A test that fails on a rename it does not care about
       teaches people to edit tests to make builds go green.

       What matters is unchanged: the decision comes from the MODEL,
       which knows which legal person is selling, and never from
       inspecting the company's name. */
    expect(src).toMatch(/m\.header\.suppliedArtwork/);
    /* The name test may still narrow the artwork path — TechZoid's own
       PNGs are not every tenant's — but it must not be the whole of
       it, which is what sent the UAE company's documents out under
       artwork naming the Indian one. */
    const decision = src.slice(src.indexOf("ARTWORK_BANDS ="), src.indexOf("ARTWORK_BANDS =") + 200);
    expect(decision).toContain("m.header.suppliedArtwork");
  });
});

/* ────────────────────────────────────────────────────────────────────
   WHAT SETTINGS SAVES HAS TO REACH THE PAGE.

   A settings screen that writes somewhere the renderer never reads is
   worse than no screen: somebody fills it in, sees it saved, and sends
   a document that ignored every word of it.
   ──────────────────────────────────────────────────────────────────── */
describe("the UAE company's saved details reach the document", () => {
  const withArm = (uaeArm: Record<string, unknown>) => {
    const doc: any = {
      number: "TZ/QT/2026-27/0353", date: "2026-12-28",
      billName: "Elmar Marine Engineering LLC",
      billCountry: "United Arab Emirates", currency: "AED", taxType: "none",
      items: [{ id: "l1", description: "Autodesk AutoCAD", qty: 1, rate: 1000, gst: 0 }],
    };
    const settings = { ...SETTINGS, uaeArm };
    return buildDocumentModel({
      doc, settings, totals: computeDocument(doc, "Delhi"),
      docType: "quote" as any, template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", account: "50200058982457", ifsc: "HDFC0000331" },
    });
  };

  it("puts the saved UAE email and website on the letterhead", () => {
    const contact = withArm({
      email: "accounts@techzoid.ae", website: "www.techzoid.ae",
    }).header.contactLine;
    expect(contact).toContain("accounts@techzoid.ae");
    expect(contact).toContain("www.techzoid.ae");
    /* The point of entering them: a UAE customer replying should not
       land on the Indian company. */
    expect(contact).not.toContain("techzoidtechnologies.com");
  });

  it("puts a saved TRN on the letterhead once VAT is registered", () => {
    const reg = withArm({
      registration: ["TRN 100123456700003", "Licence No. 42287 · Ajman Free Zone"],
      tax: { kind: "vat", label: "VAT", rate: 5 },
    }).header.registration.join(" ");
    expect(reg).toContain("TRN 100123456700003");
  });

  /* Filling in one box must not wipe the ones taken from the papers. */
  it("keeps the certified details for anything left blank", () => {
    const m = withArm({ email: "accounts@techzoid.ae" });
    expect(m.header.companyName).toBe("TECHZOID TECHNOLOGIES - F.Z.E");
    expect(m.header.registration.join(" ")).toContain("42287");
  });
});

/* ────────────────────────────────────────────────────────────────────
   AND THE ARTWORK, WHICH IS NOT PROOF-READ THE WAY TYPE IS.

   The letterhead TEXT was corrected weeks before this was. The logo
   above it still read "TECHNOLOGIES PRIVATE LIMITED" — in a picture, so
   nobody reading the page as words would catch it, and the document
   named two different companies at once.
   ──────────────────────────────────────────────────────────────────── */
describe("the mark above the letterhead", () => {
  const headerFor = (billCountry: string) => {
    const doc: any = {
      number: "TZ/QT/2026-27/0353", date: "2026-12-28",
      billName: "A Customer", billCountry,
      currency: billCountry === "India" ? "INR" : "AED", taxType: "none",
      items: [{ id: "l1", description: "Software", qty: 1, rate: 1000, gst: 0 }],
    };
    const settings = {
      ...SETTINGS,
      company: {
        ...(SETTINGS as any).company,
        logo: "data:image/png;base64,INDIANMARK", logoW: 500, logoH: 72,
      },
    };
    return buildDocumentModel({
      doc, settings, totals: computeDocument(doc, "Delhi"),
      docType: "quote" as any, template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "Bank", account: "1", ifsc: "X" },
    }).header;
  };

  it("is the UAE company's own on a UAE document", () => {
    const logo = headerFor("United Arab Emirates").logo;
    expect(logo).toBeTruthy();
    expect(logo!.src).not.toContain("INDIANMARK");
  });

  /* The whole point: never borrowed from the group. */
  it("is never the Indian mark on a UAE document", () => {
    expect(headerFor("United Arab Emirates").logo!.src).not.toBe("data:image/png;base64,INDIANMARK");
  });

  it("is still the uploaded one everywhere else", () => {
    expect(headerFor("India").logo!.src).toBe("data:image/png;base64,INDIANMARK");
  });

  /* A wrong aspect ratio stretches the mark, which is a modification of
     it — the one thing the brand rules forbid outright. */
  it("carries its true proportions", () => {
    const logo = headerFor("United Arab Emirates").logo!;
    expect(logo.w).toBeGreaterThan(0);
    expect(logo.h).toBeGreaterThan(0);
    expect(logo.w / logo.h).toBeCloseTo(500 / 138, 1);
  });
});
