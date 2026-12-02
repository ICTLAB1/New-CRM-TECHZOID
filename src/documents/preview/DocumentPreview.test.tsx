import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocumentPreview } from "./DocumentPreview";
import { buildDocumentModel, STRIP_TITLES } from "../../domain/documents/model";
import { DEFAULT_DOC_TEMPLATE } from "../../domain/documents/template";
import { DOMESTIC_TERMS } from "../../domain/documents/terms";
import { computeDocument } from "../../domain/tax/compute";
import { BRAND_LOGOS } from "../../app/demoData";

/**
 * THE DRIFT GUARD.
 *
 * v1's preview and PDF were built from different code. They drifted, and it
 * took a byte-level comparison of a generated file to notice. Both renderers
 * now read one DocumentModel, and this asserts the preview actually shows
 * every value that model carries — so a figure the PDF prints cannot quietly
 * go missing on screen, or vice versa.
 *
 * Rendered with renderToStaticMarkup: no DOM needed, and it is the markup
 * that matters, not the browser's layout of it.
 */

const SETTINGS = {
  company: {
    name: "TechZoid Technologies Private Limited",
    address: "407 Pearl Business Park", city: "New Delhi", state: "Delhi", pincode: "110034",
    gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R", cin: "U72900DL2016PTC302635",
    phone: "+91 97114 92098", email: "sales@techzoidtechnologies.com", website: "www.techzoidtechnologies.com",
  },
  partnerDesignations: [{ label: "Microsoft Solutions Partner" }],
  brandingLogos: [{ label: "HP" }],
  certLogos: [{ label: "ISO 9001:2015", caption: "Quality Management System" }],
};

const DOC = {
  number: "TZ/QT/2627/0001",
  date: "2026-08-24", validUntil: "2026-09-23",
  referenceNo: "PO/ABC/2425/078", enquiryRef: "ENQ-150826-01", customerCode: "CUST-000123",
  preparedBy: "Abhinav / Sales Team",
  paymentTerms: "50% advance", deliveryTerms: "Ex Works",
  billName: "ABC Private Limited", billAddress: "123 Business Park\nSector 62, Noida",
  billState: "Uttar Pradesh", billCountry: "India", billGstin: "09AABCA1234A1Z5",
  billContact: "Mr. Rajesh Sharma", billEmail: "purchase@abcpl.com", billPhone: "+91 98765 43210",
  taxType: "gst", currency: "INR", roundOff: true,
  terms: [...DOMESTIC_TERMS],
  items: [
    { id: "1", desc: "Microsoft 365 Business Premium", brand: "Microsoft", sku: "CFQ7TTC0LH1Y", qty: 25, unit: "User", rate: 18900, disc: 25, gst: 18 },
    { id: "2", desc: "HP EliteBook 840 G11", brand: "HP", sku: "9G0K8PT", qty: 10, unit: "Nos.", rate: 112500, disc: 10, gst: 18 },
  ],
};

type Kind = "quotation" | "proforma" | "invoice" | "purchase_order";

function build(docOverrides = {}, docType: Kind = "quotation") {
  const doc = { ...DOC, ...docOverrides };
  const totals = computeDocument(doc, "Delhi");
  const model = buildDocumentModel({
    doc, settings: SETTINGS, totals, docType,
    template: DEFAULT_DOC_TEMPLATE,
    bankAccount: { name: "HDFC Bank Ltd", account: "50200045678901", ifsc: "HDFC0000123" },
  });
  const html = renderToStaticMarkup(<DocumentPreview model={model} rows={totals.rows} />);
  /* Decode entities and strip tags: we are checking what a reader sees. */
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/\s+/g, " ");
  return { model, totals, html, text };
}

