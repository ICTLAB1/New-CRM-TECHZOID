import { describe, expect, it } from "vitest";

import { DEFAULT_ACCOUNTANT_EMAIL, accountantEmail, billNotice } from "./billNotice";
import type { PurchaseBill } from "./purchaseBill";

/**
 * What the accountant is told when a vendor invoice is filed.
 *
 * ASKED FOR: "when purchase invoice is added here, it must automatically
 * go to kuldeep.k@techzoidtechnologies.com".
 *
 * The thing worth guarding is that the message is USABLE: every head the
 * purchase entry asks for, the file named when it is there, and said so
 * when it is not. Every vendor, number and figure below is invented.
 */

const bill = (over: Partial<PurchaseBill> = {}): PurchaseBill => ({
  id: "b1",
  ownerId: "u1",
  companyId: "co1",
  poId: "po1",
  poNumber: "TZ/PO/26-27/0007",
  vendorId: null,
  vendorName: "TEST Supplies - ignore",
  vendorGstin: "07AAACT0000A1Z5",
  invoiceNo: "TS/26-27/5512",
  invoiceDate: "2026-12-15",
  currency: "INR",
  taxableValue: 100000,
  cgst: 0,
  sgst: 0,
  igst: 18000,
  total: 118000,
  status: "open",
  payments: [],
  notes: "",
  ...over,
} as PurchaseBill);

describe("who a filed bill goes to", () => {
  it("goes to the accountant named in the request when nothing is set", () => {
    expect(accountantEmail({})).toBe("kuldeep.k@techzoidtechnologies.com");
    expect(accountantEmail(undefined)).toBe(DEFAULT_ACCOUNTANT_EMAIL);
  });

  it("goes where the settings say instead", () => {
    expect(accountantEmail({ accountantEmail: " accounts@example.test " })).toBe("accounts@example.test");
  });

  it("FALLS BACK RATHER THAN SENDING NOWHERE", () => {
    /* A blank setting means somebody cleared the field, not that the
       accountant should stop being told. Silently sending to nobody is
       the one failure nobody would notice. */
    expect(accountantEmail({ accountantEmail: "   " })).toBe(DEFAULT_ACCOUNTANT_EMAIL);
    expect(accountantEmail({ accountantEmail: 42 })).toBe(DEFAULT_ACCOUNTANT_EMAIL);
  });
});

describe("the notice itself", () => {
  it("names the invoice, the vendor and the order in the subject", () => {
    const { subject } = billNotice(bill());
    expect(subject).toContain("TS/26-27/5512");
    expect(subject).toContain("TEST Supplies - ignore");
    expect(subject).toContain("TZ/PO/26-27/0007");
  });

  it("carries every head the purchase entry asks for", () => {
    const { body } = billNotice(bill());
    expect(body).toContain("Invoice number: TS/26-27/5512");
    expect(body).toContain("15 Dec 2026");
    expect(body).toContain("Vendor GSTIN: 07AAACT0000A1Z5");
    expect(body).toContain("Taxable value: ₹1,00,000");
    expect(body).toContain("IGST: ₹18,000");
    expect(body).toContain("Invoice total: ₹1,18,000");
    expect(body).toContain("Tax: IGST");
  });

  it("leaves out the heads that are nil, so nothing reads as a zero charge", () => {
    const { body } = billNotice(bill());
    expect(body).not.toContain("CGST");
    expect(body).not.toContain("SGST");
  });

  it("names the attached file", () => {
    const { body } = billNotice(bill(), { attachmentName: "TS-5512.pdf" });
    expect(body).toContain("attached as TS-5512.pdf");
  });

  it("SAYS WHEN THERE IS NO FILE ON IT", () => {
    /* A bill can be filed before its PDF arrives, and the accountant
       cannot make the entry without it. A notice that just left the
       attachment off would send them hunting for a file nobody has. */
    const { body } = billNotice(bill());
    expect(body).toContain("has not been uploaded yet");
    expect(body).not.toContain("attached as");
  });

  it("REPEATS BOTH FIGURES WHEN THE INVOICE DOES NOT FOOT", () => {
    /* Vendors do print invoices whose heads do not add to the total. The
       bill is still filed, and neither number is quietly picked over the
       other: the accountant decides. */
    const { body } = billNotice(bill({ total: 120000 }));
    expect(body).toContain("Invoice total: ₹1,20,000");
    expect(body).toContain("₹1,18,000");
    expect(body).toContain("not what the invoice totals");
  });

  it("says nothing about the arithmetic when it is right", () => {
    expect(billNotice(bill()).body).not.toContain("not what the invoice totals");
  });

  it("passes on the note somebody typed, and who filed it", () => {
    const { body } = billNotice(bill({ notes: "Short shipped, 2 units to follow." }), { filedBy: "A Tester" });
    expect(body).toContain("Short shipped, 2 units to follow.");
    expect(body).toContain("Filed in the CRM by A Tester.");
  });

  it("says the same words in the HTML, with nothing able to break out of it", () => {
    const { body, html } = billNotice(bill({ vendorName: "A <script>alert(1)</script> Supplier" }));
    expect(body).toContain("<script>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("TS/26-27/5512");
  });

  it("still reads when the invoice has no number on it yet", () => {
    const { subject, body } = billNotice(bill({ invoiceNo: "" }));
    expect(subject).toContain("(no number on it)");
    expect(body).toContain("(no number on it)");
  });
});
