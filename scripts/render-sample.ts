/**
 * Render sample quotations for visual inspection.
 *
 * The spec requires 1, 5, 10, 20 and 50+ line items to be checked, plus long
 * descriptions, long addresses, CGST/SGST, IGST, zero tax, discounts and
 * missing optional fields. The ONLY verification that works here: generate,
 * rasterise (pdftoppm), and LOOK.
 *
 *   npx tsx scripts/render-sample.ts
 *   pdftoppm -png -r 110 tmp/items-50.pdf tmp/items-50
 */
import { writeFileSync } from "node:fs";

/* A PATTERN, NOT A PAYMENT QR. It fills the square so the layout can be
   looked at; it encodes nothing and pays nobody. The real one is
   uploaded per bank account in Settings. */
const SAMPLE_QR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAH4AAAB+CAIAAABtQTLfAAAB4klEQVR42u3dQW7DMAxE0ajo/a/s7puNQHBEIXl/WQS28kGwA4mO12uU53n+/WWt9QH32uHnBeqpB/XUI8TaSQJtN9tIFDt3f79OV3o5+d1VvYZDPainHjF+u5JJLi3M7rTkvruq13CoB/XUYzbhzJLbV1H1Gg6opx7USzj3pJeufRVzOBoOqKce1H9zwrl/FyW3wtyVVb2GQz2opx4x1v1LrM0eq3pQTz2op/6LKZ5S1U58urLKzrNUxcB3cKZa1Ws41IN66jGbcHb+g8+eZHXt4ZzcL1L1Gg71oJ56zCac235bZmcHaXZXZ2c9ql7DoR7UU49cwpk9b+q6ctczWV25yO/haDignnpQP5twcqmji67JnNueMVf1Gg71oJ56zCac2WzQdSZVW08uual6DYd6UE89Tiac3JRLV8Y4OdWc279S9RoO9aCeeuQSTtckbS4/1KjlopOTOapew6Ee1FOPGNe9W7y2ntzscW2FO9dR9RoO9aCeeswmnJPzM7Unubqe/6plp9pnVL2GQz2opx4xht+8OXtG1nWSVfuMqtdwqAf11ONTE84OJ3/fb+fuXYlL1Ws41IN66hFjeA7n/rdq5s62VL2GQz2opx4nE85sfrjtLeG5vKfqNRzqQT31iPEHAbbQCazXB1oAAAAASUVORK5CYII=";
import { computeDocument } from "../src/domain/tax/compute";
import { buildDocumentModel } from "../src/domain/documents/model";
import { DEFAULT_DOC_TEMPLATE } from "../src/domain/documents/template";
import { DEFAULT_FEATURE_NOTES } from "../src/domain/catalog/featureNotes";
import { PURCHASE_ORDER_TERMS, forCompany } from "../src/domain/documents/terms";
import { QUOTATION_TERMS } from "../src/domain/documents/quotationTerms";
import { SALE_TERMS } from "../src/domain/documents/saleTerms";
import { renderDocumentPdf } from "../src/documents/pdf/render";
import {
  DEFAULT_CERTIFICATIONS, DEFAULT_PARTNER_DESIGNATIONS, DEFAULT_TECHNOLOGY_PARTNERS,
} from "../src/domain/documents/brandDefaults";

const settings = {
  company: {
    name: "TechZoid Technologies Private Limited",
    address: "407, 4th Floor, Pearl Business Park, Netaji Subhash Place, Pitampura",
    city: "New Delhi", state: "Delhi", pincode: "110034", country: "India",
    gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R", cin: "U72900DL2016PTC302635",
    phone: "+91 97114 92098",
    email: "sales@techzoidtechnologies.com",
    website: "www.techzoidtechnologies.com",
  },
  signatoryName: "Abhinav Jain",
  signatoryDesignation: "Managing Director",
  partnerDesignations: DEFAULT_PARTNER_DESIGNATIONS,
  brandingLogos: DEFAULT_TECHNOLOGY_PARTNERS,
  certLogos: DEFAULT_CERTIFICATIONS,
};

