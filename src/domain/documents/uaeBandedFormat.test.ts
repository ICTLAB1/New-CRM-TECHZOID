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

/* ── AND THE BADGES, WHICH ARE A CLAIM ABOUT WHO HOLDS WHAT ─────────
   Microsoft Solutions Partner, Adobe Certified Reseller, Autodesk
   Authorized Reseller — and a card saying the company is on GeM, the
   Indian government marketplace, which an Ajman free-zone company is
   not on at all. Whether any of those authorisations extends to the
   F.Z.E is a fact this system does not hold, and a partner badge
   printed for a company that was never granted it misrepresents the
   seller to the customer and to the vendor. */
describe("the partner badges", () => {
  const render = readFileSync(
    new URL("../../documents/pdf/render.ts", import.meta.url), "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");

  it("are drawn only where the artwork is", () => {
    const calls = render.match(/drawStrips(?:Banded|OnFirstPage)\(/g) ?? [];
    /* Two definitions and two calls. BOTH calls must be guarded: the
       foot-of-page one was, the first-page one was not, and the render
       showed six vendor badges under an F.Z.E quotation. */
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const m of render.matchAll(/^.*drawStrips(?:Banded|OnFirstPage)\(\{?[^)]*\)\s*;.*$/gm)) {
      expect(m[0]).toContain("ARTWORK_BANDS");
    }
  });
});
