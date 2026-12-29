import { describe, expect, it } from "vitest";
import {
  FX_TEMPLATE, INR_TEMPLATE, invoiceTemplateFor, planInvoiceWhatsApp, senderBody,
} from "./invoiceWhatsApp.mjs";
import { TEMPLATES } from "./whatsappTemplates.mjs";

/**
 * REPORTED: "tax invoices are not reaching customers on WhatsApp."
 *
 * They were not reaching Meta either. The send went to a relay keyed by
 * WA_SENDER_API_KEY, which is not set, and needed CRM_PUBLIC_URL to
 * build a public link for Meta to fetch, which is not set either — so
 * the handler returned 500 before any request was made. No response, no
 * error code, no wamid, because nothing ever left.
 *
 * These are checked against Meta's own facts of 29 Dec 2026:
 *   tax_invoice_notification  5 blanks + DOCUMENT header, amount BARE
 *   invoice_sent              4 blanks, no header, amount WITH currency
 */

const inr = (over = {}) => ({
  customerName: "Gateway Educonnect", invoiceNo: "TZ/INV/2026-27/0033",
  invoiceDate: "2026-12-29", amount: 118000, currency: "INR",
  dueDate: "2027-01-28", phone: "9810012345",
  ...over,
});

const aed = (over = {}) => inr({ currency: "AED", amount: 4500, ...over });

describe("which template an invoice goes out on", () => {
  it("sends a rupee invoice on tax_invoice_notification", () => {
    expect(invoiceTemplateFor("INR")).toBe(INR_TEMPLATE);
  });

  it("sends a dirham invoice on invoice_sent", () => {
    expect(invoiceTemplateFor("AED")).toBe(FX_TEMPLATE);
  });

  it("sends a dollar invoice on invoice_sent", () => {
    expect(invoiceTemplateFor("USD")).toBe(FX_TEMPLATE);
  });

  /* A blank currency on an Indian company's invoice is rupees. */
  it("treats a missing currency as rupees", () => {
    expect(invoiceTemplateFor("")).toBe(INR_TEMPLATE);
    expect(invoiceTemplateFor(undefined)).toBe(INR_TEMPLATE);
  });

  it("is not fooled by lower case or spacing", () => {
    expect(invoiceTemplateFor(" aed ")).toBe(FX_TEMPLATE);
    expect(invoiceTemplateFor("inr")).toBe(INR_TEMPLATE);
  });
});

describe("the rupee template: five blanks and the PDF", () => {
  it("builds exactly five values", () => {
    const plan = planInvoiceWhatsApp(inr(), { hasDocument: true });
    expect(plan.ok).toBe(true);
    expect(plan.values).toHaveLength(5);
    expect(TEMPLATES[INR_TEMPLATE].params).toHaveLength(5);
  });

  it("asks for the document header", () => {
    const plan = planInvoiceWhatsApp(inr(), { hasDocument: true });
    expect(plan.needsDocument).toBe(true);
  });

  /* THE APPROVED SENTENCE ALREADY SAYS INR. "for INR INR 1,18,000" is
     the kind of detail an accounts department screenshots. */
  it("sends the amount bare, with no currency word or symbol", () => {
    const plan = planInvoiceWhatsApp(inr(), { hasDocument: true });
    expect(plan.values[3]).toBe("1,18,000");
    expect(plan.values[3]).not.toMatch(/INR|₹/);
  });

  it("groups the amount Indian-style", () => {
    const plan = planInvoiceWhatsApp(inr({ amount: 221250 }), { hasDocument: true });
    expect(plan.values[3]).toBe("2,21,250");
  });

  it("puts the five values in Meta's order", () => {
    const plan = planInvoiceWhatsApp(inr(), { hasDocument: true });
    expect(plan.values[0]).toBe("Gateway Educonnect");
    expect(plan.values[1]).toBe("TZ/INV/2026-27/0033");
    expect(plan.values[2]).toMatch(/2026/);
    expect(plan.values[4]).toMatch(/2027/);
  });

  it("goes out in language en", () => {
    expect(planInvoiceWhatsApp(inr(), { hasDocument: true }).language).toBe("en");
  });

  it("names the file after the invoice", () => {
    const plan = planInvoiceWhatsApp(inr(), { hasDocument: true });
    expect(plan.filename).toBe("TZ-INV-2026-27-0033.pdf");
  });
});

describe("the PDF is not optional on the rupee template", () => {
  /* A document template sent without its file arrives as a message
     about a PDF that is not there. */
  it("refuses the send when no PDF is filed", () => {
    const plan = planInvoiceWhatsApp(inr(), { hasDocument: false });
    expect(plan.ok).toBe(false);
    expect(plan.why).toMatch(/upload it first/i);
  });

  it("says so in words, not as an error code", () => {
    const plan = planInvoiceWhatsApp(inr(), { hasDocument: false });
    expect(plan.why).not.toMatch(/13\d{4}/);
  });
});