const CATALOG = [
  { desc: "Microsoft 365 Business Premium\nAnnual Subscription\nFor 25 Users", brand: "Microsoft", sku: "CFQ7TTC0LH1Y", hsn: "997331", qty: 25, unit: "User", rate: 18900, disc: 25 },
  { desc: "HP EliteBook 840 G11\n14\" WUXGA Display\nIntel Core Ultra 7 155U\n16GB RAM | 512GB SSD\nWindows 11 Pro\n3 Yrs Onsite Warranty", brand: "HP", sku: "9G0K8PT", hsn: "84713010", qty: 10, unit: "Nos.", rate: 112500, disc: 10 },
  { desc: "Adobe Acrobat Pro\nDC for Teams\nAnnual Subscription\nFor 10 Users", brand: "Adobe", sku: "65302526BA01A12", hsn: "997331", qty: 10, unit: "User", rate: 15600, disc: 10 },
  { desc: "Lenovo ThinkPad T14 Gen 5\n14\" WUXGA Display\nIntel Core Ultra 5 125U\n16GB RAM | 512GB SSD\nWindows 11 Pro", brand: "Lenovo", sku: "21MLCTO1WW", hsn: "84713010", qty: 5, unit: "Nos.", rate: 105000, disc: 10 },
  { desc: "Kaspersky Endpoint Security Select\nAnnual Subscription\nFor 25 Devices", brand: "Kaspersky", sku: "KL1941XKRBFS", hsn: "997331", qty: 25, unit: "Device", rate: 1050, disc: 25 },
  { desc: "Dell PowerEdge R760 Rack Server\n2x Xeon Gold 6430, 256GB RAM\n4x 1.92TB NVMe", brand: "Dell", sku: "PER760-2X6430", hsn: "84715000", qty: 3, unit: "Nos.", rate: 1287400, disc: 4.25 },
  { desc: "Autodesk AutoCAD LT 2026 — Single User", brand: "Autodesk", sku: "057N1-WW3740", hsn: "997331", qty: 12, unit: "License", rate: 42750, disc: 0 },
  { desc: "Implementation & Migration Services\nTenant migration, identity setup, knowledge transfer", brand: "TechZoid", sku: "SVC-PROJECT-01", hsn: "998313", qty: 1, unit: "Project", rate: 376656, disc: 0 },
];

const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: String(i + 1), gst: 18, ...CATALOG[i % CATALOG.length]! }));

