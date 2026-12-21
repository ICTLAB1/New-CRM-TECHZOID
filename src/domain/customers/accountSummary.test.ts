import { describe, expect, it } from "vitest";
import { accountSummary } from "./accountSummary";
import { buildCustomerProfile } from "./profile";
import type { Customer } from "./customer";
import type { SalesDocument } from "../documents/create";

const customer = (o: Partial<Customer> = {}): Customer =>
  ({ id: "c1", ownerId: "u1", company: "Trident Realty", contact: "Asha Rao",
     notes: [], ...o } as Customer);

/** One line at ₹1,000 plus 18% GST — ₹1,180 a document, so the arithmetic
 *  below is readable rather than impressive. */
const doc = (o: Partial<SalesDocument>): SalesDocument => ({
  id: "d1", number: "TZ/QT/2627/0001", ownerId: "u1", customerId: "c1",
  date: "2026-08-01", status: "Sent", currency: "INR", validUntil: "2099-01-01",
  items: [{ id: "i1", qty: 1, rate: 1000, gst: 18 }],
  billState: "Delhi",
  ...o,
} as unknown as SalesDocument);

const summaryOf = (sources: Parameters<typeof buildCustomerProfile>[1]) =>
  accountSummary(buildCustomerProfile(customer(), { sellerState: "Delhi", ...sources }));

describe("the four figures at the top of a customer", () => {
  it("counts nothing for a customer nothing has been raised for", () => {
    const s = summaryOf({});
    expect(s.quotes.count).toBe(0);
    expect(s.invoices.count).toBe(0);
    expect(s.products).toEqual({ lines: 0, seats: 0 });
    expect(s.nextRenewal).toBeNull();
  });

  it("counts quotations and invoices apart, and adds up each", () => {
    const s = summaryOf({
      documents: {
        quotations: [doc({ id: "q1", number: "QT-1" }), doc({ id: "q2", number: "QT-2" })],
        invoices: [doc({ id: "i1", number: "INV-1" })],
      },
    });
    expect(s.quotes).toMatchObject({ count: 2, value: 2360, currency: "INR" });
    expect(s.invoices).toMatchObject({ count: 1, value: 1180 });
  });

  it("leaves a draft out: nothing has been quoted until it was sent", () => {
    const s = summaryOf({
      documents: {
        quotations: [doc({ id: "q1", number: "QT-1" }), doc({ id: "q2", number: "QT-2", status: "Draft" })],
      },
    });
    expect(s.quotes.count).toBe(1);
    expect(s.quotes.value).toBe(1180);
  });

  it("leaves a cancelled invoice out: it is neither revenue nor owed", () => {
    const s = summaryOf({
      documents: { invoices: [doc({ id: "i1", number: "INV-1", status: "Cancelled" })] },
    });
    expect(s.invoices.count).toBe(0);
    expect(s.invoices.value).toBe(0);
  });

  it("counts an expired quotation, which was still quoted", () => {
    /* Expired is what happened to it after it was sent, not instead. */
    const s = summaryOf({
      documents: { quotations: [doc({ id: "q1", number: "QT-1", validUntil: "2020-01-01" })] },
    });
    expect(s.quotes.count).toBe(1);
  });

  it("will not add rupees to dollars, and says so", () => {
    const s = summaryOf({
      documents: {
        quotations: [
          doc({ id: "q1", number: "QT-1", currency: "INR" }),
          doc({ id: "q2", number: "QT-2", currency: "USD" }),
        ],
      },
    });
    /* The count is still a fact; the sum is not. */
    expect(s.quotes.count).toBe(2);
    expect(s.quotes.mixedCurrency).toBe(true);
    expect(s.quotes.currency).toBe("");
  });

  it("totals the seats across every line they hold", () => {
    const s = summaryOf({
      subscriptions: [
        { id: "s1", ownerId: "u1", customerId: "c1", product: "Microsoft 365 E3", seats: 250, expiryDate: "2027-08-31" },
        { id: "s2", ownerId: "u1", customerId: "c1", product: "Acrobat Pro", seats: 12, expiryDate: "2027-01-10" },
      ] as never,
    });
    expect(s.products).toEqual({ lines: 2, seats: 262 });
  });

  it("names the renewal that comes first, and how many seats ride on it", () => {
    const s = summaryOf({
      subscriptions: [
        { id: "s1", ownerId: "u1", customerId: "c1", product: "Microsoft 365 E3", seats: 250, expiryDate: "2027-08-31" },
        { id: "s2", ownerId: "u1", customerId: "c1", product: "Acrobat Pro", seats: 12, expiryDate: "2027-01-10" },
      ] as never,
    });
    expect(s.nextRenewal).toEqual({ on: "2027-01-10", product: "Acrobat Pro", seats: 12 });
  });

  it("puts a term that has already lapsed ahead of one still running", () => {
    /* It needs renewing more urgently, not less. */
    const s = summaryOf({
      subscriptions: [
        { id: "s1", ownerId: "u1", customerId: "c1", product: "Microsoft 365 E3", seats: 250, expiryDate: "2027-08-31" },
        { id: "s2", ownerId: "u1", customerId: "c1", product: "Lapsed thing", seats: 5, expiryDate: "2024-04-01" },
      ] as never,
    });
    expect(s.nextRenewal?.product).toBe("Lapsed thing");
  });

  it("ignores a subscription with no end date rather than treating it as due", () => {
    const s = summaryOf({
      subscriptions: [
        { id: "s1", ownerId: "u1", customerId: "c1", product: "Perpetual licence", seats: 3 },
      ] as never,
    });
    expect(s.products).toEqual({ lines: 1, seats: 3 });
    expect(s.nextRenewal).toBeNull();
  });
});

