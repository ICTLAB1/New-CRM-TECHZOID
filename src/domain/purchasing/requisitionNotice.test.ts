import { describe, expect, it } from "vitest";
import {
  WHATSAPP_LINES, cleanPhone, lineLabel, planSend, requisitionNotice,
} from "./requisitionNotice";
import type { Requisition } from "./requisition";

/**
 * ASKED FOR: "purchase team raise a requisition to purchase products, and
 * all vendors gets an email and WhatsApp confirmation, to send their best
 * prices."
 *
 * The same facts go down both channels, because a vendor who gets both
 * must see one enquiry and not two.
 */

const REQ: Requisition = {
  id: "req-1", ownerId: "u1", number: "TZ/REQ/2627/0001", state: "sent",
  closesAt: "2026-12-22", currency: "INR",
  customerId: "c-99", customerName: "Acme Manufacturing India Pvt Ltd",
  privateNotes: "Acme will pay 30 days — do not tell the vendor",
  notes: "Delivery to Noida. Bulk quantities repeat monthly.",
  lines: [
    { id: "l1", desc: "HP EliteBook 840 G11", sku: "9G0K8PT", qty: 10, unit: "Nos." },
    { id: "l2", desc: "Microsoft 365 Business Standard", sku: "CFQ7TTC0LDPB:1P1Y:Annual", qty: 25, unit: "User" },
  ],
};

const notice = (over: Partial<Parameters<typeof requisitionNotice>[0]> = {}) =>
  requisitionNotice({
    req: REQ,
    companyName: "TechZoid Technologies Private Limited",
    buyerName: "Abhinav Jain",
    buyerPhone: "+91 98100 12345",
    link: "https://crm.ttpldelhi.com/v/abc123",
    vendorName: "Redington",
    ...over,
  });

describe("what the vendor is sent", () => {
  it("names every item with its quantity and part number", () => {
    const { body } = notice();
    expect(body).toContain("1. 10 Nos. x HP EliteBook 840 G11 (9G0K8PT)");
    expect(body).toContain("2. 25 User x Microsoft 365 Business Standard (CFQ7TTC0LDPB:1P1Y:Annual)");
  });

  it("asks for a price by the date, and gives them the link", () => {
    const { body } = notice();
    expect(body).toContain("Please send your prices by 22 Dec 2026.");
    expect(body).toContain("https://crm.ttpldelhi.com/v/abc123");
  });

  it("NEVER NAMES THE CUSTOMER, in either channel", () => {
    /* A distributor who learns whose order this is has been handed the
       one thing a reseller sells. Some of them sell direct.
       WHAT THIS PROVES is that no customer detail appears in the output,
       not that the strip in requisitionNotice is doing the work — today
       nothing below it reads those fields, so the strip is a guard for
       the next line somebody adds. requisitionForVendor is held to its
       own contract in requisition.test.ts. */
    const { subject, body, whatsapp } = notice();
    for (const text of [subject, body, whatsapp]) {
      expect(text).not.toContain("Acme");
      expect(text).not.toContain("30 days");
    }
  });

  it("NEVER CALLS ITSELF AN ORDER", () => {
    const { body, whatsapp } = notice();
    expect(body).toContain("not an order");
    expect(whatsapp).toContain("not an order");
    expect(body.toLowerCase()).not.toContain("purchase order");
    expect(body.toLowerCase()).not.toContain("confirmed");
  });

  it("asks for the things that make two prices comparable", () => {
    expect(notice().body).toContain("GST rate");
    expect(notice().body).toContain("delivery time in working days");
    expect(notice().body).toContain("freight");
  });

  it("does not mention who else was asked", () => {
    const { body, whatsapp } = notice();
    expect(body.toLowerCase()).not.toContain("other vendor");
    expect(whatsapp.toLowerCase()).not.toContain("other vendor");
  });

  it("says the same things on WhatsApp, in fewer words", () => {
    const { body, whatsapp } = notice();
    expect(whatsapp).toContain("TechZoid Technologies Private Limited");
    expect(whatsapp).toContain("HP EliteBook 840 G11");
    expect(whatsapp).toContain("https://crm.ttpldelhi.com/v/abc123");
    expect(whatsapp.length).toBeLessThan(body.length);
  });

  it("STOPS LISTING ON WHATSAPP and says how many more", () => {
    /* A message that scrolls for a minute on a phone is not read. */
    const many: Requisition = {
      ...REQ,
      lines: Array.from({ length: 11 }, (_, i) => ({ id: `l${i}`, desc: `Item ${i}`, qty: 1 })),
    };
    const { whatsapp } = notice({ req: many });
    expect(whatsapp).toContain("...and 5 more items");
    expect(whatsapp.split("\n").filter((l) => /^\d+\. /.test(l))).toHaveLength(WHATSAPP_LINES);
  });

  it("carries the buyer's own note to the vendor, but never the private one", () => {
    const { body } = notice();
    expect(body).toContain("Delivery to Noida");
    expect(body).not.toContain("do not tell the vendor");
  });

  it("greets a vendor by name, and manages without one", () => {
    expect(notice().body.startsWith("Dear Redington,")).toBe(true);
    expect(notice({ vendorName: undefined }).body.startsWith("Dear Sir / Madam,")).toBe(true);
  });

  it("says what it is in the subject line, which is all some people read", () => {
    expect(notice().subject).toBe(
      "TechZoid Technologies Private Limited: price request TZ/REQ/2627/0001 — 2 items",
    );
  });
});

