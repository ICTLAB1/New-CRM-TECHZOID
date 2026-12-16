import { describe, expect, it } from "vitest";
import { buildDocumentModel, packLogoRows, pctLabel, rowWidth, type DocType, type LogoCell } from "./model";
import { DEFAULT_DOC_TEMPLATE, normalizeDocTemplate } from "./template";
import { computeDocument } from "../tax/compute";

const SETTINGS = {
  company: {
    name: "TechZoid Technologies Private Limited",
    address: "Pitampura", city: "New Delhi", state: "Delhi", pincode: "110034",
    gstin: "07AAXXXXXXXXXZX", pan: "AAXXXXXXXX", cin: "U72900DL2015PTC000000",
    email: "sales@techzoidtechnologies.com", website: "www.techzoidtechnologies.com",
    phone: "",
  },
  signatoryName: "Abhinav Jain",
  signatoryDesignation: "Managing Director",
};

const DOC = {
  number: "TZ/QT/2526/0001",
  date: "2026-04-10",
  validUntil: "2026-04-25",
  billName: "Acme Industries Pvt Ltd",
  billAddress: "12 Industrial Area",
  billState: "Delhi",
  billGstin: "07AAPFU0939F1ZV",
  items: [{ id: "1", desc: "Microsoft 365 E3", qty: 10, rate: 2400, disc: 0, gst: 18 }],
  taxType: "gst",
  currency: "INR",
  terms: ["Payment 100% advance.", "Delivery in 3 working days."],
};

const build = (docOverrides = {}, docType: DocType = "quotation", settingsOverrides = {}, bank = {}) => {
  const doc = { ...DOC, ...docOverrides };
  const totals = computeDocument(doc, "Delhi");
  return buildDocumentModel({
    doc,
    settings: { ...SETTINGS, ...settingsOverrides },
    totals,
    docType,
    template: DEFAULT_DOC_TEMPLATE,
    bankAccount: bank,
  });
};

describe("header meta", () => {
  it("reads the document's currency on a quotation", () => {
    // v1 hardcoded "Currency: INR" in the quotation header while the proforma
    // read the document — an export quote said INR on its face.
    const m = build({ currency: "AED" });
    expect(m.header.meta).toContainEqual(["Currency", "AED"]);
  });

  it("reads the document's currency on a proforma too", () => {
    const m = build({ currency: "USD" }, "proforma");
    expect(m.header.meta).toContainEqual(["Currency", "USD"]);
  });

  it("titles each document type", () => {
    expect(build().title).toBe("QUOTATION");
    expect(build({}, "proforma").title).toBe("PROFORMA INVOICE");
  });

  it("builds the registration bar from what is configured", () => {
    expect(build().header.registration).toEqual([
      "GSTIN 07AAXXXXXXXXXZX",
      "PAN AAXXXXXXXX",
      "CIN U72900DL2015PTC000000",
    ]);
  });

  it("omits a blank phone rather than printing an empty contact line", () => {
    // A blank or punctuation-only phone must not survive as a leading " · "
    // or a bare "-" among the real contact details.
    expect(build().header.contactLine).not.toMatch(/^\s*·/);
    expect(build({}, "quotation", { company: { ...SETTINGS.company, phone: "-" } }).header.contactLine)
      .not.toContain("-");
  });
});

