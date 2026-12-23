import { describe, expect, it } from "vitest";
import {
  autoSendDecision, ccList, cleanPhone, deliveryReport, invoiceWhatsApp, MAX_CC, planInvoiceDelivery,
  standingCc,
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

describe("who else is copied on the invoice", () => {
  it("reads a list however it was typed", () => {
    expect(ccList("purchase@acme.example, finance@acme.example")).toEqual(
      ["purchase@acme.example", "finance@acme.example"]);
    expect(ccList("purchase@acme.example; finance@acme.example")).toEqual(
      ["purchase@acme.example", "finance@acme.example"]);
    expect(ccList("purchase@acme.example\nfinance@acme.example")).toEqual(
      ["purchase@acme.example", "finance@acme.example"]);
  });

  it("takes the address out of a paste from a mail client", () => {
    expect(ccList("<rahul@acme.example>")).toEqual(["rahul@acme.example"]);
  });

  it("skips anything that is not an address rather than failing on it", () => {
    expect(ccList("purchase@acme.example, not-an-address, finance@acme.example"))
      .toEqual(["purchase@acme.example", "finance@acme.example"]);
  });

  it("never copies the person it is addressed to", () => {
    /* A duplicate in one inbox, and a reply thread showing the same
       person twice. */
    expect(ccList("rajesh@acme.example, purchase@acme.example", "RAJESH@acme.example"))
      .toEqual(["purchase@acme.example"]);
  });

  it("lists nobody twice", () => {
    expect(ccList("a@b.example, A@B.example")).toEqual(["a@b.example"]);
  });

  it("keeps the spelling somebody typed", () => {
    /* The part before the @ is case-sensitive by the letter of the spec,
       and rewriting somebody's address is not our business. */
    expect(ccList("Purchase.Dept@Acme.example")).toEqual(["Purchase.Dept@Acme.example"]);
  });

  it("refuses to turn the field into a mailing list", () => {
    const many = Array.from({ length: 25 }, (_, i) => `p${i}@acme.example`).join(", ");
    expect(ccList(many)).toHaveLength(MAX_CC);
  });

  it("is empty for a field nobody filled in", () => {
    expect(ccList("")).toEqual([]);
    expect(ccList(null)).toEqual([]);
  });

  it("says who was copied, so a silent copy is never sent", () => {
    const r = deliveryReport({
      emailed: "rajesh@acme.example",
      whatsapped: "",
      failed: [],
      blocked: [],
      copied: ["purchase@acme.example"],
    });
    expect(r.message).toContain("emailed to rajesh@acme.example, copying purchase@acme.example");
  });
});

describe("whether an uploaded invoice goes out on its own", () => {
  const plan = (over: Partial<ReturnType<typeof planInvoiceDelivery>> = {}) => ({
    channels: ["email", "whatsapp"] as ("email" | "whatsapp")[], blocked: [], ...over,
  });

  it("sends, with nothing to ask, when there is somewhere to send", () => {
    expect(autoSendDecision({ on: true, canSend: true, plan: plan() }))
      .toEqual({ action: "send", reason: "" });
  });

  it("says so and stops when invoice mail is switched off", () => {
    /* Somebody chose that in Settings. Opening a dialog every time a bill
       is saved would argue with their own decision. */
    const d = autoSendDecision({ on: false, canSend: true, plan: plan() });
    expect(d.action).toBe("tell");
    expect(d.reason).toMatch(/switched off in Settings/);
  });

  it("asks, carrying the reason, when there is nowhere to send it", () => {
    const d = autoSendDecision({
      on: true, canSend: true,
      plan: plan({ channels: [], blocked: ["This customer has no email address, so the invoice was not emailed."] }),
    });
    expect(d.action).toBe("ask");
    expect(d.reason).toContain("no email address");
  });

  it("asks rather than failing silently when there is no server behind it", () => {
    const d = autoSendDecision({ on: true, canSend: false, plan: plan() });
    expect(d.action).toBe("ask");
    expect(d.reason).toMatch(/deployed site/);
  });

  it("still gives a reason when nothing explained the blockage", () => {
    const d = autoSendDecision({ on: true, canSend: true, plan: plan({ channels: [], blocked: [] }) });
    expect(d.action).toBe("ask");
    expect(d.reason).toBe("There is nowhere to send this invoice.");
  });

  it("sends on one channel when only one is reachable", () => {
    /* A missing mobile is reported by the plan, not a reason to hold the
       email back. */
    expect(autoSendDecision({
      on: true, canSend: true,
      plan: plan({ channels: ["email"], blocked: ["This customer has no mobile number, so nothing went by WhatsApp."] }),
    }).action).toBe("send");
  });
});

describe("the standing Cc on anything sent to a customer", () => {
  it("merges our own copy address with the customer's own people", () => {
    expect(standingCc({
      ours: "sales@techzoid.example",
      customer: "purchase@acme.example, finance@acme.example",
      to: "rajesh@acme.example",
    })).toEqual(["purchase@acme.example", "finance@acme.example", "sales@techzoid.example"]);
  });

  it("puts what somebody typed for this send ahead of the stored lists", () => {
    /* If the cap bites, the deliberate choice is the one to survive. */
    expect(standingCc({
      typed: "ceo@acme.example",
      ours: "sales@techzoid.example",
      customer: "purchase@acme.example",
    })[0]).toBe("ceo@acme.example");
  });

  it("still copies our own address when the customer has nobody", () => {
    expect(standingCc({ ours: "sales@techzoid.example" })).toEqual(["sales@techzoid.example"]);
  });

  it("copies the customer's people when we have no address of our own", () => {
    expect(standingCc({ customer: "purchase@acme.example" })).toEqual(["purchase@acme.example"]);
  });

  it("never copies the addressee, wherever their address came from", () => {
    expect(standingCc({
      customer: "rajesh@acme.example, purchase@acme.example",
      to: "RAJESH@acme.example",
    })).toEqual(["purchase@acme.example"]);
  });

  it("lists nobody twice when the same person is on both lists", () => {
    expect(standingCc({
      ours: "purchase@acme.example",
      customer: "purchase@acme.example",
    })).toEqual(["purchase@acme.example"]);
  });

  it("is empty when nothing is configured anywhere", () => {
    expect(standingCc({})).toEqual([]);
  });
});

/**
 * A receipt voucher goes out by the same route as an invoice — same
 * mailbox, same WhatsApp, same report — and was being announced as
 * "Invoice emailed to …" the moment it issued. The two documents mean
 * opposite things: an invoice asks to be paid, a receipt voucher says
 * money has already arrived. Telling somebody an invoice went out when a
 * receipt did invites exactly the wrong next move.
 */
describe("naming the document that actually went", () => {
  const sent = (noun?: string) =>
    deliveryReport({ emailed: "rajesh@trident.example", whatsapped: "", failed: [], blocked: [], noun }).message;

  it("still says Invoice when nothing else is named", () => {
    expect(sent()).toBe("Invoice emailed to rajesh@trident.example.");
    expect(sent("")).toBe("Invoice emailed to rajesh@trident.example.");
    expect(sent("   ")).toBe("Invoice emailed to rajesh@trident.example.");
  });

  it("says what it was given", () => {
    expect(sent("Receipt Voucher")).toBe("Receipt Voucher emailed to rajesh@trident.example.");
    expect(sent("Refund Voucher")).toMatch(/^Refund Voucher emailed/);
  });

  it("names it mid-sentence too, where it reads lowercase", () => {
    const nothingWent = (noun?: string) =>
      deliveryReport({ emailed: "", whatsapped: "", failed: [], blocked: [], noun }).message;
    expect(nothingWent()).toBe("The invoice was not sent.");
    expect(nothingWent("Receipt Voucher")).toBe("The receipt voucher was not sent.");
    expect(nothingWent("Refund Voucher")).toBe("The refund voucher was not sent.");
    /* An acronym keeps its capitals rather than being mangled. */
    expect(nothingWent("GST Invoice")).toBe("The GST invoice was not sent.");
  });

  it("keeps the failure attached to the right document", () => {
    const r = deliveryReport({
      emailed: "rajesh@trident.example", whatsapped: "",
      failed: [{ channel: "WhatsApp", error: "WhatsApp isn't connected yet." }],
      blocked: [], noun: "Receipt Voucher",
    });
    expect(r.ok).toBe(false);
    expect(r.message).toBe(
      "Receipt Voucher emailed to rajesh@trident.example. But WhatsApp: WhatsApp isn't connected yet.");
  });
});