describe("one item reads as one item", () => {
  it("names it in the subject rather than counting to one", () => {
    const single = { ...REQ, lines: [REQ.lines[0]!] };
    expect(notice({ req: single }).subject).toContain("10 Nos. x HP EliteBook 840 G11");
  });
});

describe("the quantity and unit", () => {
  it("reads as somebody would say it", () => {
    expect(lineLabel({ id: "x", desc: "Laptop", qty: 10, unit: "Nos." })).toBe("10 Nos. x Laptop");
    expect(lineLabel({ id: "x", desc: "Laptop", qty: 1 })).toBe("1 x Laptop");
  });

  it("never says nothing at all", () => {
    expect(lineLabel({ id: "x", desc: "", qty: 0 })).toBe("1 x Item");
  });
});

describe("phone numbers as WhatsApp needs them", () => {
  it("adds India's country code to a ten-digit number", () => {
    expect(cleanPhone("98100 12345")).toBe("919810012345");
    expect(cleanPhone("+91 98100 12345")).toBe("919810012345");
  });

  it("leaves an international number alone", () => {
    expect(cleanPhone("+971 50 123 4567")).toBe("971501234567");
  });

  it("REFUSES SOMETHING THAT IS NOT A NUMBER rather than sending into the void", () => {
    expect(cleanPhone("call the office")).toBe("");
    expect(cleanPhone("12345")).toBe("");
    expect(cleanPhone("")).toBe("");
  });
});

describe("who the requisition goes to", () => {
  const vendor = (id: string, contacts: Array<{ email?: string; phone?: string; forQuotes?: boolean }>) =>
    ({ id, name: id.toUpperCase(), contacts });

  it("SENDS BOTH WAYS when it can, because the point is that one is read", () => {
    const plan = planSend([vendor("v1", [{ email: "sales@v1.com", phone: "+91 98100 11111" }])]);
    expect(plan.reachable[0]).toMatchObject({
      emails: ["sales@v1.com"], phones: ["919810011111"],
    });
  });

  it("uses the contacts marked for quotes when somebody has marked them", () => {
    const plan = planSend([vendor("v1", [
      { email: "accounts@v1.com" },
      { email: "sales@v1.com", forQuotes: true },
    ])]);
    expect(plan.reachable[0]!.emails).toEqual(["sales@v1.com"]);
  });

  it("folds a duplicate address into one message", () => {
    const plan = planSend([vendor("v1", [
      { email: "Sales@V1.com" }, { email: "sales@v1.com" },
    ])]);
    expect(plan.reachable[0]!.emails).toHaveLength(1);
  });

  it("still sends to a vendor with only one of the two", () => {
    const plan = planSend([
      vendor("v1", [{ email: "sales@v1.com" }]),
      vendor("v2", [{ phone: "+91 98100 22222" }]),
    ]);
    expect(plan.reachable).toHaveLength(2);
    expect(plan.reachable[0]!.phones).toEqual([]);
    expect(plan.reachable[1]!.emails).toEqual([]);
  });

  it("REPORTS A VENDOR NOBODY CAN REACH, rather than skipping it quietly", () => {
    /* Silence from a vendor who was never written to looks exactly like
       silence from one who ignored you, and only one is worth chasing. */
    const plan = planSend([vendor("v9", [{ phone: "not a number" }]), vendor("v8", [])]);
    expect(plan.reachable).toEqual([]);
    expect(plan.unreachable).toEqual(["V9", "V8"]);
  });
});