describe("the preview shows everything the model carries", () => {
  const { model, text, html } = build();

  it("prints every header meta value", () => {
    for (const [label, value] of model.header.meta) {
      expect(text, label).toContain(label);
      expect(text, `${label} = ${value}`).toContain(value);
    }
  });

  it("prints every detail row", () => {
    for (const [label, value] of model.details) {
      expect(text, label).toContain(label);
      expect(text, `${label} = ${value}`).toContain(value);
    }
  });

  it("prints every reference cell", () => {
    for (const cell of model.references) {
      expect(text, cell.label).toContain(cell.label.toUpperCase());
      expect(text, cell.value).toContain(cell.value);
    }
  });

  it("prints every party row", () => {
    for (const party of model.parties) {
      expect(text, party.heading).toContain(party.heading);
      expect(text).toContain(party.name);
      for (const [label, value] of party.rows) {
        expect(text, `${party.heading}/${label}`).toContain(value);
      }
    }
  });

  it("prints every summary line and the grand total", () => {
    for (const row of model.money.rows) {
      expect(text, row.label).toContain(row.label);
      expect(text, row.value).toContain(row.value);
    }
    expect(text).toContain(model.money.grandValue);
    expect(text).toContain(model.money.grandLabel.toUpperCase());
  });

  it("prints the amount in words", () => {
    expect(text).toContain(model.money.amountInWords);
  });

  it("prints every term, in full", () => {
    for (const term of model.money.terms) {
      expect(text, term.slice(0, 40)).toContain(term);
    }
  });

  it("prints the header registration and the closing line", () => {
    // Company registration details moved to the header banner in the
    // redesign — the footer keeps only the closing line and page number.
    for (const value of model.header.registration) {
      expect(text, value).toContain(value);
    }
    expect(text).toContain(model.footer.closing);
  });

  it("prints every strip slot", () => {
    // Certifications print as plain text — name and licence number, no
    // caption/scope line — since the approved reference drops it.
    for (const slot of [...model.strips.designations, ...model.strips.partners]) {
      expect(text, slot.text).toContain(slot.text);
      if (slot.caption) expect(text, slot.caption).toContain(slot.caption);
    }
    /* A certification now prints as its supplied MARK, and the mark itself
       carries the standard's name. So the label reaches a reader through the
       image's alt text rather than as a separate line — which is where it
       belongs, and what a screen reader announces. The guard checks both
       routes rather than insisting on the one that used to be true. */
    for (const slot of model.strips.certifications) {
      const shown = text.includes(slot.text) || html.includes(`alt="${slot.text}"`);
      expect(shown, `${slot.text} reaches the reader`).toBe(true);
      if (slot.certNo) expect(text, slot.certNo).toContain(slot.certNo);
    }
  });
});

describe("the items table matches the shared column definition", () => {
  const { model, totals, text } = build();

  it("renders every column header", () => {
    for (const col of model.items.columns) {
      /* Headers carry a newline before the currency; check both halves. */
      for (const part of col.head.split("\n")) {
        if (part) expect(text, part).toContain(part);
      }
    }
  });

  it("renders every cell exactly as the column getter formats it", () => {
    // The PDF calls the same getters. If a figure is formatted differently
    // on screen, one of them stopped using the shared definition.
    totals.rows.forEach((row, i) => {
      for (const col of model.items.columns) {
        const value = col.get(row, i);
        if (value) expect(text, `${col.key} row ${i}`).toContain(value);
      }
    });
  });

  it("sizes its columns from the same millimetre widths the PDF uses", () => {
    const { html, model: m } = build();
    for (const col of m.items.columns) {
      expect(html, col.key).toContain(`width:${(col.w / 184) * 100}%`);
    }
  });

  it("allots the whole table width, with nothing left over", () => {
    const total = model.items.columns.reduce((a, c) => a + c.w, 0);
    expect(total).toBeCloseTo(184, 6);
  });
});

describe("document variants", () => {
  it("renders a proforma with its bank block and no terms column", () => {
    const { text } = build({ advancePercent: 50 }, "proforma");
    expect(text).toContain("PROFORMA INVOICE");
    expect(text).toContain("HDFC Bank Ltd");
    expect(text).toContain("Advance (50%)");
  });

  it("shows a proforma's terms and payment notes below the money block", () => {
    /* Not in the terms column — the bank details have that — but on the
       page, under their own headings. The preview and the PDF read the
       same model.notes, so a preview promising terms the file does not
       carry is the one thing this cannot do. */
    const { text } = build({}, "proforma");
    expect(text).toContain("TERMS & CONDITIONS");
    expect(text).toContain(DOMESTIC_TERMS[0]!.replace("{company}", "TechZoid Technologies Private Limited"));
    expect(text).toContain("Kindly make the payment as per the bank details mentioned.");
  });

  it("renders an export with its zero-rating named, not with silence", () => {
    // CHANGED DELIBERATELY. This asserted that an exempt export printed NO
    // tax row at all, which is what it did -- and that was the defect: with
    // nothing between Taxable Value and the total, a reader could not tell
    // tax that was nil on purpose from tax somebody forgot. An export from
    // India is zero-rated under the IGST Act, and the document now says so.
    const { model, text } = build({ taxType: "none", currency: "AED", billCountry: "United Arab Emirates", billGstin: "" });
    expect(model.money.rows.map((r) => r.label))
      .toEqual(["Subtotal", "Total Discount", "Taxable Value", "GST (zero-rated export)", "Round Off"]);
    expect(text).toContain("(AED)");
    // Still no GST CHARGED -- the figures are unchanged, only the wording.
    expect(text).not.toContain("CGST");
    expect(model.money.rows.find((r) => r.label.startsWith("GST"))!.value).toBe("Nil");
  });

  it("survives a legacy document with almost nothing on it", () => {
    const doc = { number: "TZ/QT/2425/0009", items: [{ id: "1", desc: "Thing", qty: 1, rate: 100 }] };
    const totals = computeDocument(doc, "Delhi");
    const model = buildDocumentModel({
      doc, settings: SETTINGS, totals, docType: "quotation", template: DEFAULT_DOC_TEMPLATE,
    });
    const html = renderToStaticMarkup(<DocumentPreview model={model} rows={totals.rows} />);
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("NaN");
  });
});

