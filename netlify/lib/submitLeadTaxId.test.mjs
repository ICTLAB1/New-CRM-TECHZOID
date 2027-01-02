import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The tax number an international customer gives on the registration form.
 *
 * NOT in netlify/functions/ — Netlify deploys every file in that directory
 * as a function and a dotted name fails the whole build.
 *
 * WHAT THIS IS HERE TO HOLD. The form outside India used to ask nothing at
 * all: the whole tax section was hidden, so a customer in Dubai or London
 * had nowhere to give a number and the invoice went out without one. The
 * field exists now, and these say what the server does with it:
 *
 *   - it is stored for a customer abroad, as typed;
 *   - it is DROPPED on an Indian record, where the GSTIN is the number and
 *     two fields holding one company's tax number is how the wrong one
 *     reaches an invoice;
 *   - it is sanity-checked and never format-checked, because a TRN and a
 *     VAT number differ by country and change by statute — a rule invented
 *     on this server would refuse a real customer's real number.
 *
 * The third is the one worth being careful about. It is tempting to
 * validate, and every rule that would have been written here turns away
 * somebody who is telling the truth.
 */

const INSERTED = [];
let insertError = null;

vi.mock("../lib/auth.mjs", () => ({
  adminClient: () => ({
    from: () => ({
      insert: (row) => {
        INSERTED.push(row);
        return Promise.resolve({ error: insertError });
      },
    }),
    /* Allocates the CUST-000xxx code. Stubbed so the endpoint takes its
       normal path — without it the run is noisy with "could not allocate
       a customer code", which is a real branch and not one these tests
       are about. */
    rpc: () => Promise.resolve({ data: "CUST-000315", error: null }),
  }),
}));

vi.mock("../lib/ratelimit.mjs", () => ({
  consume: () => Promise.resolve({ allowed: true }),
  tooManyMessage: () => "Too many.",
}));

vi.mock("../lib/leadRef.mjs", () => ({ resolveRef: () => Promise.resolve("owner-1") }));

vi.mock("../lib/company.mjs", () => ({
  companyForOwner: () => Promise.resolve("co-1"),
  withCompany: (row) => row,
}));

const { handler } = await import("../functions/submit-lead.mjs");

const post = (body) =>
  handler({
    httpMethod: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
    body: JSON.stringify({
      company: "Desert Cloud FZ-LLC",
      contact: "A Buyer",
      email: "buyer@example.test",
      refId: "WE57YZ",
      ...body,
    }),
  });

const lastRecord = () => {
  const row = INSERTED[INSERTED.length - 1];
  /* The record is stored under whichever key the insert uses; find the
     one that carries the fields rather than assuming the shape. */
  if (!row) return null;
  if (row.data) return row.data;
  return row;
};

beforeEach(() => {
  INSERTED.length = 0;
  insertError = null;
});

describe("a tax number from a customer outside India", () => {
  it("is stored for a customer in the Emirates", async () => {
    const res = await post({ country: "United Arab Emirates", taxId: "100123456700003" });
    expect(res.statusCode).toBe(200);
    expect(lastRecord().taxId).toBe("100123456700003");
  });

  it("is stored as typed, not uppercased or reformatted", async () => {
    /* Unlike the GSTIN and the PAN, which are uppercased. What prints on
       an invoice is what the customer said their number is. */
    await post({ country: "Germany", taxId: "de123456789" });
    expect(lastRecord().taxId).toBe("de123456789");
  });

  it("accepts a VAT number with its country prefix and spacing", async () => {
    const res = await post({ country: "United Kingdom", taxId: "GB 123 4567 89" });
    expect(res.statusCode).toBe(200);
    expect(lastRecord().taxId).toBe("GB 123 4567 89");
  });

  it("does not refuse a number from a country the CRM has never heard of", async () => {
    const res = await post({ country: "Paraguay", taxId: "PY80012345-6" });
    expect(res.statusCode).toBe(200);
  });
});

describe("a tax number posted on an Indian record", () => {
  it("is dropped, so it cannot sit beside the GSTIN", async () => {
    /* THE ONE THAT ESCAPED. Nothing covered this, and storing both meant
       two fields holding one company's tax number. The form does not show
       the box in India; the server does not trust that it didn't. */
    const res = await post({ country: "India", taxId: "100123456700003" });
    expect(res.statusCode).toBe(200);
    expect(lastRecord().taxId).toBe("");
  });

  it("leaves a real Indian GSTIN alone while doing it", async () => {
    await post({ country: "India", gstin: "07AAICT5606J1Z4", taxId: "100123456700003" });
    expect(lastRecord().gstin).toBe("07AAICT5606J1Z4");
    expect(lastRecord().taxId).toBe("");
  });
});

describe("what the server refuses", () => {
  it("turns away something far too short to be a tax number", async () => {
    const res = await post({ country: "United Arab Emirates", taxId: "1234" });
    expect(res.statusCode).toBe(400);
    expect(INSERTED).toHaveLength(0);
  });

  it("turns away something far too long", async () => {
    const res = await post({ country: "Germany", taxId: "1".repeat(30) });
    expect(res.statusCode).toBe(400);
  });

  it("turns away punctuation that is not a tax number", async () => {
    const res = await post({ country: "Germany", taxId: "drop table customers;" });
    expect(res.statusCode).toBe(400);
  });

  it("accepts a registration with no tax number at all", async () => {
    /* The field is optional everywhere. A customer who does not have one,
       or will not give it yet, must still be able to register. */
    const res = await post({ country: "United Arab Emirates" });
    expect(res.statusCode).toBe(200);
    expect(lastRecord().taxId).toBe("");
  });
});