describe("the Invoiced tile and the statement under it", () => {
  /**
   * REPORTED, with a screenshot: a customer account reading
   * "INVOICED 0 · —" directly above "Billed ₹2,21,250". The tile counted
   * only invoices RAISED IN THE CRM; the statement counts those and the
   * ones UPLOADED against the customer, which is what that ₹2,21,250
   * was. Two panels, one question, two answers.
   */
  const bill = (o: Record<string, unknown> = {}) => ({
    id: "b1",
    invoiceNo: "TTPL/2026-27/399",
    invoiceDate: "2026-12-17",
    dueOn: "2027-01-16",
    amount: 221250,
    balance: 221250,
    currency: "INR",
    status: "open",
    daysOverdue: 0,
    payments: [],
    ...o,
  });

  it("COUNTS AN UPLOADED INVOICE, which is what the statement was counting", () => {
    const got = summaryOf({ bills: [bill()] as never });
    expect(got.invoices.count).toBe(1);
    expect(got.invoices.value).toBe(221250);
  });

  it("agrees with the statement, whichever way the invoice arrived", () => {
    const sources = {
      documents: { invoices: [doc({ id: "d1", number: "TZ/INV/1", status: "Sent", items: [{ id: "i1", qty: 1, rate: 50000, gst: 18 }] as never })] },
      bills: [bill()] as never,
    };
    const profile = buildCustomerProfile(customer(), { sellerState: "Delhi", ...sources } as never);
    const got = accountSummary(profile);
    /* THE INVARIANT, not two figures that happen to match today: the tile
       is the statement's own total, so they cannot drift apart. */
    expect(got.invoices.value).toBe(profile.statement.invoiced);
    expect(got.invoices.count).toBe(profile.statement.rows.filter((r) => r.kind === "invoice").length);
  });

  it("still reports nothing for a customer who has never been billed", () => {
    const got = summaryOf({});
    expect(got.invoices.count).toBe(0);
    expect(got.invoices.value).toBe(0);
  });

  it("says so rather than adding up two currencies", () => {
    const got = summaryOf({
      bills: [bill(), bill({ id: "b2", invoiceNo: "USD-1", currency: "USD", amount: 500, balance: 500 })] as never,
    });
    expect(got.invoices.mixedCurrency).toBe(true);
    expect(got.invoices.value).toBe(0);
  });
});