describe("totals", () => {
  it("splits CGST and SGST within the seller's state", () => {
    const m = build();
    expect(m.money.rows.map((r) => r.label)).toContain("CGST @ 9%");
    expect(m.money.rows.map((r) => r.label)).toContain("SGST @ 9%");
  });

  it("uses IGST across states", () => {
    const m = build({ billState: "Maharashtra" });
    expect(m.money.rows.map((r) => r.label)).toContain("IGST @ 18%");
    expect(m.money.rows.map((r) => r.label)).not.toContain("CGST @ 9%");
  });

  it("says a non-taxable document is nil, rather than printing nothing", () => {
    // CHANGED DELIBERATELY. This pinned "no tax row at all", which left
    // Taxable Value sitting next to the grand total with no way to tell
    // nil-on-purpose from forgotten. The figures are untouched -- only the
    // wording -- and the grand total below proves it.
    const m = build({ taxType: "none" });
    expect(m.money.rows.map((r) => r.label)).toEqual(["Subtotal", "Total Discount", "Taxable Value", "Tax"]);
    expect(m.money.rows.at(-1)!.value).toBe("Nil");
    expect(m.money.grandValue).toBe("Rs. 24,000.00");
  });

  it("calls it a zero-rated export only when the customer is abroad", () => {
    // The default fixture bills to India, so the row above reads "Tax".
    // An export earns the wording that matches INTERNATIONAL_TERMS, and a
    // domestic document must never claim one.
    const m = build({ taxType: "none", billCountry: "United States" });
    expect(m.money.rows.map((r) => r.label)).toContain("GST (zero-rated export)");
  });

  it("shows only the tax rows that apply — never a zero IGST beside CGST", () => {
    // The reference image prints all three with zeros; the written spec says
    // per tax mode, and printing a zero line invites the reader to wonder
    // what it is for.
    expect(build().money.rows.map((r) => r.label)).not.toContain("IGST @ 18%");
    expect(build({ billState: "Maharashtra" }).money.rows.map((r) => r.label)).not.toContain("CGST @ 9%");
  });

  it("names the regime for VAT and Sales Tax", () => {
    expect(build({ taxType: "vat" }).money.rows.map((r) => r.label)).toContain("VAT @ 18%");
    expect(build({ taxType: "sales_tax" }).money.rows.map((r) => r.label)).toContain("Sales Tax @ 18%");
  });

  it("adds a round-off row only when round-off is on", () => {
    expect(build().money.rows.map((r) => r.label)).not.toContain("Round Off");
    expect(build({ roundOff: true }).money.rows.map((r) => r.label)).toContain("Round Off");
  });

  it("formats every figure in the document's currency, PDF-safe", () => {
    const m = build({ currency: "PKR" });
    expect(m.money.grandValue.startsWith("PKR ")).toBe(true);
    for (const r of m.money.rows) {
      expect([...r.value].every((ch) => (ch.codePointAt(0) ?? 0) <= 0xff)).toBe(true);
    }
  });
});

describe("grand total label", () => {
  it("uses the configured label when it is not currency-specific", () => {
    expect(build().money.grandLabel).toBe("Grand Total");
  });

  it("drops a stale '(INR)' label when the document is in another currency", () => {
    const template = normalizeDocTemplate({
      labels: { ...DEFAULT_DOC_TEMPLATE.labels, grandTotalLabel: "Grand Total (INR)" },
    });
    const doc = { ...DOC, currency: "USD" };
    const m = buildDocumentModel({
      doc, settings: SETTINGS, totals: computeDocument(doc, "Delhi"),
      docType: "quotation", template,
    });
    expect(m.money.grandLabel).toBe("Grand Total (USD)");
  });

  it("keeps an '(INR)' label when the document really is in INR", () => {
    const template = normalizeDocTemplate({
      labels: { ...DEFAULT_DOC_TEMPLATE.labels, grandTotalLabel: "Grand Total (INR)" },
    });
    const m = buildDocumentModel({
      doc: DOC, settings: SETTINGS, totals: computeDocument(DOC, "Delhi"),
      docType: "quotation", template,
    });
    expect(m.money.grandLabel).toBe("Grand Total (INR)");
  });
});

describe("amount in words", () => {
  it("follows the document's currency", () => {
    expect(build().money.amountInWords).toContain("Rupees");
    expect(build({ currency: "USD" }).money.amountInWords).toContain("US Dollar");
  });

  it("can be switched off", () => {
    const template = normalizeDocTemplate({ sections: { amountInWords: false } });
    const m = buildDocumentModel({
      doc: DOC, settings: SETTINGS, totals: computeDocument(DOC, "Delhi"),
      docType: "quotation", template,
    });
    expect(m.money.amountInWords).toBeNull();
  });
});

