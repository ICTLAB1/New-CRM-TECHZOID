import { describe, expect, it } from "vitest";
import {
  DEFAULT_INVOICE_EMAIL, decideInvoiceEmail, dueLine, markInvoiceEmailed,
  readInvoiceEmail, renderInvoiceEmail, settlementOf,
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
    const own = {
      subject: "Your invoice {invoiceNo}", body: "Hello {Name}, {amount} please.",
      paidSubject: DEFAULT_INVOICE_EMAIL.paidSubject, paidBody: DEFAULT_INVOICE_EMAIL.paidBody,
    };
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

/**
 * REPORTED, of an invoice already settled by an advance: "this email
 * showing payment due when we have already settled the advance payment
 * against this invoice ... this mail must be like, thank you for the
 * advance payment ... the order is complete."
 */
describe("an invoice that has already been paid", () => {
  const paidFields = {
    contact: "Rajesh Kumar", company: "Northwind", invoiceNo: "TTPL/2026-27/399",
    amount: "Rs. 2,21,250.00", date: "17 Dec 2026", dueDate: "16 Jan 2027",
    us: "TechZoid Technologies Private Limited",
  };

  it("knows settled from part paid from owed", () => {
    expect(settlementOf({ amount: 221250, paid: 221250 })).toBe("settled");
    expect(settlementOf({ amount: 221250, paid: 100000 })).toBe("part");
    expect(settlementOf({ amount: 221250, paid: 0 })).toBe("due");
    /* A hundredth short is paid, not outstanding by a rounding error. */
    expect(settlementOf({ amount: 100, paid: 99.999 })).toBe("settled");
    /* An invoice of nil is a data fault, not a paid invoice. */
    expect(settlementOf({ amount: 0, paid: 0 })).toBe("due");
  });

  it("thanks them and never asks for the money again", () => {
    const mail = renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, { ...paidFields, settlement: "settled" });
    expect(mail.body).toMatch(/Thank you for your payment/);
    expect(mail.body).toMatch(/settled in full/);
    expect(mail.body).toMatch(/your order is complete/);
    /* THE FAULT ITSELF: the due date must not appear anywhere. */
    expect(mail.body).not.toMatch(/Payment is due/);
    expect(mail.body).not.toMatch(/16 Jan 2027/);
    expect(mail.subject).toMatch(/received with thanks/);
  });

  it("still attaches and still asks how we did", () => {
    /* The settled letter is a different letter, not a shorter one. */
    const mail = renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, { ...paidFields, settlement: "settled" });
    expect(mail.body).toMatch(/TTPL\/2026-27\/399/);
    expect(mail.body).toMatch(/Rs\. 2,21,250\.00/);
    expect(mail.body).toMatch(/Google:/);
  });

  it("names both figures on a part-paid invoice", () => {
    const mail = renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, {
      ...paidFields, settlement: "part",
      paid: "Rs. 1,00,000.00", balance: "Rs. 1,21,250.00",
    });
    expect(mail.body).toMatch(/We have received Rs\. 1,00,000\.00, with thanks\./);
    expect(mail.body).toMatch(/balance of Rs\. 1,21,250\.00 is due by 16 Jan 2027/);
    expect(mail.subject).not.toMatch(/received with thanks/);
  });

  it("does not invent a due date for a part-paid invoice that has none", () => {
    const mail = renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, {
      ...paidFields, dueDate: "", settlement: "part",
      paid: "Rs. 1,00,000.00", balance: "Rs. 1,21,250.00",
    });
    expect(mail.body).toMatch(/balance of Rs\. 1,21,250\.00 is still outstanding/);
    expect(mail.body).not.toMatch(/due by/);
  });

  it("leaves an unpaid invoice exactly as it was", () => {
    const mail = renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, { ...paidFields, settlement: "due" });
    expect(mail.body).toMatch(/Thank you for your business/);
    expect(mail.body).toMatch(/Payment is due by 16 Jan 2027\./);
  });

  it("treats an email with no settlement stated as one that is owed", () => {
    /* Older callers must not start thanking people who have not paid. */
    expect(renderInvoiceEmail(DEFAULT_INVOICE_EMAIL, paidFields).body)
      .toMatch(/Payment is due by 16 Jan 2027\./);
  });
});
