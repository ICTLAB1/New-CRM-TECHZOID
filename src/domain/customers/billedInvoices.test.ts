import { describe, expect, it } from "vitest";
import {
  documentsForCustomer, openableDocuments, type BilledInvoice,
} from "./documents";
import type { SalesDocument } from "../documents/create";

/**
 * "Not able to see the Invoice uploaded." Reported again and again, and
 * the panel looked perfectly correct every time somebody read it.
 *
 * The customer's header tile said INVOICED 1 · ₹71,980 and the list
 * underneath — titled "Quotations, proformas and invoices" — showed
 * seven rows, none of them an invoice. The two were answering the same
 * question from different tables: the tile counts `payment_bills`, where
 * nearly every real invoice is raised, and the list was built from the
 * three SalesDocument tables, which do not include it.
 *
 * So the invoice was never missing. It was never asked for.
 */

const doc = (over: Partial<SalesDocument> = {}): SalesDocument => ({
  id: "d1",
  number: "TZ/QT/2026-27/0333",
  customerId: "c1",
  date: "2026-12-23",
  status: "Sent",
  currency: "INR",
  lines: [{ desc: "Microsoft 365", qty: 1, rate: 1000, taxRate: 18 }],
  ...over,
} as SalesDocument);

const bill = (over: Partial<BilledInvoice> = {}): BilledInvoice => ({
  id: "b1",
  invoiceNo: "TTPL/2026-27/412",
  invoiceDate: "2026-12-29",
  amount: 71980,
  currency: "INR",
  status: "open",
  balance: 71980,
  ...over,
});

describe("the customer's invoices", () => {
  it("shows an invoice raised in the payment tracker", () => {
    const rows = documentsForCustomer("c1", { quotations: [doc()] }, "Delhi", [bill()]);
    const invoice = rows.find((r) => r.number === "TTPL/2026-27/412");
    expect(invoice, "the invoice the header tile counts is missing from the list").toBeTruthy();
    expect(invoice!.kind).toBe("Tax invoice");
    expect(invoice!.amount).toBe("71980");
    expect(invoice!.source).toBe("bill");
  });

  it("puts it in date order with everything else", () => {
    const rows = documentsForCustomer("c1", { quotations: [doc()] }, "Delhi", [bill()]);
    /* 29 Dec beats 23 Dec, and the list is newest first. */
    expect(rows[0]?.number).toBe("TTPL/2026-27/412");
  });

  /* The question actually asked of an invoice. */
  it("says whether it was settled", () => {
    const [open] = documentsForCustomer("c1", {}, "Delhi", [bill()]);
    expect(open?.status).toBe("Issued");

    const [paid] = documentsForCustomer("c1", {}, "Delhi", [bill({ balance: 0 })]);
    expect(paid?.status).toBe("Paid");

    const [off] = documentsForCustomer("c1", {}, "Delhi",
      [bill({ status: "written_off", balance: 500 })]);
    expect(off?.status).toBe("Written off");
  });

  it("keeps its own currency", () => {
    const [row] = documentsForCustomer("c1", {}, "Delhi", [bill({ currency: "AED" })]);
    expect(row?.currency).toBe("AED");
  });

  /* One invoice, one row: a tax invoice raised as a document and also
     tracked as a bill would otherwise make the customer look doubly
     invoiced. */
  it("does not list the same invoice twice", () => {
    const asDocument = doc({ id: "inv1", number: "TTPL/2026-27/412", date: "2026-12-29" });
    const rows = documentsForCustomer("c1", { invoices: [asDocument] }, "Delhi", [bill()]);
    const matches = rows.filter((r) => r.number === "TTPL/2026-27/412");
    expect(matches).toHaveLength(1);
    /* The document wins: it is the one that can be opened and reprinted. */
    expect(matches[0]?.source).toBe("invoice");
  });

  it("matches the number regardless of case or stray spacing", () => {
    const asDocument = doc({ id: "inv1", number: "  ttpl/2026-27/412 ", date: "2026-12-29" });
    const rows = documentsForCustomer("c1", { invoices: [asDocument] }, "Delhi", [bill()]);
    expect(rows.filter((r) => /412$/i.test(r.number.trim()))).toHaveLength(1);
  });

  it("still lists a bill that bills no document", () => {
    const rows = documentsForCustomer("c1", { quotations: [] }, "Delhi", [bill()]);
    expect(rows).toHaveLength(1);
  });

  it("leaves the other document types exactly as they were", () => {
    const withBills = documentsForCustomer("c1", { quotations: [doc()] }, "Delhi", [bill()]);
    const without = documentsForCustomer("c1", { quotations: [doc()] }, "Delhi", []);
    expect(without).toHaveLength(1);
    expect(withBills.filter((r) => r.source === "quotation")).toEqual(without);
  });
});

describe("what may be filed against", () => {
  /* An invoice is filed against a quotation or a proforma. Offering the
     customer's other invoices would let one be filed against another. */
  it("never offers a bill", () => {
    const rows = documentsForCustomer("c1", { quotations: [doc()] }, "Delhi", [bill()]);
    const offered = openableDocuments(rows);
    expect(rows.some((r) => r.source === "bill")).toBe(true);
    /* Read back as plain strings: the compiler already knows a bill
       cannot be in here — which is the other half of the guarantee —
       so comparing against the literal is rejected as impossible. */
    expect(offered.map((r) => String(r.source))).not.toContain("bill");
    expect(offered).toHaveLength(1);
  });

  it("keeps every document that does have a screen behind it", () => {
    const rows = documentsForCustomer("c1", {
      quotations: [doc()],
      proformas: [doc({ id: "p1", number: "TZ/PI/2026-27/0036", date: "2026-12-28" })],
    }, "Delhi", [bill()]);
    expect(openableDocuments(rows).map((r) => r.source).sort())
      .toEqual(["proforma", "quotation"]);
  });
});