describe("proforma specifics", () => {
  it("shows an advance row only for a part advance", () => {
    expect(build({ advancePercent: 50 }, "proforma").money.advance).toMatchObject({ label: "Advance (50%)" });
    expect(build({ advancePercent: 100 }, "proforma").money.advance).toBeNull();
    expect(build({ advancePercent: 0 }, "proforma").money.advance).toBeNull();
  });

  it("carries bank details on a proforma and on a quotation", () => {
    // The approved reference prints bank details on a quotation too, in its
    // own block below the HSN/SAC summary — not only on a proforma.
    const bank = { name: "HDFC Bank", account: "50200012345678", ifsc: "HDFC0001234" };
    expect(build({}, "proforma", {}, bank).money.bank?.rows).toContainEqual(["Bank Name", "HDFC Bank"]);
    expect(build({}, "quotation", {}, bank).money.bank?.rows).toContainEqual(["Bank Name", "HDFC Bank"]);
  });

  it("moves a proforma's terms out of the money column into their own block", () => {
    /* The column is given over to the bank details, which is what a
       proforma exists to carry. The terms are not dropped: they print
       below, under their own heading. Whether anything DRAWS that block is
       a question only the PDF can answer — see documents/pdf/render.test.ts,
       which exists because for months nothing did. */
    const m = build({}, "proforma");
    expect(m.money.terms).toEqual([]);

    const headings = m.notes.map((b) => b.heading);
    expect(headings).toContain("NOTES");
    expect(headings).toContain("TERMS & CONDITIONS");

    const terms = m.notes.find((b) => b.heading === "TERMS & CONDITIONS");
    expect(terms?.lines).toHaveLength(2);
    expect(m.notes.find((b) => b.heading === "NOTES")?.lines[0])
      .toContain("Kindly make the payment");
  });

  it("leaves a tax invoice its terms in the money column", () => {
    /* It keeps the column, which is where terms have always been and where
       there is room. A quotation's and a purchase order's move onto an
       annexure; a proforma's move below the block. */
    expect(build({}, "invoice").money.terms).toHaveLength(2);
    expect(build({}, "invoice").notes).toEqual([]);
    expect(build({}, "invoice").termsPage).toBe(null);
  });

  it("moves a quotation's terms onto its own page, and prints them nowhere else", () => {
    const q = build();
    expect(q.money.terms).toEqual([]);
    expect(q.termsPage?.clauses).toHaveLength(2);
    expect(q.termsPage?.acceptance?.heading).toBe("ACCEPTANCE OF QUOTATION");

    /* The ONLY thing left on the face of the document is the Microsoft
       price revision, which the fixture's "Microsoft 365 E3" line brings
       with it and which is deliberately not on the annexure alone — see
       priceNotice.ts. Dated after the increase, nothing is left at all. */
    expect(q.notes.map((b) => b.heading)).toEqual(["IMPORTANT: MICROSOFT PRICE REVISION"]);
    expect(build({ date: "2027-03-01" }).notes).toEqual([]);
  });

  it("gives a purchase order the same annexure, without an acceptance panel", () => {
    /* The twenty-five clauses in the money column were what pushed the
       summary, the addresses and the signatures onto sheets two and three.
       The supplier signs the acknowledgement box on the order itself, so the
       annexure asks for no second signature. */
    const po = build({ vendorName: "Redington (India) Limited" }, "purchase_order");
    expect(po.money.terms).toEqual([]);
    expect(po.termsPage?.subtitle).toMatch(/^Annexure to Purchase Order No\./);
    expect(po.termsPage?.acceptance).toBeNull();
    expect(po.termsPage?.clauses.length).toBeGreaterThan(0);
  });

  it("drops the proforma terms block when terms are switched off", () => {
    /* ONE SWITCH, wherever the terms happen to print. Built directly here
       because the switch lives on the template, which `build` holds
       fixed. */
    const totals = computeDocument(DOC, "Delhi");
    const off = buildDocumentModel({
      doc: DOC, settings: SETTINGS, totals, docType: "proforma",
      template: {
        ...DEFAULT_DOC_TEMPLATE,
        sections: { ...DEFAULT_DOC_TEMPLATE.sections, terms: false },
      },
      bankAccount: {},
    });
    expect(off.notes.map((b) => b.heading)).not.toContain("TERMS & CONDITIONS");
    expect(off.notes.map((b) => b.heading)).toContain("NOTES");
  });

  it("closes with the not-a-tax-invoice line", () => {
    expect(build({}, "proforma").footer.closing).toContain("not a Tax Invoice");
  });
});

