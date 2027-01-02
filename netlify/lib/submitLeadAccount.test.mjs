import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The account a registration opens.
 *
 * NOT in netlify/functions/ — Netlify deploys every file in that directory
 * as a function and a dotted name fails the whole build.
 *
 * WHAT CHANGED. A registration used to end at "thank you". The customer
 * had just typed out their company, their billing address and their tax
 * number, and got back a full stop. The same submission now opens their
 * portal account — quotations, invoices, subscriptions, tickets — and the
 * form hands them the link while they are still on the page.
 *
 * WHAT THESE ARE HERE TO HOLD, in rough order of how much damage each
 * would do if it broke:
 *
 *   1. A FAILED ACCOUNT MUST NEVER FAIL THE REGISTRATION. Their details
 *      are in. If the token insert fails, the form still says thank you
 *      and a salesperson issues a link from the customer's own panel.
 *      Telling somebody their details were lost when they were not is
 *      the worst thing this endpoint could do.
 *   2. The token is issued AGAINST THE CUSTOMER THAT WAS JUST SAVED, and
 *      only after the save. A token pointing at a row that never landed
 *      is a link that resolves to nothing.
 *   3. THE SECRET IS NOT STORED. Only its SHA-256 goes in the database;
 *      the token itself exists in the reply and nowhere else.
 *   4. The purpose is pinned to "documents" — the account view. Not
 *      "onboarding", which is the Microsoft tenant form and another page
 *      entirely.
 */

import { createHash } from "node:crypto";

const INSERTED = [];
let customerInsertError = null;
let tokenInsertError = null;

vi.mock("../lib/auth.mjs", () => ({
  adminClient: () => ({
    /* Records WHICH TABLE each insert went to, which the tax-number
       suite does not need to do — here the whole point is that two
       different tables are written in one request, in a fixed order. */
    from: (table) => ({
      insert: (row) => {
        INSERTED.push({ table, row });
        const error = table === "portal_tokens" ? tokenInsertError : customerInsertError;
        return Promise.resolve({ error });
      },
    }),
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

const post = (body = {}) =>
  handler({
    httpMethod: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
    body: JSON.stringify({
      company: "Highbrow Solutions Private Limited",
      contact: "A Buyer",
      email: "buyer@example.test",
      phone: "9810012345",
      address: "2nd Floor, Plot 14",
      city: "Gurugram",
      pincode: "122003",
      refId: "WE57YZ",
      ...body,
    }),
  });

const rowsFor = (table) => INSERTED.filter((i) => i.table === table).map((i) => i.row);
const body = (res) => JSON.parse(res.body);

beforeEach(() => {
  INSERTED.length = 0;
  customerInsertError = null;
  tokenInsertError = null;
  process.env.CRM_PUBLIC_URL = "https://crm.example.test";
});

describe("the account a registration opens", () => {
  it("issues a portal token for the customer that was just saved", async () => {
    const res = await post();
    expect(res.statusCode).toBe(200);

    const customers = rowsFor("customers");
    const tokens = rowsFor("portal_tokens");
    expect(customers).toHaveLength(1);
    expect(tokens).toHaveLength(1);
    /* THE SAME customer. A token against any other id is a link into
       somebody else's account. */
    expect(tokens[0].customer_id).toBe(customers[0].id);
  });

  it("saves the customer before it issues the token, never the other way round", async () => {
    await post();
    expect(INSERTED.map((i) => i.table)).toEqual(["customers", "portal_tokens"]);
  });

  it("returns a link the customer can open", async () => {
    const res = await post();
    const out = body(res);
    expect(out.ok).toBe(true);
    /* 22 characters since the link was shortened; the shape check still
       accepts the older 43 so live links keep working. */
    expect(out.accountUrl).toMatch(/^https:\/\/crm\.example\.test\/p\/[A-Za-z0-9_-]{22,128}$/);
    expect(out.accountUrl.split("/p/")[1]).toHaveLength(22);
    expect(out.accountDays).toBe(30);
  });

  it("stores only the hash of the token, never the token itself", async () => {
    const res = await post();
    const token = body(res).accountUrl.split("/p/")[1];
    const stored = rowsFor("portal_tokens")[0];

    expect(stored.token_hash).toBe(createHash("sha256").update(token, "utf8").digest("hex"));
    /* Belt and braces: the secret must not appear anywhere in the row,
       under any key, however the insert is later restructured. */
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it("pins the purpose to the account view, not the onboarding form", async () => {
    await post();
    expect(rowsFor("portal_tokens")[0].purpose).toBe("documents");
  });

  it("gives the link an expiry, never an open-ended one", async () => {
    await post();
    const { expires_at: expires } = rowsFor("portal_tokens")[0];
    const days = (Date.parse(expires) - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
  });

  it("issues a different token every time", async () => {
    const a = body(await post()).accountUrl;
    const b = body(await post()).accountUrl;
    expect(a).not.toBe(b);
  });
});

describe("when the account cannot be opened", () => {
  it("still saves the registration and still says thank you", async () => {
    tokenInsertError = { message: "portal_tokens is having a bad day" };

    const res = await post();
    /* THE WHOLE POINT. Their details are in; the link is the better
       ending, not the point. */
    expect(res.statusCode).toBe(200);
    expect(body(res).ok).toBe(true);
    expect(rowsFor("customers")).toHaveLength(1);
  });

  it("says so with an empty link rather than inventing one", async () => {
    tokenInsertError = { message: "nope" };
    const out = body(await post());
    expect(out.accountUrl).toBe("");
    expect(out.accountDays).toBe(0);
  });

  it("opens no account when the public address is not configured", async () => {
    /* A link built on a missing origin is "/p/<token>" — a relative path
       that resolves against whatever page happens to be open, and a live
       credential spent on a link that goes nowhere. */
    delete process.env.CRM_PUBLIC_URL;

    const out = body(await post());
    expect(out.accountUrl).toBe("");
    expect(rowsFor("portal_tokens")).toHaveLength(0);
    expect(rowsFor("customers")).toHaveLength(1);
  });

  it("opens no account when the registration itself failed", async () => {
    customerInsertError = { message: "customers is having a bad day" };

    const res = await post();
    expect(res.statusCode).toBe(500);
    /* No token against a customer that was never saved. */
    expect(rowsFor("portal_tokens")).toHaveLength(0);
  });
});
