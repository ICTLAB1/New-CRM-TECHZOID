import { describe, expect, it } from "vitest";
import { approvedMessagesFor, sentMessageFor } from "./documentWhatsApp";

describe("which approved messages a document may send", () => {
  it("offers a quotation its own two", () => {
    const { templates, recordType } = approvedMessagesFor("quotation");
    expect(templates).toEqual(["quotation_sent", "quotation_followup"]);
    expect(recordType).toBe("quote");
  });

  it("offers a proforma its own three, sending first", () => {
    const { templates, recordType } = approvedMessagesFor("proforma");
    expect(templates).toEqual(["proforma_sent", "proforma_followup", "proforma_advance_reminder"]);
    expect(recordType).toBe("proforma");
  });

  /* THE RULE THIS FILE EXISTS FOR. A customer asked to pay against a
     proforma must not be told they have received a quotation: it invites
     them to treat a bill as a price still open to negotiation, and the
     mistake only ever shows up in somebody else's inbox. */
  it("never lets a proforma borrow the quotation's wording, or the other way about", () => {
    for (const t of approvedMessagesFor("proforma").templates) {
      expect(t, t).not.toContain("quotation");
    }
    for (const t of approvedMessagesFor("quotation").templates) {
      expect(t, t).not.toContain("proforma");
    }
  });

  /* An invoice's reminders come from the Payment tracker, which knows what
     is still owed; a purchase order goes to a vendor, not a customer. */
  it("gives an invoice and a purchase order no button at all", () => {
    for (const docType of ["invoice", "purchase_order", "challan", ""]) {
      expect(approvedMessagesFor(docType).templates, docType).toEqual([]);
      expect(approvedMessagesFor(docType).recordType, docType).toBe("");
    }
  });

  /* The figure comes from the screen that drew the document, because that
     is the only place the total exists. Asking for it where no message
     names one would put a number on screen that nothing reads. */
  it("asks the screen for the figure only where a message names one", () => {
    expect(approvedMessagesFor("proforma").needsAmount).toBe(true);
    expect(approvedMessagesFor("quotation").needsAmount).toBe(false);
    expect(approvedMessagesFor("invoice").needsAmount).toBe(false);
  });
});

describe("the message sent when the customer gets the document", () => {
  it("is the right one for each document that has one", () => {
    expect(sentMessageFor("quotation")).toBe("quotation_sent");
    expect(sentMessageFor("proforma")).toBe("proforma_sent");
  });

  it("is nothing where the document has no approved message", () => {
    expect(sentMessageFor("invoice")).toBe("");
    expect(sentMessageFor("purchase_order")).toBe("");
  });
});

/* NEVER BOTH HALVES OF A PAIR ON ONE SCREEN. Meta holds two approved
   wordings for the advance reminder -- one with ₹ in the sentence, one
   taking the code in the blank -- and the document says which is true of
   it. Two buttons differing in nothing visible would be a coin toss over
   what currency a customer is told they owe. */
describe("a document in a currency its rupee wording cannot describe", () => {
  it("offers the rupee advance reminder for an INR proforma, and only that", () => {
    const { templates } = approvedMessagesFor("proforma", "INR");
    expect(templates).toContain("proforma_advance_reminder");
    expect(templates).not.toContain("proforma_advance_reminder_fx");
  });

  it("offers the currency-carrying one for a dollar or dirham proforma", () => {
    for (const code of ["USD", "AED"]) {
      const { templates } = approvedMessagesFor("proforma", code);
      expect(templates, code).toContain("proforma_advance_reminder_fx");
      expect(templates, code).not.toContain("proforma_advance_reminder");
    }
  });

  it("treats a proforma with no currency as rupees", () => {
    for (const code of ["", undefined as unknown as string]) {
      const { templates } = approvedMessagesFor("proforma", code);
      expect(templates).toContain("proforma_advance_reminder");
      expect(templates).not.toContain("proforma_advance_reminder_fx");
    }
  });

  it("leaves the messages that have no second half alone, in every currency", () => {
    for (const code of ["INR", "USD", "AED"]) {
      expect(approvedMessagesFor("proforma", code).templates, code)
        .toEqual(expect.arrayContaining(["proforma_sent", "proforma_followup"]));
      expect(approvedMessagesFor("quotation", code).templates, code)
        .toEqual(["quotation_sent", "quotation_followup"]);
    }
  });

  /* And the count never changes: one of the pair, always. */
  it("offers the same number of buttons whatever the currency", () => {
    const n = approvedMessagesFor("proforma", "INR").templates.length;
    expect(approvedMessagesFor("proforma", "USD").templates).toHaveLength(n);
    expect(approvedMessagesFor("proforma", "AED").templates).toHaveLength(n);
  });
});
