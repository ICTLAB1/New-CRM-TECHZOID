import { describe, expect, it } from "vitest";
import { normalizeDocTemplate } from "./template";
import { buildDocumentModel } from "./model";
import { computeDocument } from "../tax/compute";
import { documentFieldsFrom } from "./create";
import type { SalesDocument } from "./create";

/**
 * THE BUYER'S TAX NUMBER IS NAMED BY THE BUYER'S COUNTRY.
 *
 * The party block printed "GSTIN" for every customer, because the CRM was
 * built for India and the document's field is still called `billGstin`. A
 * customer in Dubai holds a TRN and one in Berlin a VAT number; printing
 * either under the word GSTIN states a registration that company does not
 * hold, on paper their accounts department has to file.
 *
 * The other half of the same problem was upstream: the registration form
 * hid its whole tax section outside India, so an international customer
 * had nowhere to give a number at all. Both halves are covered here —
 * that the record carries the number, and that the document names it
 * properly once it arrives.
 */

const docFor = (country: string, over: Record<string, unknown> = {}): SalesDocument => ({
  id: "q1", number: "TZ/QT/2627/0001", revisionNo: 0,
  date: "2026-08-24", validUntil: "2026-09-23",
  currency: country === "India" ? "INR" : "AED",
  taxType: country === "India" ? "gst" : "none",
  billName: "Desert Cloud FZ-LLC", billState: "", billCountry: country,
  items: [{ id: "i1", qty: 1, rate: 10000, disc: 0, gst: 0 }], terms: [],
  roundOff: false, preparedBy: "Abhinav Jain",
  ...over,
} as unknown as SalesDocument);

const billRows = (doc: SalesDocument) => {
  const model = buildDocumentModel({
    doc,
    settings: { company: { name: "TechZoid Technologies", state: "Delhi" } },
    totals: computeDocument(doc, "Delhi"),
    docType: "quotation",
    template: normalizeDocTemplate(undefined as never),
    bankAccount: {},
  } as never);
  const bill = (model as never as { parties: { heading: string; rows: [string, string][] }[] }).parties[0];
  if (!bill) throw new Error("the document model carried no billing party");
  return bill.rows;
};

const labelOf = (rows: [string, string][], value: string) =>
  rows.find(([, v]) => v === value)?.[0];

describe("what the party block calls the buyer's tax number", () => {
  it("says GSTIN for an Indian customer", () => {
    const rows = billRows(docFor("India", { billGstin: "07AAICT5606J1Z4" }));
    expect(labelOf(rows, "07AAICT5606J1Z4")).toBe("GSTIN");
  });

  it("says TRN for a customer in the Emirates", () => {
    /* The arm this was built for. */
    const rows = billRows(docFor("United Arab Emirates", { billGstin: "100123456700003" }));
    expect(labelOf(rows, "100123456700003")).toBe("TRN");
  });

  it("says VAT number for a customer in Europe or the UK", () => {
    for (const c of ["United Kingdom", "Germany"]) {
      const rows = billRows(docFor(c, { billGstin: "GB123456789" }));
      expect(labelOf(rows, "GB123456789"), c).toBe("VAT number");
    }
  });

  it("never prints the word GSTIN over a foreign number", () => {
    /* The defect itself, stated plainly. */
    for (const c of ["United Arab Emirates", "Singapore", "Australia", "Paraguay"]) {
      const rows = billRows(docFor(c, { billGstin: "100123456700003" }));
      expect(rows.map(([k]) => k), c).not.toContain("GSTIN");
    }
  });

  it("prints no tax row at all when the customer gave no number", () => {
    /* An empty row headed "TRN" is worse than no row: it reads as a
       registration we hold on file and could not be bothered to print. */
    const rows = billRows(docFor("United Arab Emirates", { billGstin: "" }));
    expect(rows.map(([k]) => k)).not.toContain("TRN");
  });
});

describe("the number reaching the document from the record", () => {
  const customer = (over: Record<string, unknown>) => ({
    id: "c1", ownerId: "u1", company: "Desert Cloud FZ-LLC", ...over,
  });

  it("carries a foreign customer's taxId onto the document", () => {
    /* Before this, `billGstin` was filled from `customer.gstin` alone, so
       a customer who had given a TRN had it dropped on the way to the
       invoice. */
    const fields = documentFieldsFrom(
      customer({ country: "United Arab Emirates", taxId: "100123456700003" }) as never,
      { defaultCurrency: "INR" } as never,
    );
    expect(fields.billGstin).toBe("100123456700003");
  });

  it("still prefers a GSTIN where there is one", () => {
    const fields = documentFieldsFrom(
      customer({ country: "India", gstin: "07AAICT5606J1Z4", taxId: "should not win" }) as never,
      { defaultCurrency: "INR" } as never,
    );
    expect(fields.billGstin).toBe("07AAICT5606J1Z4");
  });

  it("leaves the row empty when the record holds neither", () => {
    const fields = documentFieldsFrom(
      customer({ country: "Singapore" }) as never,
      { defaultCurrency: "INR" } as never,
    );
    expect(fields.billGstin).toBe("");
  });
});