describe("party grid", () => {
  it("carries exactly two boxes: BILL TO and SHIP TO", () => {
    // v1 had a third column that repeated the billing party verbatim.
    expect(build().parties.map((p) => p.heading)).toEqual(["BILL TO", "SHIP TO"]);
  });

  /* ── THE PURCHASE ORDER ──────────────────────────────────────────
     The top row carried three: Supplier, Bill To and Ship To. Bill To
     was this company, repeating the name, address and GSTIN already
     printed on the letterhead directly above it; Ship To was that same
     address again on everything but a drop-ship. The company asked for
     them off the top row and down at the foot of the page instead, the
     way a distributor's own purchase orders print them — so the top row
     holds the one box that says something the letterhead does not, and
     the addresses live in `footerAddresses`. */
  it("carries one box on a purchase order, and it is the supplier", () => {
    const m = build({
      vendorName: "Redington (India) Limited",
      vendorGstin: "33AAACR5074P1ZK",
      vendorContact: "S. Karthik",
      vendorAddress: "Guindy, Chennai",
      vendorState: "Tamil Nadu",
    }, "purchase_order");
    expect(m.parties.map((p) => p.heading)).toEqual(["SUPPLIER"]);
    expect(m.parties[0]!.name).toBe("Redington (India) Limited");
  });

  it("names neither this company nor the customer on a purchase order", () => {
    const m = build({
      vendorName: "Redington (India) Limited",
      shipSameAsBilling: false,
      shipName: "Piramal Nextgen Industries Private Limited",
      shipAddress: "Worli, Mumbai",
    }, "purchase_order");
    const printed = m.parties
      .flatMap((p) => [p.heading, p.name, ...p.lines, ...p.rows.map(([k, v]) => `${k} ${v}`)])
      .join(" | ");
    expect(printed).not.toMatch(/BILL TO|SHIP TO/);
    /* The drop-ship customer is the case that used to differ, and is the
       one worth naming: it no longer prints in the top row. */
    expect(printed).not.toContain("Piramal");
    /* It has not been lost, though — it is at the foot of the page. */
    expect(m.footerAddresses[1]!.name).toBe("Piramal Nextgen Industries Private Limited");
  });

  it("puts the bill and delivery addresses at the foot of a purchase order only", () => {
    const m = build({ vendorName: "Redington (India) Limited" }, "purchase_order");
    expect(m.footerAddresses.map((p) => p.heading)).toEqual([
      "Registered Bill Address",
      "Delivery Address",
    ]);
    /* A quotation already shows both parties at the top; repeating them
       under the signature would be the duplication we just took out. */
    expect(build().footerAddresses).toEqual([]);
    expect(build({}, "proforma").footerAddresses).toEqual([]);
  });

  /* A drop-ship and a plain order now look the same, which is the point. */
  it("is the same single box whether or not the goods are drop-shipped", () => {
    const base = { vendorName: "Redington (India) Limited" };
    const plain = build({ ...base, shipSameAsBilling: true }, "purchase_order");
    const drop = build({
      ...base, shipSameAsBilling: false,
      shipName: "Piramal Nextgen", shipAddress: "Worli, Mumbai",
    }, "purchase_order");
    expect(drop.parties.map((p) => p.heading)).toEqual(plain.parties.map((p) => p.heading));
    expect(drop.parties).toHaveLength(1);
  });

  it("leaves the quotation's two boxes alone", () => {
    expect(build().parties.map((p) => p.heading)).toEqual(["BILL TO", "SHIP TO"]);
    expect(build({}, "proforma").parties.map((p) => p.heading)).toEqual(["BILL TO", "SHIP TO"]);
  });

  it("keeps the bill-to box to GSTIN, contact, email and phone", () => {
    const m = build({ billContact: "Rajesh Kumar", billEmail: "rajesh@acme.in", billPhone: "+91 98100 12345" });
    expect(m.parties[0]!.rows.map(([k]) => k)).toEqual(["GSTIN", "Contact", "Email", "Phone"]);
  });

  it("keeps the ship-to box to contact and phone only", () => {
    // The design's ship box is deliberately short; state and place of supply
    // are already on the address lines above it.
    const ship = build({ shipSameAsBilling: false, shipContact: "Amit Verma", shipPhone: "+91 87654 32109" }).parties[1]!;
    expect(ship.rows.map(([k]) => k)).toEqual(["Contact", "Phone"]);
  });

  it("falls back to billing when shipping is the same", () => {
    const m = build();
    expect(m.parties[1]!.name).toBe(m.parties[0]!.name);
  });

  it("uses distinct shipping details when they differ", () => {
    const m = build({ shipSameAsBilling: false, shipName: "Acme Warehouse", shipState: "Haryana" });
    expect(m.parties[1]!.name).toBe("Acme Warehouse");
    expect(m.parties[0]!.name).toBe("Acme Industries Pvt Ltd");
  });

  it("does not repeat the state when the address already names it", () => {
    const m = build({ billAddress: "12 Industrial Area\nDelhi - 110034", billState: "Delhi" });
    const delhiLines = m.parties[0]!.lines.filter((l) => l.toLowerCase().includes("delhi"));
    expect(delhiLines).toHaveLength(1);
  });

  it("ends the address with the country, for exports", () => {
    const m = build({ billCountry: "United Arab Emirates", billState: "" });
    expect(m.parties[0]!.lines.at(-1)).toBe("United Arab Emirates");
  });

  it("omits empty rows rather than printing blank labels", () => {
    const m = build({ billGstin: "", billPhone: "" });
    expect(m.parties[0]!.rows.map(([k]) => k)).not.toContain("GSTIN");
    expect(m.parties[0]!.rows.map(([k]) => k)).not.toContain("Phone");
  });
});

