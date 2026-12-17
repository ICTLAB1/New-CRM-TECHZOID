import { describe, expect, it } from "vitest";

import {
  TAX_INVOICE_LANGUAGE, TAX_INVOICE_TEMPLATE,
  invoiceFilename, planTaxInvoice, safeVariable, senderNumber, senderRequest,
  templateAmount, templateDate,
} from "./taxInvoiceTemplate.mjs";

/**
 * The approved template's five values.
 *
 * Meta rejects a parameter containing a newline, a tab, four or more
 * consecutive spaces, or # and %. "INR" is already in the approved text,
 * so an amount carrying ₹ or "INR" would print it twice.
 */

const facts = (over = {}) => ({
  customerName: "Northwind Advisory Private Limited",
  invoiceNo: "TZ/INV/2026-27/0033",
  invoiceDate: "2026-12-17",
  amount: 1727258,
  dueDate: "2027-01-16",
  phone: "+91 98180 55519",
  ...over,
});

describe("the amount, as the template wants it", () => {
  it("groups the Indian way, with no symbol and no currency word", () => {
    expect(templateAmount(1727258)).toBe("17,27,258");
    expect(templateAmount(221250)).toBe("2,21,250");
    expect(templateAmount(12500)).toBe("12,500");
    expect(templateAmount(999)).toBe("999");
    expect(templateAmount(10000000)).toBe("1,00,00,000");
  });

  it("keeps paise where there are any", () => {
    /* Rounding on a tax document is a figure that disagrees with the PDF
       attached above it. */
    expect(templateAmount(1999.5)).toBe("1,999.50");
    expect(templateAmount(1999.05)).toBe("1,999.05");
  });

  it("gives nothing at all for a figure that is not one", () => {
    expect(templateAmount("")).toBe("");
    expect(templateAmount(null)).toBe("");
    expect(templateAmount(-5)).toBe("");
    expect(templateAmount("abc")).toBe("");
  });
});

describe("the dates", () => {
  it("read as a person writes them", () => {
    expect(templateDate("2026-12-17")).toBe("17 December 2026");
    expect(templateDate("2027-01-16")).toBe("16 January 2027");
    expect(templateDate("2026-12-17T10:00:00Z")).toBe("17 December 2026");
  });

  it("invent nothing", () => {
    expect(templateDate("")).toBe("");
    expect(templateDate("17/12/2026")).toBe("");
    expect(templateDate("2026-13-01")).toBe("");
  });
});

describe("what Meta will not accept in a value", () => {
  it("never lets a rupee sign or INR through", () => {
    expect(safeVariable("₹ 2,21,250")).toBe("2,21,250");
    expect(safeVariable("INR 2,21,250")).toBe("2,21,250");
    expect(safeVariable("inr 500")).toBe("500");
  });

  it("never lets a hash or a percent through", () => {
    expect(safeVariable("Invoice #399")).toBe("Invoice 399");
    expect(safeVariable("100% Pvt Ltd")).toBe("100 Pvt Ltd");
  });

  it("flattens newlines, tabs and runs of spaces", () => {
    expect(safeVariable("Acme\nIndia\tPvt    Ltd")).toBe("Acme India Pvt Ltd");
  });

  it("keeps an ordinary name as it is", () => {
    expect(safeVariable("Northwind Advisory Private Limited"))
      .toBe("Northwind Advisory Private Limited");
  });

  it("is applied to every one of the five", () => {
    const plan = planTaxInvoice(facts({ customerName: "A & B #2 Traders", invoiceNo: "TZ/INV#9" }));
    expect(plan.ok).toBe(true);
    for (const v of plan.variables) {
      expect(v).not.toMatch(/[#%₹]/);
      expect(v).not.toMatch(/\bINR\b/i);
      expect(v).not.toMatch(/[\r\n\t]/);
      expect(v).not.toMatch(/\s{4,}/);
    }
  });
});

describe("the file Meta downloads", () => {
  it("is the invoice number, with the slashes made safe", () => {
    expect(invoiceFilename("TZ/INV/2026-27/0033")).toBe("TZ-INV-2026-27-0033.pdf");
    expect(invoiceFilename("TTPL/2026-27/399")).toBe("TTPL-2026-27-399.pdf");
  });

  it("never comes back as just an extension", () => {
    expect(invoiceFilename("")).toBe("invoice.pdf");
    expect(invoiceFilename("///")).toBe("invoice.pdf");
  });
});

describe("the number it goes to", () => {
  it("is digits only, with the country code", () => {
    expect(senderNumber("+91 98180 55519")).toBe("919818055519");
    expect(senderNumber("9818055519")).toBe("919818055519");
    expect(senderNumber("919818055519")).toBe("919818055519");
  });

  it("refuses something that is not a number", () => {
    expect(senderNumber("")).toBe("");
    expect(senderNumber("12345")).toBe("");
    expect(senderNumber("not a phone")).toBe("");
  });
});

describe("planning the send", () => {
  it("fills the five values in the order the template wants", () => {
    const plan = planTaxInvoice(facts());
    expect(plan.ok).toBe(true);
    expect(plan.variables).toEqual([
      "Northwind Advisory Private Limited",
      "TZ/INV/2026-27/0033",
      "17 December 2026",
      "17,27,258",
      "16 January 2027",
    ]);
    expect(plan.template).toBe(TAX_INVOICE_TEMPLATE);
    expect(plan.language).toBe(TAX_INVOICE_LANGUAGE);
    expect(plan.to).toBe("919818055519");
    expect(plan.filename).toBe("TZ-INV-2026-27-0033.pdf");
  });

  it("refuses rather than sending a sentence with a hole in it", () => {
    /* "your tax invoice  dated  for INR " is what the customer would
       otherwise read. */
    expect(planTaxInvoice(facts({ dueDate: "" }))).toEqual({
      ok: false, missing: ["the payment due date"],
    });
    expect(planTaxInvoice(facts({ amount: null }))).toEqual({
      ok: false, missing: ["the invoice amount"],
    });
    expect(planTaxInvoice(facts({ customerName: "  " }))).toEqual({
      ok: false, missing: ["the customer's name"],
    });
  });

  it("refuses when there is no WhatsApp number", () => {
    expect(planTaxInvoice(facts({ phone: "" }))).toEqual({
      ok: false, missing: ["a WhatsApp number for this customer"],
    });
  });

  it("names everything that is missing, not just the first", () => {
    const plan = planTaxInvoice({ });
    expect(plan.ok).toBe(false);
    expect(plan.missing).toHaveLength(6);
  });

  it("builds the Sender's body without the key anywhere in it", () => {
    /* The key is read at the edge, where it can be checked for and never
       logged. A key that passes through a pure function ends up in a
       test fixture. */
    const plan = planTaxInvoice(facts());
    const body = senderRequest(plan, "https://crm.example/api/invoice-pdf?t=abc");
    expect(body).toEqual({
      to: "919818055519",
      name: "Northwind Advisory Private Limited",
      template: "tax_invoice_notification",
      language: "en",
      variables: plan.variables,
      header: {
        link: "https://crm.example/api/invoice-pdf?t=abc",
        filename: "TZ-INV-2026-27-0033.pdf",
      },
      source: "CRM",
    });
    expect(JSON.stringify(body)).not.toMatch(/api[-_]?key/i);
  });
});
