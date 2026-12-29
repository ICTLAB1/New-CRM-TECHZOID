import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDocumentModel } from "./model";
import { DEFAULT_DOC_TEMPLATE } from "./template";
import { computeDocument } from "../tax/compute";

/**
 * The UAE quotation in the same format as the Indian one — and the five
 * things that were still the Indian company's on it.
 *
 * EVERY ONE OF THESE WAS FOUND BY LOOKING AT A RENDERED PAGE, not by a
 * failing test. The suite was green with the Indian partner badges, the
 * Indian seal, "For TechZoid Technologies Private Limited", an Indian
 * GST line and the Indian company named as the holder of an AED bank
 * account, all on a document issued by TECHZOID TECHNOLOGIES - F.Z.E.
 * They are written down here so that they cannot come back quietly.
 */

const SETTINGS: Record<string, unknown> = {
  company: {
    name: "TechZoid Technologies Private Limited",
    address: "Pitampura", city: "New Delhi", country: "India",
    gstin: "07AAFCT1234A1Z5", pan: "AAFCT1234A",
    phone: "+91 11 4034 4141", email: "sales@techzoidtechnologies.com",
    stamp: "data:image/png;base64,INDIANSEAL", stampW: 200, stampH: 200,
    logo: "data:image/png;base64,INDIANMARK", logoW: 500, logoH: 72,
  },
};

const build = (billCountry: string) => {
  const doc: any = {
    number: "TZ/QT/2026-27/0357", date: "2026-12-29",
    billName: "Elmar Marine Engineering LLC", billCountry,
    currency: billCountry === "India" ? "INR" : "AED", taxType: "none",
    items: [{ id: "l1", description: "Microsoft 365", qty: 1, rate: 1000, gst: 0 }],
  };
  return buildDocumentModel({
    doc, settings: SETTINGS, totals: computeDocument(doc, "Delhi"),
    docType: "quote" as any, template: DEFAULT_DOC_TEMPLATE,
    bankAccount: {
      name: "Wio Bank PJSC", account: "", iban: "AE07 0331 2345 6789 0123 456",
      swift: "WIOBAEAD", currency: "AED",
    } as any,
  });
};

const uae = () => build("United Arab Emirates");
const india = () => build("India");

describe("the UAE document asks for the same layout", () => {
  /* The format the Indian quotation has: full-width masthead and footer
     bands, the reference card, the orange grand total. Everything
     downstream reads one flag, so this is what buys the whole design. */
  it("gets the banded format, drawn as type", () => {
    expect(uae().header.typesetBands).toBe(true);
  });

  /* The supplied PNGs have the Indian name, the ISO marks and BOTH
     office addresses printed into them. Same layout, different source. */
  it("does not get the supplied artwork", () => {
    expect(uae().header.suppliedArtwork).toBe(false);
  });

  it("leaves the Indian document exactly as it was", () => {
    expect(india().header.suppliedArtwork).toBe(true);
    expect(india().header.typesetBands).toBe(false);
  });
});

describe("the five things that were still the Indian company's", () => {
  /* 1. The undertaking to supply. */
  it("is signed for the company that issued it", () => {
    expect(uae().signature.forLine).toContain("F.Z.E");
    expect(uae().signature.forLine).not.toContain("Private Limited");
  });

  /* 2. The round seal reads "TechZoid Technologies Private Limited" and
        "New Delhi - 110034, India" around its rim — a different legal
        person's seal on this company's signature. A signature with no
        seal is ordinary; one under the wrong seal is not. */
  it("carries no seal rather than the Indian one", () => {
    expect(uae().signature.stamp).toBeNull();
    expect(india().signature.stamp).not.toBeNull();
  });

  /* 3. "GST (zero-rated export)" describes a shipment leaving India
        under Indian GST law. Nothing leaves India when the Ajman
        company sells to Dubai. */
  it("does not name Indian GST on a sale between two UAE parties", () => {
    const labels = uae().money.rows.map((r: any) => r.label).join(" | ");
    expect(labels).not.toMatch(/GST/i);
    expect(labels).not.toMatch(/export/i);
  });

  it("still says zero-rated export on a real Indian export", () => {
    const labels = build("United States").money.rows.map((r: any) => r.label).join(" | ");
    expect(labels).toMatch(/zero-rated export/i);
  });

  /* 4. The payment instruction is the one line on the page a bank
        actually checks. */
  it("names the issuer as the account holder, not the group", () => {
    expect(uae().money.bank).not.toBeNull();
    const bank = JSON.stringify(uae().money.bank);
    expect(bank).toContain("F.Z.E");
    expect(bank).not.toContain("Private Limited");
  });

  /* 5. The wordmark, which reads "PRIVATE LIMITED" in the artwork. */
  it("carries its own mark", () => {
    expect(uae().header.logo!.src).not.toContain("INDIANMARK");
    expect(india().header.logo!.src).toContain("INDIANMARK");
  });
});