describe("header and details", () => {
  it("keeps the header block to date, validity, revision and currency", () => {
    // Printing the number, customer id and sales executive here too cost
    // 20mm of page and said everything twice.
    expect(build().header.meta.map(([k]) => k)).toEqual(["Date", "Valid Until", "Revision", "Currency"]);
  });

  it("carries the rest in the details column", () => {
    const m = build({ customerCode: "CUST-000123", enquiryRef: "ENQ-150826-01", preparedBy: "Priyanshi" });
    const labels = m.details.map(([k]) => k);
    expect(labels).toEqual([
      "Quotation No.", "Quotation Date", "Valid Until", "Customer ID", "Sales Executive", "Enquiry Reference",
    ]);
    expect(m.details).toContainEqual(["Customer ID", "CUST-000123"]);
  });

  it("never falls back to the database id for the customer-facing code", () => {
    // A sequential or guessable identifier must not leave the system.
    const m = build({ customerCode: "" });
    expect(m.details.find(([k]) => k === "Customer ID")?.[1]).toBe("—");
  });

  /** Settings with the company's tagline set to whatever is passed. */
  const withTagline = (tagline?: string) =>
    build({}, "quotation", { company: { ...SETTINGS.company, tagline } });

  it("carries the company's OWN tagline", () => {
    expect(withTagline("Connect, Communicate & Collaborate").header.tagline)
      .toBe("Connect, Communicate & Collaborate");
  });

  it("GIVES A COMPANY WITH NO TAGLINE NO TAGLINE — not another company's", () => {
    /* This used to fall back to "Technology Procurement | Licensing |
       Hardware | Enterprise Solutions", which is one company's strapline.
       Two faults: the field could not be switched off (clearing it swapped
       in different words rather than removing the line), and every other
       company in the workspace printed TechZoid's wording on its own
       quotations. A company that never wrote those words should never
       print them. */
    for (const tagline of [undefined, "", "   "]) {
      const header = withTagline(tagline).header;
      expect(header.tagline).toBe("");
      expect(header.tagline).not.toContain("Technology Procurement");
    }
  });

  /**
   * A TAX INVOICE MUST NOT CALL ITSELF A QUOTATION.
   *
   * The heading over the details column was worked out separately inside
   * each renderer, and neither had a branch for an invoice — so a tax
   * invoice printed "QUOTATION DETAILS" over its own invoice number, in
   * the PDF sent to a customer and in the preview beside the editor. An
   * invoice that says it is a quotation is a demand for payment claiming
   * to be an offer.
   */
  it("heads the details column with what the document actually is", () => {
    expect(build({}, "quotation").detailsHeading).toBe("QUOTATION DETAILS");
    /* THIS ASSERTION USED TO READ "INVOICE DETAILS", which is what the
       code did, so the test held the mistake in place rather than
       catching it: a proforma printed "INVOICE DETAILS" over "Invoice
       No." in the PDF the customer received. A test that agrees with the
       bug is worse than no test, because it is read as proof. */
    expect(build({}, "proforma").detailsHeading).toBe("PROFORMA INVOICE DETAILS");
    expect(build({}, "invoice").detailsHeading).toBe("TAX INVOICE DETAILS");
    expect(build({}, "purchase_order").detailsHeading).toBe("PURCHASE ORDER DETAILS");
  });

  it("says nothing about a quotation anywhere on a tax invoice's own fields", () => {
    const m = build({}, "invoice");
    const own = JSON.stringify([m.title, m.detailsHeading, m.details]).toLowerCase();
    expect(own).not.toContain("quotation");
  });

  it("NEVER CALLS A PROFORMA'S NUMBER AN INVOICE NUMBER", () => {
    /* A proforma is a request for payment before supply. It carries no
       input tax credit, and the document says so in its own closing line.
       Labelling its number "Invoice No." is the CRM telling the
       customer's accounts team to book it as a tax invoice. */
    const m = build({}, "proforma");
    const labels = m.details.map(([label]) => label);
    expect(labels).toContain("Proforma No.");
    expect(labels).not.toContain("Invoice No.");
    expect(labels).not.toContain("Invoice Date");
  });

  it("marks a proforma as a proforma on every field of its own", () => {
    /* The heading and the rows are derived together for this reason: a
       heading that said PROFORMA over rows that said Invoice would be the
       same lie, just harder to see. */
    const m = build({}, "proforma");
    expect(m.detailsHeading).toContain("PROFORMA");
    expect(m.details[0]?.[0]).toBe("Proforma No.");
  });
});

