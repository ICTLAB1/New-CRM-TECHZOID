import { describe, expect, it } from "vitest";
import { buildSummary, matchCustomers, samePhone, signBody, verifyRequest, quoteTotal} from "./botLookup.mjs";

const customers = [
  { id: "c1", data: { company: "Acme Pvt Ltd", contact: "Ramesh", phone: "+91 98180 55519", notes: "SECRET NOTE", ownerId: "u9" } },
  { id: "c2", data: { company: "Other Co", phone: "9999900000" } },
];

describe("bot lookup", () => {
  it("matches numbers however they were typed, and never on a short fragment", () => {
    expect(samePhone("919818055519", "09818055519")).toBe(true);
    expect(samePhone("55519", "+91 98180 55519")).toBe(false);
    expect(matchCustomers(customers, "919818055519").map((c) => c.id)).toEqual(["c1"]);
    expect(matchCustomers(customers, "911234567890")).toEqual([]);
  });

  it("only signed, fresh requests are accepted", () => {
    const raw = JSON.stringify({ phone: "919818055519", ts: 1_000_000 });
    const sig = signBody(raw, "s3cret");
    expect(verifyRequest(raw, sig, "s3cret", 1_000_000)).toBe(true);
    expect(verifyRequest(raw, sig, "other", 1_000_000)).toBe(false);
    expect(verifyRequest(raw, sig, "s3cret", 1_000_000 + 10 * 60_000)).toBe(false);
    expect(verifyRequest(raw, "", "s3cret", 1_000_000)).toBe(false);
  });

  it("returns only the customer's own records and never internal fields", () => {
    const mine = matchCustomers(customers, "919818055519");
    const s = buildSummary({
      customers: mine,
      quotes: [
        { id: "q1", customer_id: "c1", data: { number: "Q-1", status: "sent", date: "2026-12-01", items: [{ desc: "Microsoft 365 Business Standard", qty: 10, rate: 1000, cost: 700, minPrice: 900, gst: 18 }] } },
        { id: "q2", customer_id: "c1", data: { number: "Q-DRAFT", status: "draft", items: [] } },
        { id: "q3", customer_id: "c2", data: { number: "Q-OTHER", status: "sent", items: [] } },
      ],
      orders: [{ id: "o1", customer_id: "c1", data: { number: "SO-1", stage: "dispatched", date: "2026-12-02", notes: "margin 20%", items: [{ desc: "Laptop", qty: 2 }] } }],
      challans: [{ id: "d1", order_id: "o1", data: { number: "DC-1", status: "In Transit", transporter: "Bluedart", trackingNo: "BD123" } }],
      bills: [
        { customer_id: "c1", invoice_no: "INV-1", invoice_date: "2026-10-01", due_date: "2026-11-01", amount: 1000, amount_paid: 400, status: "open" },
        { customer_id: "c2", invoice_no: "INV-OTHER", due_date: "2026-11-01", amount: 5, amount_paid: 0, status: "open" },
      ],
      subscriptions: [{ id: "s1", customer_id: "c1", data: { product: "Adobe Acrobat Pro", expiryDate: "2027-01-10", sellPrice: 9999, notes: "x" } }],
      sellerState: "Delhi",
      today: "2026-12-08",
    });
    const out = JSON.stringify(s);
    expect(s.quotations.map((q) => q.number)).toEqual(["Q-1"]);
    expect(s.quotations[0].totalWithTax).toBe(11800);
    expect(s.orders[0].status).toBe("Dispatched");
    expect(s.orders[0].dispatches[0].trackingNo).toBe("BD123");
    expect(s.pendingPayments).toEqual([expect.objectContaining({ invoiceNo: "INV-1", balanceDue: 600, daysOverdue: 37 })]);
    expect(s.renewals[0]).toEqual(expect.objectContaining({ product: "Adobe Acrobat Pro", daysLeft: 33 }));
    for (const banned of ["SECRET NOTE", "margin", "700", "minPrice", "9999", "Q-OTHER", "INV-OTHER", "Q-DRAFT", "u9", "cost"]) {
      expect(out).not.toContain(banned);
    }
  });
});