function render(name: string, overrides: Record<string, unknown> = {}, docType: "quotation" | "proforma" | "purchase_order" | "rfq" = "quotation", tmpl: Record<string, unknown> = {}) {
  const doc = {
    number: docType === "proforma" ? "TZ/PI/2627/0042"
      : docType === "rfq" ? "TZ/RFQ/2627/0001"
      : docType === "purchase_order" ? "TZ/PO/2627/0002"
      : "TZ/QT/2627/0001",
    /* A purchase order is addressed to a supplier and the party boxes read
       from these, not from the bill-to fields. */
    vendorName: "Redington (India) Limited",
    vendorAddress: "SDB-1, 2nd Floor, Thiru Vi Ka Industrial Estate\nGuindy, Chennai",
    vendorState: "Tamil Nadu", vendorCountry: "India",
    vendorGstin: "33AAACR5074P1ZK", vendorContact: "Mr. S. Karthik",
    vendorEmail: "orders@redington.co.in", vendorPhone: "+91 44 4224 3000",
    date: "2026-08-24", validUntil: "2026-09-23",
    referenceNo: "PO/ABC/2425/078",
    enquiryRef: "ENQ-150826-01",
    customerCode: "CUST-000123",
    preparedBy: "Abhinav Jain",
    preparedByDesignation: "Sales Manager",
    preparedByPhone: "+91 98100 12345",
    preparedByEmail: "abhinav@techzoidtechnologies.com",
    paymentTerms: "As specified", deliveryTerms: "As specified",
    billName: "ABC Private Limited",
    billAddress: "123, Business Park,\nSector 62, Noida\nUttar Pradesh - 201309",
    billState: "Uttar Pradesh", billCountry: "India",
    billGstin: "09AABCA1234A1Z5", billContact: "Mr. Rajesh Sharma",
    billEmail: "purchase@abcpl.com", billPhone: "+91 98765 43210",
    shipSameAsBilling: false,
    shipName: "ABC Private Limited", shipAddress: "IT Department\nPlot No. 45, Industrial Area\nPhase 2, Gurugram\nHaryana - 122002",
    shipState: "Haryana", shipContact: "Mr. Amit Verma", shipPhone: "+91 87654 32109",
    taxType: "gst", currency: "INR",
    /* THE SET THE APP WOULD ACTUALLY PUT ON THIS DOCUMENT. It was
       [...DOMESTIC_TERMS] whatever the kind, so the proforma sample came
       out carrying the QUOTATION's clauses — "This quotation is valid for
       7 days", "payment shall be made as per the terms specified in the
       quotation" — on a sheet titled PROFORMA INVOICE. The CRM has never
       done that; termsFor() replaces the set for a proforma. Only the
       sample did, and a sample that lies about the document is worse than
       no sample. */
    /* forCompany too: the sets carry a {{company}} token that termsFor()
       substitutes on every real document, and without it the samples
       printed "Force Majeure: {{company}} shall not be held liable" —
       in the quotation as well as the proforma. */
    terms: forCompany(
      docType === "proforma" ? SALE_TERMS
        : docType === "purchase_order" ? PURCHASE_ORDER_TERMS
        : QUOTATION_TERMS,
      settings.company.name,
    ),
    items: items(5),
    ...overrides,
  };

  const totals = computeDocument(doc, "Delhi");
  const model = buildDocumentModel({
    doc, settings, totals, docType,
    template: { ...DEFAULT_DOC_TEMPLATE, sections: { ...DEFAULT_DOC_TEMPLATE.sections, ...tmpl } },
    bankAccount: {
      name: "HDFC Bank Ltd", accountName: "TechZoid Technologies Private Limited",
      account: "50200045678901", ifsc: "HDFC0000123", swift: "HDFCINBB",
      branch: "Netaji Subhash Place, New Delhi", accountType: "Current Account",
      /* A STAND-IN, so the proforma sample shows where the square lands.
         Not a payee address and not a real QR — the live one is uploaded
         in Settings, because this renderer must never compose one. */
      upiQr: SAMPLE_QR,
    },
  });
  const pdf = renderDocumentPdf({ model, rows: totals.rows });
  writeFileSync(`tmp/${name}.pdf`, Buffer.from(pdf.output("arraybuffer")));
  console.log(`tmp/${name}.pdf — ${totals.rows.length} rows, ${model.money.grandValue}, ${pdf.getNumberOfPages()} page(s)`);
}

/* THE WIDEST FIGURES ANYBODY WILL EVER SEE. A rack of servers at a crore
   each, against a discount and a taxable value in the same row: the case
   that decides whether the money columns are wide enough for the size they
   are set in. Nothing here is a realistic quotation; it is a ruler. */
const BIG = [
  { desc: "Data centre refresh — 40 node cluster", brand: "Dell", sku: "PER760-2X6430", qty: 9, unit: "Nos.", rate: 12345678.9, disc: 12.5, gst: 18, id: "b1" },
  { desc: "Enterprise agreement, three years", brand: "Microsoft", sku: "CFQ7TTC0LH1Y", qty: 1, unit: "Project", rate: 98765432.1, disc: 0, gst: 18, id: "b2" },
];
render("big-numbers", { items: BIG });

for (const n of [1, 5, 10, 20, 50]) render(`items-${n}`, { items: items(n) });
render("interstate-igst", { billState: "Maharashtra" });
render("zero-tax", { taxType: "none" });
render("export-aed", { taxType: "none", currency: "AED", billCountry: "United Arab Emirates", billState: "", billGstin: "" });
/* The client's real closing line: a full disclaimer paragraph. It shares a
   baseline with the page number, so this is the case that used to collide. */