describe("reference strip", () => {
  it("has the four cells the design specifies", () => {
    expect(build().references.map((r) => r.label)).toEqual([
      "Customer Reference", "Enquiry Reference", "Payment Terms", "Delivery Terms",
    ]);
  });

  it("falls back rather than leaving a cell blank", () => {
    const m = build({ referenceNo: "", enquiryRef: "", paymentTerms: "", deliveryTerms: "" });
    expect(m.references.map((r) => r.value)).toEqual(["—", "—", "As specified", "As specified"]);
  });
});

describe("partner, certification and footer strips", () => {
  it("renders a slot as text when no approved asset is configured", () => {
    // Nothing is ever fabricated: no asset means the name, not a badge.
    const m = build({}, "quotation", { partnerDesignations: [{ label: "Microsoft Solutions Partner" }] });
    expect(m.strips.designations[0]).toMatchObject({ text: "Microsoft Solutions Partner", src: null });
  });

  it("is empty when nothing is configured", () => {
    const m = build();
    expect(m.strips.designations).toEqual([]);
    expect(m.strips.partners).toEqual([]);
    expect(m.strips.certifications).toEqual([]);
  });

  it("carries the registration numbers in the header, not the footer", () => {
    // Company details moved to the header banner in the redesign — the
    // footer keeps only the closing line and page number.
    expect(build().header.registration).toEqual([
      "GSTIN 07AAXXXXXXXXXZX",
      "PAN AAXXXXXXXX",
      "CIN U72900DL2015PTC000000",
    ]);
  });

  it("closes with the design's line", () => {
    expect(build().footer.closing).toBe("Thank you for the opportunity to submit this quotation.");
  });
});

describe("partner logo strip", () => {
  const cell = (w: number): LogoCell => ({ type: "image", w, h: 13, src: "x" });

  it("keeps a small set on one row", () => {
    const rows = packLogoRows([cell(26), cell(26), cell(26)], 184);
    expect(rows).toHaveLength(1);
  });

  it("wraps six or more logos instead of running off the page", () => {
    // Single-row centring pushed the first logo past the left page edge.
    const rows = packLogoRows(Array.from({ length: 8 }, () => cell(26)), 184);
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(rowWidth(row)).toBeLessThanOrEqual(184);
    }
  });

  it("keeps every logo when wrapping", () => {
    const cells = Array.from({ length: 11 }, () => cell(26));
    expect(packLogoRows(cells, 184).flat()).toHaveLength(11);
  });

  it("centres each row within the page rather than overflowing it", () => {
    const rows = packLogoRows(Array.from({ length: 7 }, () => cell(26)), 184);
    for (const row of rows) {
      const left = (184 - rowWidth(row)) / 2;
      expect(left).toBeGreaterThanOrEqual(0);
    }
  });

  it("handles a single logo wider than the page without looping forever", () => {
    const rows = packLogoRows([cell(300), cell(26)], 184);
    expect(rows.flat()).toHaveLength(2);
  });
});

describe("legacy documents", () => {
  it("renders one with no currency, taxType, country or terms", () => {
    const doc = { number: "TZ/QT/2425/0007", billName: "Old Customer", items: [{ id: "1", desc: "Thing", qty: 1, rate: 100 }] };
    const m = buildDocumentModel({
      doc, settings: SETTINGS, totals: computeDocument(doc, "Delhi"),
      docType: "quotation", template: DEFAULT_DOC_TEMPLATE,
    });
    expect(m.currency).toBe("INR");
    expect(m.taxType).toBe("gst");
    expect(m.money.terms).toEqual([]);
    expect(m.money.grandValue).toBe("Rs. 100.00");
    expect(JSON.stringify(m)).not.toContain("undefined");
  });
});