describe("the bank details, printed once", () => {
  /**
   * THE BUG THIS EXISTS FOR, and the drift guard above did not catch it:
   * the PDF and the preview each decided for themselves where the bank
   * block goes, from different conditions. When a quotation's terms moved
   * to their own annexure page, the PDF printed the bank details once and
   * the preview printed them twice — on every quotation anybody looked at
   * before sending it.
   *
   * The decision is now one field on the model, model.money.bankBelow,
   * and this counts what a reader actually sees.
   */
  const headings = (text: string, heading: string) => text.split(heading).length - 1;

  for (const kind of ["quotation", "proforma", "invoice", "purchase_order"] as const) {
    it(`prints one bank block on a ${kind.replace("_", " ")}`, () => {
      const { model, text } = build({}, kind);
      if (!model.money.bank) return;
      expect(headings(text, model.money.bank.heading), kind).toBe(1);
      expect(headings(text, "50200045678901"), kind).toBe(1);
    });
  }

  it("puts it in the column when the terms are elsewhere, and below when they are not", () => {
    /* A quotation's terms are on the annexure page and a proforma's are
       under the totals, so both leave the column free. An invoice keeps
       its terms there, so its bank block goes below. */
    expect(build({}, "quotation").model.money.bankBelow).toBe(false);
    expect(build({}, "proforma").model.money.bankBelow).toBe(false);
    expect(build({}, "invoice").model.money.bankBelow).toBe(true);
  });
});

describe("the strip headings", () => {
  const { html } = build();

  it("prints the shared titles, so the PDF and the preview cannot drift", () => {
    for (const title of Object.values(STRIP_TITLES)) {
      expect(html, title).toContain(title);
    }
  });

  it("never calls an accreditation and a brand the same thing", () => {
    // Both headings once read "technology partner", which flattened two
    // different relationships: Microsoft Solutions Partner and Adobe
    // Certified Reseller are accreditations this company HOLDS; Cisco, HP
    // and Acer are brands it SELLS. Claiming a partner relationship that was
    // never granted is a false statement on a document that binds.
    expect(STRIP_TITLES.designations).not.toBe(STRIP_TITLES.partners);
    expect(STRIP_TITLES.partners.toUpperCase()).not.toContain("PARTNER");
  });
});

/**
 * THE BRAND LOGO ON AN ITEM ROW.
 *
 * These are other companies' trademarks on a document a customer reads, so
 * the cases that matter most are the ones that draw NOTHING. A missing
 * logo is a row that prints its text, which is what the document did
 * before logos existed; a wrong one is TechZoid putting one company's mark
 * against another's product.
 */