describe("the foreign-currency template: four blanks, no header", () => {
  it("builds exactly four values", () => {
    const plan = planInvoiceWhatsApp(aed(), { hasDocument: false });
    expect(plan.ok).toBe(true);
    expect(plan.values).toHaveLength(4);
    expect(TEMPLATES[FX_TEMPLATE].params).toHaveLength(4);
  });

  it("does not ask for a document header it has not declared", () => {
    expect(planInvoiceWhatsApp(aed(), { hasDocument: false }).needsDocument).toBe(false);
  });

  /* Nothing precedes this blank in the approved wording, so a figure
     without its code tells a customer in Dubai nothing. */
  it("sends the amount carrying its currency code", () => {
    const plan = planInvoiceWhatsApp(aed(), { hasDocument: false });
    expect(plan.values[2]).toBe("AED 4,500");
  });

  it("carries USD the same way", () => {
    const plan = planInvoiceWhatsApp(aed({ currency: "USD", amount: 1250 }), {});
    expect(plan.values[2]).toBe("USD 1,250");
  });

  it("keeps the paise where there are any", () => {
    const plan = planInvoiceWhatsApp(aed({ currency: "USD", amount: 1250.5 }), {});
    expect(plan.values[2]).toBe("USD 1,250.50");
  });

  /* "USD 12,50,000" is not a sum anybody outside India reads. */
  it("groups a foreign amount the Western way", () => {
    const plan = planInvoiceWhatsApp(aed({ currency: "USD", amount: 1250000 }), {});
    expect(plan.values[2]).toBe("USD 1,250,000");
  });

  it("sends it without a PDF, which that template does not take", () => {
    expect(planInvoiceWhatsApp(aed(), { hasDocument: false }).ok).toBe(true);
  });
});

describe("what never leaves", () => {
  it("stops an invoice with no customer name", () => {
    const plan = planInvoiceWhatsApp(inr({ customerName: "" }), { hasDocument: true });
    expect(plan.ok).toBe(false);
    expect(plan.why).toMatch(/Customer name/i);
  });

  it("stops an invoice with no due date", () => {
    const plan = planInvoiceWhatsApp(inr({ dueDate: "" }), { hasDocument: true });
    expect(plan.ok).toBe(false);
    expect(plan.why).toMatch(/Due date/i);
  });

  it("names which box to fill, not that something is missing", () => {
    const plan = planInvoiceWhatsApp(inr({ invoiceNo: "" }), { hasDocument: true });
    expect(plan.why).toMatch(/Invoice number/i);
  });

  /* Meta refuses a parameter with a newline in it. */
  it("flattens a customer name that runs onto two lines", () => {
    const plan = planInvoiceWhatsApp(
      inr({ customerName: "Gateway\nEduconnect" }), { hasDocument: true },
    );
    expect(plan.ok).toBe(true);
    expect(plan.values[0]).not.toMatch(/[\n\r\t]/);
  });

  it("stops a number that is not a number", () => {
    const plan = planInvoiceWhatsApp(inr({ phone: "call me" }), { hasDocument: true });
    expect(plan.ok).toBe(false);
    expect(plan.why).toMatch(/WhatsApp number/i);
  });

  it("stops a number too short to be one", () => {
    const plan = planInvoiceWhatsApp(inr({ phone: "98100" }), { hasDocument: true });
    expect(plan.ok).toBe(false);
  });
});

describe("the number Meta is given", () => {
  it("puts 91 on a bare Indian ten-digit number", () => {
    expect(planInvoiceWhatsApp(inr({ phone: "9810012345" }), { hasDocument: true }).to)
      .toBe("919810012345");
  });

  it("strips the plus and the spaces", () => {
    expect(planInvoiceWhatsApp(inr({ phone: "+91 98100 12345" }), { hasDocument: true }).to)
      .toBe("919810012345");
  });

  it("leaves a UAE number its own country code", () => {
    expect(planInvoiceWhatsApp(aed({ phone: "+971 50 123 4567" }), {}).to)
      .toBe("971501234567");
  });

  it("never sends a + or a space", () => {
    const to = planInvoiceWhatsApp(inr({ phone: "+91 98100 12345" }), { hasDocument: true }).to;
    expect(to).toMatch(/^\d+$/);
  });
});

describe("the body the WhatsApp Sender is given", () => {
  const LINK = "https://crm.ttpldelhi.com/api/invoice-pdf?t=abc.def";

  it("carries the blanks as a flat array in order", () => {
    const body = senderBody(planInvoiceWhatsApp(inr(), { hasDocument: true }), LINK);
    expect(Array.isArray(body.variables)).toBe(true);
    expect(body.variables).toHaveLength(5);
    expect(body.variables[1]).toBe("TZ/INV/2026-27/0033");
  });

  it("names the customer and the template", () => {
    const body = senderBody(planInvoiceWhatsApp(inr(), { hasDocument: true }), LINK);
    expect(body.name).toBe("Gateway Educonnect");
    expect(body.template).toBe("tax_invoice_notification");
    expect(body.language).toBe("en");
    expect(body.to).toBe("919810012345");
  });

  it("says where it came from", () => {
    const body = senderBody(planInvoiceWhatsApp(inr(), { hasDocument: true }), LINK);
    expect(body.source).toBe("CRM invoice");
  });

  it("sends the header link and filename for the rupee template", () => {
    const body = senderBody(planInvoiceWhatsApp(inr(), { hasDocument: true }), LINK);
    expect(body.header).toEqual({ link: LINK, filename: "TZ-INV-2026-27-0033.pdf" });
  });

  /* A header sent to a template that declares none is refused outright. */
  it("sends no header key at all for the foreign-currency template", () => {
    const body = senderBody(planInvoiceWhatsApp(aed(), {}), "");
    expect(body.header).toBeUndefined();
    expect(body.variables).toHaveLength(4);
  });
});