describe("what a customer must never be able to read", () => {
  /* THE RULE. Cost and margin live on the document record and on the
     editor's own screen. They are not in the model the PDF and the preview
     are built from, and they must never be. The day somebody adds a cost
     column to the item table for debugging is the day a customer opens a
     quotation and reads what the product cost us. */
  const COSTED = {
    ...DOC,
    items: [
      { id: "1", desc: "Microsoft 365 E3", qty: 10, rate: 2400, disc: 0, gst: 18, cost: 1717 },
      { id: "2", desc: "Adobe Creative Cloud", qty: 4, rate: 5000, disc: 5, gst: 18, cost: 4321 },
    ],
  };

  const model = buildDocumentModel({
    doc: COSTED as never,
    settings: SETTINGS,
    totals: computeDocument(COSTED as never, "Delhi"),
    docType: "quotation",
    template: normalizeDocTemplate(DEFAULT_DOC_TEMPLATE),
    bankAccount: {},
  });

  it("carries no cost figure anywhere in the model", () => {
    // Serialised whole, so this catches a cost reaching ANY part of the
    // document — a column, a note, a total, a debug field somebody added.
    const json = JSON.stringify(model);
    expect(json).not.toContain("1717");
    expect(json).not.toContain("4321");
  });

  it("names no column that would print a cost or a margin", () => {
    const columns = JSON.stringify(model.items.columns).toLowerCase();
    for (const word of ["cost", "margin", "profit", "buy price", "landed"]) {
      expect(columns, `item table must not have a ${word} column`).not.toContain(word);
    }
  });

  it("still prices the document correctly with costs present", () => {
    // The guard must not be achieved by dropping the line.
    expect(model.items.rowCount).toBe(2);
    expect(model.money.grandValue).toBeTruthy();
  });
});

describe("bank details on the document", () => {
  const uae = {
    label: "Wio UAE", name: "Wio Bank PJSC", accountName: "TECHZOID TECHNOLOGIES - F.Z.E",
    account: "", iban: "AE310860000009239742660", swift: "WIOBAEADXXX", ifsc: "",
    branch: "Etihad Airways Centre 5th Floor, Abu Dhabi, UAE",
    accountType: "Current Account", currency: "AED",
  };

  it("prints an IBAN under its own heading, not as an account number", () => {
    /* A UAE account has no domestic account number. Printing its IBAN
       under "Account Number" tells the payer's bank the wrong thing about
       what it is looking at. */
    const rows = build({}, "invoice", {}, uae).money.bank?.rows ?? [];
    expect(rows).toContainEqual(["IBAN", "AE310860000009239742660"]);
    expect(rows.map(([k]) => k)).not.toContain("Account Number");
    expect(rows).toContainEqual(["SWIFT Code", "WIOBAEADXXX"]);
  });

  it("prints the block at all for an account that has only an IBAN", () => {
    /* The block was drawn only when there was a name or an account
       number, so a UAE account printed nothing below the totals. */
    expect(build({}, "invoice", {}, uae).money.bank).not.toBeNull();
    expect(build({}, "invoice", {}, { iban: "AE310860000009239742660" }).money.bank).not.toBeNull();
  });

  it("prints the number once when the IBAN sits in both fields", () => {
    /* Before there was an IBAN field, the only way to make a foreign
       account print was to type the IBAN into the account-number box, so
       accounts carrying it twice exist. The same long string under two
       headings on a document asking for money is a question, not a
       detail. Spaces and case are not a difference. */
    const both = { ...uae, account: "AE31 0860 0000 0923 9742 660" };
    const rows = build({}, "invoice", {}, both).money.bank?.rows ?? [];
    expect(rows.map(([k]) => k)).not.toContain("Account Number");
    expect(rows).toContainEqual(["IBAN", "AE310860000009239742660"]);
  });

  it("still prints both when they are genuinely different", () => {
    const rows = build({}, "invoice", {}, { ...uae, account: "50200012345678" }).money.bank?.rows ?? [];
    expect(rows).toContainEqual(["Account Number", "50200012345678"]);
    expect(rows).toContainEqual(["IBAN", "AE310860000009239742660"]);
  });

  it("leaves an Indian account exactly as it was", () => {
    const inr = { name: "HDFC Bank Ltd", account: "50200012345678", ifsc: "HDFC0000123", branch: "NSP" };
    const rows = build({}, "invoice", {}, inr).money.bank?.rows ?? [];
    expect(rows).toContainEqual(["Account Number", "50200012345678"]);
    expect(rows.map(([k]) => k)).not.toContain("IBAN");
  });

  it("never prints our own account on a purchase order", () => {
    /* We are the buyer there; our account is at best noise and at worst
       an invitation to misdirect a payment. */
    expect(build({}, "purchase_order", {}, uae).money.bank).toBeNull();
  });
});