render("long-closing", {
  footer: "This quotation is valid for 7 days from the date of issue. Prices, taxes, product availability, and promotional offers are subject to change without prior notice. Purchase Orders are subject to acceptance by TechZoid Technologies Private Limited.",
});
render("long-closing-50", {
  items: items(50),
  footer: "This quotation is valid for 7 days from the date of issue. Prices, taxes, product availability, and promotional offers are subject to change without prior notice. Purchase Orders are subject to acceptance by TechZoid Technologies Private Limited.",
});
render("minimal", { items: items(1), referenceNo: "", enquiryRef: "", customerCode: "", billGstin: "", billPhone: "", shipSameAsBilling: true });
render("proforma", { advancePercent: 50 }, "proforma");
/* The best and final price — the "no regret price". Titles itself FINAL
   QUOTATION and carries the note saying what that does and does not mean;
   see src/domain/documents/finalOffer.ts. */
render("final-price", { finalOffer: true, revisionNo: 2 });
/* The salesperson with no mobile of their own recorded: the block falls
   back to the company's line rather than printing a name nobody can use. */
/* The customer-acceptance box is ON by default now, so the case worth
   keeping a sample of is a workspace that has turned it OFF. */
render("no-acceptance", {}, "quotation", { customerAcceptance: false });
render("agent-no-mobile", { preparedByPhone: "", preparedByEmail: "" });
/* And a long name, title and address together, which is the case that
   decides whether the line wraps or runs off the sheet. */
render("agent-long", {
  preparedBy: "Priyanshi Sharma-Venkataraman",
  preparedByDesignation: "Senior Manager — Enterprise Software Licensing",
  preparedByEmail: "priyanshi.sharma-venkataraman@techzoidtechnologies.com",
});

/* THE PURCHASE ORDER'S PARTY BOXES. It carried three — Supplier, Bill To
   and Ship To — of which Bill To repeated the letterhead directly above it
   and Ship To repeated Bill To on everything but a drop-ship. One box now.
   `drop-ship` is the case that used to differ, and is here to show that it
   no longer does. */
/* APPROVED, which is the only state a purchase order may leave the
   building in: the authorisation block under the signature is what a
   supplier reads to know the order was actually sanctioned. */
render("purchase-order", {
  items: items(3),
  approvalState: "approved",
  approvedByName: "Abhinav Jain",
  approvedAt: "2026-08-24T06:42:00.000Z",
  approvalRef: "7F3C-9A21",
}, "purchase_order");
/* And the state it is in while it waits, washed across the face so a
   copy that escapes cannot be mistaken for an instruction to supply. */
render("purchase-order-pending", { items: items(3), approvalState: "pending" }, "purchase_order");
render("purchase-order-unapproved", { items: items(3) }, "purchase_order");
render("purchase-order-dropship", {
  items: items(3),
  shipSameAsBilling: false,
  shipName: "Piramal Nextgen Industries Private Limited",
  shipAddress: "Ground Floor, 47A, Atria The Millennium Mall\nDr. Annie Besant Road, Worli\nMumbai, Maharashtra - 400018",
  shipState: "Maharashtra", shipContact: "Anil", shipPhone: "+91 98708 76325",
  approvalState: "approved",
  approvedByName: "Abhinav Jain",
  approvedAt: "2026-08-24T06:42:00.000Z",
  approvalRef: "7F3C-9A21",
}, "purchase_order");

/* THE MICROSOFT PRICE REVISION, which prints only on a document dated
   before the increase and only where a Microsoft line is on it. Both
   samples are here because the one that must NOT carry it is as easy to
   get wrong as the one that must. */
