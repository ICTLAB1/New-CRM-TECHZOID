import { describe, expect, it } from "vitest";
import {
  DEFAULT_INVOICE_EMAIL, decideInvoiceEmail, dueLine, markInvoiceEmailed,
  readInvoiceEmail, renderInvoiceEmail,
} from "./invoiceEmail";

/**
 * ASKED FOR: the accountant adds an invoice and the customer immediately
 * gets it, with a request for feedback in the same email.
 *
 * The risk is the opposite of the feature: an email that goes too early,
 * or twice, with a number the customer has already seen.
 */

const issued = { status: "Issued", billEmail: "accounts@acme.example" };

describe("when the invoice goes out", () => {
  it("GOES THE MOMENT IT IS MARKED ISSUED", () => {
    expect(decideInvoiceEmail({ status: "Draft", billEmail: issued.billEmail }, issued, true).send).toBe(true);
  });

  it("NEVER SENDS A DRAFT", () => {
    /* An accountant saves, then spots a wrong rate. Until they say
       Issued, nothing has left the building. */
    expect(decideInvoiceEmail(null, { status: "Draft", billEmail: issued.billEmail }, true).send).toBe(false);
    expect(decideInvoiceEmail({ status: "Draft" }, { status: "Draft", billEmail: issued.billEmail }, true).send).toBe(false);
  });

  it("does not send a cancelled one", () => {
    expect(decideInvoiceEmail({ status: "Issued" }, { status: "Cancelled", billEmail: issued.billEmail }, true).send).toBe(false);
  });

  it("SENDS ONCE AND ONLY ONCE, however the status is moved about", () => {
    /* Issued → Draft → Issued is a correction, not a second invoice. */
    const sent = markInvoiceEmailed(issued, issued.billEmail, 1_000);
    expect(decideInvoiceEmail({ status: "Draft" }, sent, true).send).toBe(false);
    expect(decideInvoiceEmail({ status: "Issued" }, sent, true).send).toBe(false);
  });

  it("does not send again when an issued invoice is merely edited", () => {
    expect(decideInvoiceEmail({ status: "Issued", billEmail: issued.billEmail }, issued, true).send).toBe(false);
  });

  it("SAYS SO WHEN THERE IS NO ADDRESS, rather than failing silently", () => {
    /* An invoice that never reached the customer, with nobody told, is
       the exact failure this feature exists to prevent. */
    const d = decideInvoiceEmail({ status: "Draft" }, { status: "Issued", billEmail: "" }, true);
    expect(d.send).toBe(false);
    expect(d.reason).toContain("no email address");
  });

  it("refuses an address that is not one", () => {
    expect(decideInvoiceEmail({ status: "Draft" }, { status: "Issued", billEmail: "accounts at acme" }, true).send)
      .toBe(false);
  });

  it("stays quiet when the whole thing is switched off", () => {
    const d = decideInvoiceEmail({ status: "Draft" }, issued, false);
    expect(d.send).toBe(false);
    expect(d.reason).toBe("");
  });
});

describe("what the customer reads", () => {
  const fields = {
    contact: "Rajesh Kumar", company: "Acme Manufacturing India Pvt Ltd",
    invoiceNo: "TZ/INV/2627/0188", amount: "Rs. 1,18,000.00",
    date: "17 Dec 2026", dueDate: "16 Jan 2027",
    us: "TechZoid Technologies Private Limited",
  };
  const mail = (t = DEFAULT_INVOICE_EMAIL) => renderInvoiceEmail(t, fields);

  it("greets them by their first name", () => {
    expect(mail().body.startsWith("Hi Rajesh,")).toBe(true);
  });

  it("names the invoice, the date and the amount", () => {
    const { subject, body } = mail();
    expect(subject).toBe("Invoice TZ/INV/2627/0188 from TechZoid Technologies Private Limited");
    expect(body).toContain("invoice TZ/INV/2627/0188 dated 17 Dec 2026");
    expect(body).toContain("Rs. 1,18,000.00");
  });

  it("ASKS FOR FEEDBACK IN THE SAME EMAIL, with the review links", () => {
    const { body } = mail();
    expect(body).toContain("how did we do");
    expect(body).toContain("Google: ");
    expect(body).toContain("Trustpilot: ");
  });

  it("invites a correction, because the first reply to a wrong invoice should come to us", () => {
    expect(mail().body).toContain("does not look right");
  });

  it("STATES A DUE DATE ONLY WHEN THERE IS ONE", () => {
    /* "Payment is due by —" reads as a mistake, and inventing a date
       states a term nobody agreed. */
    expect(dueLine("16 Jan 2027")).toBe("Payment is due by 16 Jan 2027.");
    expect(dueLine("")).toBe("");
    expect(renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, { ...fields, dueDate: "" }).body)
      .not.toContain("Payment is due");
  });

  it("leaves no hole where a missing line was", () => {
    const body = renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, { ...fields, dueDate: "" }).body;
    expect(body).not.toMatch(/\n\n\n/);
  });

  it("manages without a contact name", () => {
    expect(renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, { ...fields, contact: "" }).body.startsWith("Hi there,"))
      .toBe(true);
  });

  it("uses an Admin's own wording when they have written some", () => {
    const own = { subject: "Your invoice {invoiceNo}", body: "Hello {Name}, {amount} please." };
    expect(mail(own)).toEqual({
      subject: "Your invoice TZ/INV/2627/0188",
      body: "Hello Rajesh, Rs. 1,18,000.00 please.",
    });
  });
});

describe("the setting", () => {
  it("is ON for a workspace that has never opened the panel", () => {
    expect(readInvoiceEmail({}).on).toBe(true);
    expect(readInvoiceEmail(null).on).toBe(true);
  });

  it("is off only when somebody turned it off", () => {
    expect(readInvoiceEmail({ invoiceEmail: { on: false } }).on).toBe(false);
  });

  it("GIVES BACK THE DEFAULT WORDING when the box has been cleared", () => {
    /* An empty template would send an empty email, which is worse than
       sending the wording that shipped. */
    const t = readInvoiceEmail({ invoiceEmail: { subject: "", body: "   " } }).template;
    expect(t.subject).toBe(DEFAULT_INVOICE_EMAIL.subject);
    expect(t.body).toBe(DEFAULT_INVOICE_EMAIL.body);
  });
});