describe("sender confirmation", () => {
  const ok = async () => ({ ok: true, json: async () => ({ ok: true }) });
  const no = async () => ({ ok: true, json: async () => ({ ok: false }) });
  const n = "a".repeat(48);
  it("accepts only a well-formed nonce the Sender confirms", async () => {
    const { senderConfirms } = await import("./botLookup.mjs");
    expect(await senderConfirms(n, "919818055519", ok)).toBe(true);
    expect(await senderConfirms(n, "919818055519", no)).toBe(false);
    expect(await senderConfirms("x", "919818055519", ok)).toBe(false);
    expect(await senderConfirms(n, "123", ok)).toBe(false);
    expect(await senderConfirms(n, "919818055519", async () => { throw new Error("down"); })).toBe(false);
  });
});

describe("the quotation total the bot quotes", () => {
  /**
   * IT IS THE DOCUMENT'S OWN ARITHMETIC NOW, not a copy of it. This file
   * used to work the total out itself, because the API package had no
   * src/ and importing the real module failed to load in production.
   * That is fixed at the packaging step instead, so there is one
   * implementation again — a second one eventually quotes a customer a
   * figure their invoice disagrees with.
   */
  const line = (extra = {}) => ({
    items: [{ desc: "Microsoft 365 Business Standard", qty: 10, rate: 1000, gst: 18 }],
    ...extra,
  });

  it("IS THE SAME 11,800 THE DOCUMENT SHOWS", () => {
    expect(quoteTotal(line())).toBe(11800);
  });

  it("THE SELLER'S STATE CANNOT CHANGE IT", () => {
    /* It decides CGST+SGST versus IGST — how the same tax is split, not
       how much of it there is. quoteTotal passes a fixed state because of
       that, so the claim is pinned here rather than left as a comment. */
    expect(quoteTotal(line({ billState: "Delhi" })))
      .toBe(quoteTotal(line({ billState: "Jharkhand" })));
  });

  it("takes off a line discount", () => {
    expect(quoteTotal({ items: [{ qty: 10, rate: 1000, disc: 10, gst: 18 }] })).toBe(10620);
  });

  it("TAKES OFF A DOCUMENT-WIDE DISCOUNT, which the old copy of this got right and a copy might not", () => {
    expect(quoteTotal(line({ overallDiscType: "percent", overallDisc: 10 }))).toBe(10620);
  });

  it("charges no tax on an exempt document", () => {
    expect(quoteTotal(line({ taxType: "none" }))).toBe(10000);
  });
});

describe("wider matching and the product list", () => {
  it("finds a customer by a contact person's phone, or by an email only when verified", async () => {
    const { matchCustomers, customersWithEmail } = await import("./botLookup.mjs");
    const custs = [{ id: "c1", data: { email: "Accounts@Acme.in" } }, { id: "c2", data: {} }];
    const contacts = [{ customer_id: "c2", phone: "+91 77777 12345", email: "it@other.com" }];
    expect(matchCustomers(custs, "917777712345", contacts).map((c) => c.id)).toEqual(["c2"]);
    expect(matchCustomers(custs, "919000000000", contacts)).toEqual([]);
    expect(matchCustomers(custs, "919000000000", contacts, "accounts@acme.in").map((c) => c.id)).toEqual(["c1"]);
    expect(matchCustomers(custs, "919000000000", contacts, "IT@other.com").map((c) => c.id)).toEqual(["c2"]);
    expect(customersWithEmail(custs, contacts, "nobody@x.com")).toEqual([]);
  });

  it("the product list never carries buying prices", async () => {
    const { publicCatalog } = await import("./botLookup.mjs");
    const out = publicCatalog([
      { name: "Microsoft 365 Business Premium", publisher: "Microsoft", sellPrice: 18900, costPrice: 17200, vendorPrices: [{ price: 17000 }], active: true },
      { name: "Old thing", sellPrice: 5, active: false },
    ], "microsoft 365 premium");
    expect(out).toEqual([expect.objectContaining({ name: "Microsoft 365 Business Premium", priceBeforeGst: 18900 })]);
    expect(JSON.stringify(out)).not.toMatch(/17200|17000|cost|vendor/i);
  });
});