describe("brand logos on the items table", () => {
  const withBrands = (items: { id: string; desc: string; brand: string }[]) => {
    const doc = {
      ...DOC,
      items: items.map((i) => ({
        ...i, sku: i.id, qty: 1, unit: "Nos.", rate: 1000, disc: 0, gst: 18,
      })),
    };
    const totals = computeDocument(doc, "Delhi");
    const model = buildDocumentModel({
      doc, settings: SETTINGS, totals, docType: "quotation" as const,
      template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", account: "50200045678901", ifsc: "HDFC0000123" },
    });
    return renderToStaticMarkup(
      <DocumentPreview model={model} rows={totals.rows} brandLogos={BRAND_LOGOS} />,
    );
  };

  /** The alt text of every brand logo drawn, in row order. */
  const drawn = (html: string): string[] =>
    [...html.matchAll(/<img[^>]*class="doc-brand-logo"[^>]*alt="([^"]*)"/g)].map((m) => m[1]!);

  it("DRAWS A LOGO FOR A BRAND NAMED INSIDE A PRODUCT NAME", () => {
    /* The complaint this came from: an HP row showed its logo and a
       Microsoft row showed the words, because the lookup was exact and
       nobody types a brand column the same way twice. */
    const html = withBrands([
      { id: "1", desc: "Microsoft 365 Business Premium", brand: "Microsoft 365" },
      { id: "2", desc: "Adobe Acrobat Pro", brand: "Adobe Acrobat" },
      { id: "3", desc: "AutoCAD LT", brand: "Autodesk" },
      { id: "4", desc: "HP EliteBook", brand: "Hewlett-Packard" },
    ]);
    expect(drawn(html)).toEqual(["Microsoft 365", "Adobe Acrobat", "Autodesk", "Hewlett-Packard"]);
  });

  it("PRINTS THE WORDS, NOT A LOGO, FOR A BRAND NOBODY SUPPLIED ARTWORK FOR", () => {
    const html = withBrands([{ id: "1", desc: "ThinkPad X1", brand: "Lenovo" }]);
    expect(drawn(html)).toEqual([]);
    expect(html).toContain("Lenovo");
  });

  it("DOES NOT PUT HP'S LOGO ON AN HPE LINE", () => {
    /* Separate companies since 2015, and the shared first word is exactly
       what makes it easy to get wrong. */
    const html = withBrands([{ id: "1", desc: "ProLiant DL380", brand: "HPE ProLiant" }]);
    expect(drawn(html)).toEqual([]);
    expect(html).toContain("HPE ProLiant");
  });

  it("draws nothing when one cell names two brands", () => {
    const html = withBrands([{ id: "1", desc: "Bundle", brand: "Adobe for Microsoft 365" }]);
    expect(drawn(html)).toEqual([]);
  });

  it("keeps the brand text as the logo's alt, so it survives pictures-off", () => {
    /* A printed quotation read in a mail client with images blocked still
       has to say which brand the line is. */
    const html = withBrands([{ id: "1", desc: "Catalyst 9200", brand: "Cisco Systems" }]);
    expect(drawn(html)).toEqual(["Cisco Systems"]);
  });
});

/**
 * WHAT A NON-TAXABLE DOCUMENT SAYS ABOUT TAX.
 *
 * It used to say nothing at all: with `taxType: "none"` the totals block
 * emitted no tax row, so Taxable Value sat next to Grand Total and a
 * reader could not tell nil-on-purpose from forgotten.
 */
describe("the tax line on a document that carries no tax", () => {
  const totals = (over = {}) => {
    const doc = { ...DOC, taxType: "none", ...over };
    const t = computeDocument(doc, "Delhi");
    const model = buildDocumentModel({
      doc, settings: SETTINGS, totals: t, docType: "quotation" as const,
      template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", account: "50200045678901", ifsc: "HDFC0000123" },
    });
    return model.money.rows.map((r) => `${r.label}=${r.value}`);
  };

  it("NAMES THE ZERO-RATING on an export, instead of printing nothing", () => {
    expect(totals({ billCountry: "United States", currency: "USD" }))
      .toContain("GST (zero-rated export)=Nil");
  });

  it("DOES NOT CLAIM AN EXPORT on a domestic non-taxable document", () => {
    /* `taxType: "none"` covers every reason a document carries no tax.
       Announcing an export from India that is not happening would be a
       false statement on a document that binds. */
    const rows = totals({ billCountry: "India" });
    expect(rows).toContain("Tax=Nil");
    expect(rows.join(" ")).not.toContain("export");
  });

  it("still prints the GST rows on a taxable document", () => {
    const t = computeDocument(DOC, "Delhi");
    const model = buildDocumentModel({
      doc: DOC, settings: SETTINGS, totals: t, docType: "quotation" as const,
      template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", account: "50200045678901", ifsc: "HDFC0000123" },
    });
    const labels = model.money.rows.map((r) => r.label).join(" ");
    expect(labels).toMatch(/GST @|IGST @|CGST @/);
    expect(labels).not.toContain("Nil");
  });
});
