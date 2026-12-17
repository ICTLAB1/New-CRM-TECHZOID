/**
 * Render a tax invoice for visual inspection, shaped like the one the
 * business actually issues: one software licence line, IGST, a PO
 * reference and a term.
 *
 * Nothing here is a real customer. The figures are the ruler, not a
 * record.
 *
 *   npx tsx scripts/render-invoice-sample.ts
 *   pdftoppm -png -r 110 tmp/invoice-now.pdf tmp/invoice-now
 */
import { writeFileSync } from "node:fs";

import { computeDocument } from "../src/domain/tax/compute";
import { buildDocumentModel } from "../src/domain/documents/model";
import { DEFAULT_DOC_TEMPLATE } from "../src/domain/documents/template";
import { SALE_TERMS } from "../src/domain/documents/saleTerms";
import { forCompany } from "../src/domain/documents/terms";
import { renderDocumentPdf } from "../src/documents/pdf/render";

const settings = {
  company: {
    name: "TechZoid Technologies Private Limited",
    address: "407, 4th Floor, Pearl Business Park, Netaji Subhash Place, Pitampura",
    city: "New Delhi", state: "Delhi", pincode: "110034", country: "India",
    gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R", cin: "U72900DL2016PTC302635",
    phone: "011-41824040",
    email: "sales@techzoidgroup.example",
    website: "www.techzoidgroup.example",
  },
  signatoryName: "Abhinav Jain",
  signatoryDesignation: "Managing Director",
};

const doc = {
  number: "TTPL/2026-27/399",
  date: "2026-12-17",
  referenceNo: "RBC-PO/26-27/048",
  preparedBy: "Abhinav Jain",
  preparedByDesignation: "Managing Director",
  billName: "Northwind Advisory Private Limited",
  billAddress: "Office 423-424, Tower B3\nSpaze I Tech Park, Sohna Road\nSector 49, Gurugram",
  billState: "Haryana", billCountry: "India",
  billGstin: "06AAJCR0000A1ZT", billPan: "AAJCR0000A",
  billContact: "Accounts", billPhone: "+91 90000 00000", billEmail: "accounts@northwind.example",
  shipSameAsBilling: true,
  taxType: "gst", currency: "INR",
  terms: forCompany(SALE_TERMS, settings.company.name),
  items: [{
    id: "i1", desc: "SOFTWARE", subDesc: "M365 Business Premium License\n17.12.2026 To 16.12.2027",
    hsn: "997331", qty: 15, unit: "Pcs.", rate: 12500, disc: 0, gst: 18,
  }],
};

const totals = computeDocument(doc, "Delhi");
const model = buildDocumentModel({
  doc, settings, totals, docType: "invoice",
  template: DEFAULT_DOC_TEMPLATE,
  bankAccount: {
    name: "HDFC Bank Ltd", accountName: settings.company.name,
    account: "50200000000000", ifsc: "HDFC0000000",
    branch: "Netaji Subhash Place, New Delhi", accountType: "Current Account",
  },
});
const pdf = renderDocumentPdf({ model, rows: totals.rows });
writeFileSync("tmp/invoice-now.pdf", Buffer.from(pdf.output("arraybuffer")));
console.log(`tmp/invoice-now.pdf — ${model.money.grandValue}, ${pdf.getNumberOfPages()} page(s)`);
console.log("hsnSummary:", JSON.stringify(model.hsnSummary));
console.log("amountInWords:", model.money.amountInWords);
console.log("details:", JSON.stringify(model.details));