render("ms-price-notice", { date: "2026-12-16", validUntil: "2026-12-31", items: items(1) });
render("ms-price-notice-proforma", { date: "2026-12-16", items: items(1) }, "proforma");
render("ms-price-expired", { date: "2027-02-10", validUntil: "2027-03-01", items: items(1) });
render("ms-price-not-microsoft", {
  date: "2026-12-16",
  items: [{ id: "1", desc: "HP EliteBook 840 G11", brand: "HP", sku: "9G0K8PT", hsn: "84713010", qty: 10, unit: "Nos.", rate: 112500, disc: 10, gst: 18 }],
});

/* THE REQUEST FOR QUOTATION, as a supplier receives it: the company's
   own letterhead, the lines it needs priced, a reply-by date, and two
   ruled columns with nothing in them. No totals, no tax summary, no
   bank details — it states no prices, it asks for them. */
render("rfq", {
  date: "2026-12-16", validUntil: "2026-12-22",
  referenceNo: "—",
  terms: [
    "Prices quoted must be unit prices in INR, exclusive of GST, with the GST rate stated separately.",
    "Please state the lead time in working days from the date of our purchase order, and the warranty offered.",
    "Quote freight and any other charges separately; a price stated as delivered is taken to include them.",
    "Please confirm how long these prices are held. A quotation with no validity is taken as valid for seven days.",
    "This document is a request for prices. It is not an order and places no obligation on either party.",
  ],
  items: [
    { id: "1", desc: "HP EliteBook 840 G11", subDesc: "14\" WUXGA, Core Ultra 7, 16GB, 512GB SSD", brand: "HP", sku: "9G0K8PT", hsn: "84713010", qty: 10, unit: "Nos.", rate: 0, disc: 0, gst: 18 },
    { id: "2", desc: "Microsoft 365 Business Standard", subDesc: "Annual commitment, billed annually", brand: "Microsoft", sku: "CFQ7TTC0LDPB:1P1Y:Annual", hsn: "997331", qty: 25, unit: "User", rate: 0, disc: 0, gst: 18 },
    { id: "3", desc: "Managed installation and user migration", subDesc: "On site, Noida. Please quote per day.", brand: "", sku: "", hsn: "998313", qty: 1, unit: "Project", rate: 0, disc: 0, gst: 18 },
  ],
}, "rfq");

/* THE FEATURE PARAGRAPHS, on the page. Each of these is the shipped
   description for the edition, which is what a line carries once the
   product is chosen — see domain/catalog/featureNotes. */
render("feature-paragraphs", {
  date: "2026-12-16",
  items: [
    { id: "1", desc: "Microsoft 365 Business Standard", subDesc: DEFAULT_FEATURE_NOTES.find((n) => n.match === "Business Standard")!.text, brand: "Microsoft", sku: "CFQ7TTC0LDPB:1P1Y:Annual", hsn: "997331", qty: 25, unit: "User", rate: 10320, disc: 0, gst: 18 },
    { id: "3", desc: "Visio Plan 1", subDesc: DEFAULT_FEATURE_NOTES.find((n) => n.match === "Visio Plan 1")!.text, brand: "Microsoft", sku: "CFQ7TTC0HD33:0001", hsn: "997331", qty: 5, unit: "User", rate: 4200, disc: 0, gst: 18 },
    { id: "4", desc: "Adobe Acrobat Pro DC for Teams", subDesc: DEFAULT_FEATURE_NOTES.find((n) => n.match === "Acrobat Pro")!.text, brand: "Adobe", sku: "65302526BA01A12", hsn: "997331", qty: 3, unit: "User", rate: 15600, disc: 0, gst: 18 },
    { id: "2", desc: "Microsoft 365 E3", subDesc: DEFAULT_FEATURE_NOTES.find((n) => n.match === "Microsoft 365 E3")!.text, brand: "Microsoft", sku: "CFQ7TTC0LFLX:1P1Y:Annual", hsn: "997331", qty: 10, unit: "User", rate: 32000, disc: 0, gst: 18 },
  ],
});

/* THE LONG PART NUMBERS the price book produces. Reported off a printed
   page as "this font is also bad and not clear": the Part / SKU column
   was thin Courier, and a twenty-four character part number broke
   wherever the millimetre ran out. */
