import { describe, expect, it } from "vitest";
import { quotationPayload, shouldShow, stampOf, websiteKeyOf, withdrawnPayload } from "./websiteQuotes.mjs";

const row = (over = {}) => ({
  id: "q-1",
  customer_id: "web-ENQ-2026-ABC123",
  updated_at: "2026-12-01T10:00:00.000Z",
  data: {
    number: "TZ/QT/2627/0117",
    status: "Sent",
    date: "2026-12-01",
    currency: "INR",
    taxType: "gst",
    billState: "Delhi",
    subject: "Laptops",
    internalNotes: "margin is thin, push on price",
    owner: "u-secret",
    items: [{ id: "i1", desc: "Laptop", qty: 10, rate: 50000, disc: 10, gst: 18, cost: 41000 }],
    ...over,
  },
});
const customer = { id: "web-ENQ-2026-ABC123", data: { email: "asha@acme.example", company: "Acme", contact: "Asha", stage: "quoted" } };

describe("the quotation the website is sent", () => {
  const payload = quotationPayload(row(), customer, "Delhi");

  it("is keyed to the enquiry it came from", () => {
    expect(payload.crmQuoteId).toBe("q-1");
    expect(payload.dealId).toBe("ENQ-2026-ABC123");
    expect(payload.customer.email).toBe("asha@acme.example");
  });

  it("carries totals from the CRM's own tax function", () => {
    // 10 × 50,000 = 5,00,000; less 10% = 4,50,000; + 18% = 5,31,000
    expect(payload.totals).toEqual({ taxable: 450000, tax: 81000, grand: 531000 });
  });

  it("never carries what the customer is not already holding", () => {
    const text = JSON.stringify(payload);
    expect(text).not.toContain("41000"); // buying price
    expect(text).not.toContain("margin");
    expect(text).not.toContain("u-secret");
    expect(text).not.toContain("quoted"); // the deal's stage
    expect(payload.quotation.items[0]).not.toHaveProperty("cost");
  });
});

describe("what the website should show", () => {
  it("never a draft", () => {
    expect(shouldShow(row({ status: "Draft" }))).toBe(false);
    expect(shouldShow(row({ status: "Sent" }))).toBe(true);
    expect(shouldShow(row({ status: "Accepted" }))).toBe(true);
    expect(shouldShow(row({ status: "Rejected" }))).toBe(true);
  });
});

describe("change detection", () => {
  it("uses the later of the quotation's own stamp and the row's", () => {
    expect(stampOf(row({ updatedAt: 5 }))).toBe(Date.parse("2026-12-01T10:00:00.000Z"));
    expect(stampOf(row({ updatedAt: 9_999_999_999_999 }))).toBe(9_999_999_999_999);
  });
  it("finds the website key for a website lead only", () => {
    expect(websiteKeyOf(customer)).toBe("ENQ-2026-ABC123");
    expect(websiteKeyOf({ id: "c-9", data: {} })).toBeNull();
    expect(websiteKeyOf({ id: "c-9", data: { websiteDealId: "ENQ-X" } })).toBe("ENQ-X");
  });
  it("can say a quotation was withdrawn", () => {
    expect(withdrawnPayload("q-1", 5)).toEqual({ crmQuoteId: "q-1", withdrawn: true, updatedAt: 5 });
  });
});