/* ── THE BADGES, AND THE ONE THAT DOES NOT TRAVEL ───────────────────
   The vendor authorisations — Microsoft Solutions Partner, Adobe
   Certified Reseller, Autodesk Authorized Reseller and the rest — were
   held off the UAE document until it was confirmed who holds them,
   because a partner badge printed for a company that was never granted
   it misrepresents the seller to the customer and to the vendor. They
   are held at group level, so they print on both.

   GeM is not one of them. It is not a vendor authorisation at all: it
   says the Indian government admitted the company to the Government
   e-Marketplace, a register of suppliers to Indian public buyers. An
   Ajman free-zone company cannot hold it and a UAE customer has no use
   for it. That distinction is the whole of this block, and it is the
   kind that gets flattened by someone tidying up a conditional. */
describe("the marks at the foot of the page", () => {
  const render = readFileSync(
    new URL("../../documents/pdf/render.ts", import.meta.url), "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");

  it("prints the vendor badges wherever there are bands", () => {
    const calls = [...render.matchAll(
      /^.*drawStrips(?:Banded|OnFirstPage)\(\{?[^)]*\)\s*;.*$/gm,
    )].map((mm) => mm[0]);
    expect(calls.length).toBe(2);
    /* Not ARTWORK_BANDS: that was the hold, and the hold is lifted. */
    for (const c of calls) expect(c).toMatch(/\bBANDED\b/);
    for (const c of calls) expect(c).not.toContain("ARTWORK_BANDS");
  });

  it("keeps the GeM strip on the artwork document only", () => {
    /* Both the height it reserves and the band it draws have to be
       conditional. Reserving the height without drawing the strip
       leaves a 13mm hole; drawing it without reserving overlaps the
       footer. */
    const gem = render.slice(render.indexOf("function drawStripsBanded"));
    const body = gem.slice(0, gem.indexOf("\n  }"));
    expect(body).toMatch(/const gem = ARTWORK_BANDS \? bandH\(DOC_GEM\) : 0/);
    expect(body).toMatch(/if \(gem\) drawBand\(DOC_GEM/);
  });
});

/* ── THE INVOICE AND THE PROFORMA, IN THE SAME FORMAT ───────────────
   The format follows the arm, not the document type, so these three
   inherit the bands, the wordmark, the signature, the bank holder and
   the absent seal for free — covered above on the quotation.

   WHAT DID NOT COME FOR FREE is what the invoice CALLS ITSELF. "Tax
   Invoice" is not a style of wording; it is a document a tax-registered
   supplier issues, and in the UAE it must carry the supplier's TRN. The
   F.Z.E's tax kind is "none" until somebody confirms a VAT registration
   and enters its TRN — so the invoice charged nothing, printed no TRN,
   showed "Tax  Nil" in its own summary, and headed itself TAX INVOICE.

   To a customer's accounts department that heading means VAT they can
   reclaim. There is none, the document cannot support the claim, and
   the claim is theirs to answer for. */

const mkDoc = (docType: "invoice" | "proforma", arm?: Record<string, unknown>) => {
  const doc: any = {
    number: "TZ/IN/2026-27/0357", date: "2026-12-29",
    billName: "Elmar Marine Engineering LLC",
    billCountry: "United Arab Emirates", currency: "AED", taxType: "none",
    items: [{ id: "l1", description: "Microsoft 365", qty: 1, rate: 1000, gst: 0 }],
  };
  return buildDocumentModel({
    doc, settings: { ...SETTINGS, uaeArm: arm }, totals: computeDocument(doc, "Delhi"),
    docType: docType as any, template: DEFAULT_DOC_TEMPLATE,
    bankAccount: { name: "Wio Bank PJSC", account: "", iban: "AE07", swift: "W", currency: "AED" } as any,
  });
};

/* A registration the arm does not have today. If this is ever entered
   in Settings → UAE company, the heading has to follow it — which is
   what makes the rule a rule rather than "the UAE never says tax". */
const REGISTERED = {
  tax: { kind: "vat", label: "VAT", rate: 5 },
  registration: ["TRN 100123456700003"],
};

describe("what the UAE invoice calls itself", () => {
  it("is a plain INVOICE while the issuer is not registered to charge tax", () => {
    expect(mkDoc("invoice").title).toBe("INVOICE");
  });

  it("becomes a TAX INVOICE the moment a VAT registration is entered", () => {
    expect(mkDoc("invoice", REGISTERED).title).toBe("TAX INVOICE");
  });

  it("leaves the GST-registered Indian company saying TAX INVOICE", () => {
    const doc: any = {
      number: "N", date: "2026-12-29", billName: "X", billCountry: "India",
      currency: "INR", taxType: "none",
      items: [{ id: "l1", description: "a", qty: 1, rate: 100, gst: 0 }],
    };
    const m = buildDocumentModel({
      doc, settings: SETTINGS, totals: computeDocument(doc, "Delhi"),
      docType: "invoice" as any, template: DEFAULT_DOC_TEMPLATE, bankAccount: {} as any,
    });
    expect(m.title).toBe("TAX INVOICE");
  });

  /* The heading is not the only place the claim is made. */
  it("says so in the details heading and the closing line too", () => {
    const plain = mkDoc("invoice");
    expect(JSON.stringify(plain.details)).not.toContain("TAX INVOICE");
    expect(plain.footer.closing).toContain("computer generated invoice");
    expect(plain.footer.closing).not.toContain("tax invoice");
    expect(mkDoc("invoice", REGISTERED).footer.closing).toContain("computer generated tax invoice");
  });

  /* THE TEMPLATE DEFAULT IS NOT A CUSTOMISATION. It carries the same
     "not a Tax Invoice" wording, so reading it first — as the obvious
     `L.closingProforma || …` does — kept the wrong line on every UAE
     proforma while the heading beside it had already been fixed. */
  it("does not let the shipped proforma default smuggle the claim back", () => {
    expect(mkDoc("proforma").footer.closing).toBe(
      "This is a Proforma Invoice and not the final invoice.",
    );
    expect(mkDoc("proforma", REGISTERED).footer.closing).toBe(
      "This is a Proforma Invoice and not a Tax Invoice.",
    );
  });

  it("still prefers a line a tenant actually typed", () => {
    const doc: any = {
      number: "N", date: "2026-12-29", billName: "X",
      billCountry: "United Arab Emirates", currency: "AED", taxType: "none",
      items: [{ id: "l1", description: "a", qty: 1, rate: 100, gst: 0 }],
    };
    const m = buildDocumentModel({
      doc, settings: SETTINGS, totals: computeDocument(doc, "Delhi"),
      docType: "proforma" as any,
      template: {
        ...DEFAULT_DOC_TEMPLATE,
        labels: { ...DEFAULT_DOC_TEMPLATE.labels, closingProforma: "Our own words." },
      },
      bankAccount: {} as any,
    });
    expect(m.footer.closing).toBe("Our own words.");
  });
});

describe("the invoice and the proforma get the quotation's format", () => {
  for (const t of ["invoice", "proforma"] as const) {
    it(`${t}: bands, own wordmark, own signature, no Indian seal`, () => {
      const m = mkDoc(t);
      expect(m.header.typesetBands).toBe(true);
      expect(m.header.suppliedArtwork).toBe(false);
      expect(m.header.logo!.src).not.toContain("INDIANMARK");
      expect(m.signature.forLine).toContain("F.Z.E");
      expect(m.signature.stamp).toBeNull();
      expect(m.money.rows.map((r: any) => r.label).join(" | ")).not.toMatch(/GST/i);
    });
  }
});
