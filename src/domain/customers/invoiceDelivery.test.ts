import { describe, expect, it } from "vitest";
import {
  cleanPhone, deliveryReport, invoiceWhatsApp, planInvoiceDelivery,
  type InvoiceDeliveryFacts,
} from "./invoiceDelivery";

const facts = (over: Partial<InvoiceDeliveryFacts> = {}): InvoiceDeliveryFacts => ({
  invoiceNo: "TTPL/25-26/0142",
  amount: "Rs. 1,18,000.00",
  date: "10 Jan 2026",
  dueDate: "09 Feb 2026",
  us: "TechZoid Technologies",
  contact: "Rajesh Kumar",
  emailedTo: "rajesh@trident.example",
  ...over,
});

describe("the WhatsApp message that follows an uploaded invoice", () => {
  it("states the number, the amount and the due date", () => {
    const msg = invoiceWhatsApp(facts());
    expect(msg).toContain("Invoice TTPL/25-26/0142 dated 10 Jan 2026 for Rs. 1,18,000.00.");
    expect(msg).toContain("Payment is due by 09 Feb 2026.");
    expect(msg).toContain("Hello Rajesh,");
    expect(msg).toContain("TechZoid Technologies");
  });

  it("never claims the file is attached, because WhatsApp is not carrying it", () => {
    const msg = invoiceWhatsApp(facts()).toLowerCase();
    expect(msg).not.toContain("attach");
    expect(msg).not.toContain("find enclosed");
  });

  it("says which inbox the copy went to", () => {
    expect(invoiceWhatsApp(facts())).toContain("A copy has been emailed to rajesh@trident.example.");
  });

  it("promises the copy rather than naming an address when the email did not go", () => {
    const msg = invoiceWhatsApp(facts({ emailedTo: "" }));
    expect(msg).toContain("A copy will follow by email.");
    expect(msg).not.toContain("emailed to .");
  });

  it("leaves out a due date nobody set rather than printing a blank one", () => {
    const msg = invoiceWhatsApp(facts({ dueDate: "" }));
    expect(msg).not.toContain("Payment is due by");
    expect(msg).not.toMatch(/\n\n\n/);
  });

  it("greets a customer whose contact name we do not hold", () => {
    expect(invoiceWhatsApp(facts({ contact: "" }))).toContain("Hello there,");
  });

  it("still reads as a sentence when the invoice has no number on it", () => {
    const msg = invoiceWhatsApp(facts({ invoiceNo: "" }));
    expect(msg).toContain("Your invoice dated 10 Jan 2026 for Rs. 1,18,000.00.");
  });
});

describe("which channels the invoice can actually go on", () => {
  it("uses both when both are known", () => {
    const plan = planInvoiceDelivery({
      email: "accounts@trident.example", phone: "+91 98100 12345",
      wantEmail: true, wantWhatsApp: true,
    });
    expect(plan.channels).toEqual(["email", "whatsapp"]);
    expect(plan.blocked).toEqual([]);
  });

  it("says a missing mobile out loud rather than quietly sending one way", () => {
    const plan = planInvoiceDelivery({
      email: "accounts@trident.example", phone: "", wantEmail: true, wantWhatsApp: true,
    });
    expect(plan.channels).toEqual(["email"]);
    expect(plan.blocked[0]).toMatch(/no mobile number/i);
  });

  it("names a number WhatsApp cannot reach, and asks for the country code", () => {
    const plan = planInvoiceDelivery({
      email: "a@b.example", phone: "98100", wantEmail: true, wantWhatsApp: true,
    });
    expect(plan.channels).toEqual(["email"]);
    expect(plan.blocked[0]).toContain("98100");
    expect(plan.blocked[0]).toMatch(/country code/i);
  });

  it("refuses an address that is not one", () => {
    const plan = planInvoiceDelivery({
      email: "rajesh.trident.example", phone: "+919810012345", wantEmail: true, wantWhatsApp: true,
    });
    expect(plan.channels).toEqual(["whatsapp"]);
    expect(plan.blocked[0]).toContain("rajesh.trident.example");
  });

  it("leaves out a channel that was not asked for, and does not complain about it", () => {
    const plan = planInvoiceDelivery({
      email: "a@b.example", phone: "", wantEmail: true, wantWhatsApp: false,
    });
    expect(plan.channels).toEqual(["email"]);
    expect(plan.blocked).toEqual([]);
  });

  it("reads a mobile however it was typed", () => {
    expect(cleanPhone("+91 98100-12345")).toBe("919810012345");
    expect(cleanPhone("9810012345")).toBe("9810012345");
    expect(cleanPhone("98100")).toBe("");
    expect(cleanPhone(null)).toBe("");
  });
});

describe("what the accountant is told afterwards", () => {
  it("confirms both channels when both went", () => {
    const r = deliveryReport({
      emailed: "accounts@trident.example", whatsapped: "919810012345", failed: [], blocked: [],
    });
    expect(r.ok).toBe(true);
    expect(r.message).toBe("Invoice emailed to accounts@trident.example and sent on WhatsApp to 919810012345.");
  });

  it("reports the half that failed beside the half that went", () => {
    const r = deliveryReport({
      emailed: "accounts@trident.example", whatsapped: "",
      failed: [{ channel: "WhatsApp", error: "not connected yet" }], blocked: [],
    });
    expect(r.ok).toBe(false);
    expect(r.message).toContain("emailed to accounts@trident.example");
    expect(r.message).toContain("WhatsApp: not connected yet");
  });

  it("says nothing was sent, and why, when nothing was", () => {
    const r = deliveryReport({
      emailed: "", whatsapped: "", failed: [],
      blocked: ["This customer has no email address, so the invoice was not emailed."],
    });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^The invoice was not sent\./);
    expect(r.message).toContain("no email address");
  });
});