describe("a discount on the whole document", () => {
  /* The arithmetic is proved in tax/overallDiscount.test.ts. What is at
     stake HERE is what a customer reads: the row they can check against
     what was agreed, and the row that must not quietly change meaning. */

  it("CHANGES NOTHING FOR A DOCUMENT THAT DOES NOT USE IT", () => {
    /* The guarantee every stored document depends on. These are the labels
       the summary has always printed, and they must survive the feature
       being added. */
    expect(build().money.rows.map((r) => r.label))
      .toEqual(["Subtotal", "Total Discount", "Taxable Value", "CGST @ 9%", "SGST @ 9%"]);
  });

  it("GIVES THE DOCUMENT DISCOUNT ITS OWN ROW, rather than folding it into the line one", () => {
    /* What the customer agreed to was "ten per cent off the total". Adding
       it to the per-line discounts would show them one number they never
       discussed and cannot check against anything. */
    const m = build({ overallDiscType: "percent", overallDisc: 10 });
    expect(m.money.rows.map((r) => r.label))
      .toEqual(["Subtotal", "Line Discount", "Discount on Total (10%)", "Taxable Value", "CGST @ 9%", "SGST @ 9%"]);
  });

  it("RENAMES THE LINE ROW ONLY WHEN THERE IS A SECOND DISCOUNT", () => {
    /* "Total Discount" is right on its own and wrong beside another
       discount row, where the same words claim to be the total of both. */
    expect(build().money.rows[1]!.label).toBe("Total Discount");
    expect(build({ overallDiscType: "amount", overallDisc: 1000 }).money.rows[1]!.label).toBe("Line Discount");
  });

  it("PRINTS THE PERCENTAGE THAT WAS AGREED, beside the money it came to", () => {
    const pct = (overallDisc: unknown) =>
      build({ overallDiscType: "percent", overallDisc }).money.rows
        .map((r) => r.label).find((l) => l.startsWith("Discount on Total"));
    expect(pct(10)).toBe("Discount on Total (10%)");
    expect(pct("10.00")).toBe("Discount on Total (10%)");
    expect(pct(12.5)).toBe("Discount on Total (12.5%)");
  });

  it("NAMES NO PERCENTAGE FOR A FLAT AMOUNT, which never had one", () => {
    const m = build({ overallDiscType: "amount", overallDisc: 1000 });
    expect(m.money.rows.map((r) => r.label)).toContain("Discount on Total");
  });

  it("shows what came off, not what was asked for", () => {
    /* A discount larger than the document is clamped to the document. The
       row has to agree with the lines, or the summary does not add up. */
    const m = build({ overallDiscType: "amount", overallDisc: 9_999_999 });
    const row = m.money.rows.find((r) => r.label.startsWith("Discount on Total"))!;
    const taxable = m.money.rows.find((r) => r.label === "Taxable Value")!;
    expect(row.value).toBe("Rs. 24,000.00");
    expect(taxable.value).toBe("Rs. 0.00");
  });
});

describe("pctLabel", () => {
  it("writes a percentage the way a person would", () => {
    expect(pctLabel(10)).toBe("10");
    expect(pctLabel("10.00")).toBe("10");
    expect(pctLabel(12.5)).toBe("12.5");
    expect(pctLabel(7.125)).toBe("7.13");
  });

  it("SAYS NOTHING RATHER THAN NaN on a document a customer reads", () => {
    for (const bad of ["", "   ", "abc", null, undefined, NaN, 0, -5, {}]) {
      expect(pctLabel(bad), JSON.stringify(bad)).toBe("");
    }
  });
});