render("long-part-numbers", {
  date: "2026-12-16",
  items: [
    { id: "1", desc: "Microsoft 365 Business Standard", subDesc: "Annual, billed monthly", brand: "Microsoft", sku: "CFQ7TTC0LDPB:1P1M:Monthly", hsn: "997331", qty: 25, unit: "User", rate: 1032, disc: 0, gst: 18 },
    { id: "2", desc: "Microsoft 365 Business Standard", subDesc: "Annual", brand: "Microsoft", sku: "CFQ7TTC0LDPB:1P1Y:Annual", hsn: "997331", qty: 25, unit: "User", rate: 10320, disc: 5, gst: 18 },
    { id: "3", desc: "Microsoft 365 Business Standard (Non-Profit Pricing)", brand: "Microsoft", sku: "CFQ7TTC0LDPB:000M:P1Y:Annual", hsn: "997331", qty: 10, unit: "User", rate: 2580, disc: 0, gst: 18 },
    { id: "4", desc: "Adobe Acrobat Pro DC for Teams", brand: "Adobe", sku: "65302526BA01A12", hsn: "997331", qty: 5, unit: "User", rate: 15600, disc: 0, gst: 18 },
    { id: "5", desc: "HP EliteBook 840 G11", brand: "HP", sku: "9G0K8PT", hsn: "84713010", qty: 2, unit: "Nos.", rate: 112500, disc: 8, gst: 18 },
  ],
});

/* THE SHORT QUOTATION, which is the one with a hole in it. Four lines of
   three words each leave 90mm between the grand total and the partner
   row pinned at the foot of page one — reported as "in quotation too
   much empty space". */
render("quote-short", {
  items: [
    { id: "1", desc: "Exchange Online (Plan 1)\nAnnual", brand: "Microsoft", qty: 3000, unit: "Nos", rate: 3366, disc: 0, gst: 18 },
    { id: "2", desc: "Exchange Online Kiosk", brand: "Microsoft", qty: 1100, unit: "Nos", rate: 1666, disc: 0, gst: 18 },
    { id: "3", desc: "Microsoft 365 Business Standard", brand: "Microsoft", qty: 100, unit: "Nos", rate: 8132, disc: 0, gst: 18 },
    { id: "4", desc: "Microsoft 365 Business Basic", brand: "Microsoft", qty: 90, unit: "Nos", rate: 1608, disc: 0, gst: 18 },
  ],
});

/* THE SHAPE MOST OF THEM TAKE: a single software line, drop-shipped to
   the end customer. Reported as "while making PO it is showing big empty
   space" — which turned out to be a browser running the build from
   before the terms moved to the annexure, but a one-line order is the
   case where the foot of the page is emptiest, so it is worth keeping a
   sample of.

   THE PARTIES ARE INVENTED. A real supplier's name, address, contact and
   mobile number arrived in a screenshot; none of it belongs in a file
   that is committed, so none of it is here. */
render("purchase-order-one-line", {
  vendorName: "NORTHGATE CADWORKS PRIVATE LIMITED",
  vendorAddress: "F-35, 2nd Floor, Sector 18\nNew Delhi - 110065",
  vendorState: "Delhi", vendorGstin: "07AABCN1234A1Z9", vendorContact: "Ms. Priya Nair",
  vendorEmail: "orders@northgate.example", vendorPhone: "+91 98100 00000",
  shipSameAsBilling: false,
  shipName: "WESTFIELD TERRESTRIAL SOLUTIONS PRIVATE LIMITED",
  shipAddress: "No. 2/461, 2A, 2nd Floor, Rajas Tower, Medavakkam Main Road,\nKovilambakkam, Chennai - 600129",
  shipState: "Tamil Nadu", shipContact: "K. Laxmi", shipPhone: "+91 90000 00000",
  items: [{
    id: "1", desc: "Product design and manufacturing collection IC commercial\nnew single user ELD annual subscription",
    brand: "Autodesk", qty: 2, unit: "Nos", rate: 150100, disc: 0, gst: 18,
  }],
}, "purchase_order");
