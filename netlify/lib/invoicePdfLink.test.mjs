import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  LINK_SECONDS, invoiceLinkFor, mintInvoiceToken, readInvoiceToken,
} from "./invoicePdfLink.mjs";

/**
 * The link Meta downloads the invoice PDF from.
 *
 * It is a token of ours, not a storage credential: it says only "this
 * bill, until this moment", and rotating JWT_SECRET revokes every one.
 */

const ENV = { JWT_SECRET: "a-long-server-side-signing-secret", CRM_PUBLIC_URL: "https://crm.example" };
const NOW = Date.UTC(2026, 11, 17, 10, 0, 0);

describe("the invoice link token", () => {
  it("names the bill it was minted for", () => {
    const token = mintInvoiceToken("bill-77", ENV, NOW);
    expect(readInvoiceToken(token, ENV, NOW)).toMatchObject({ billId: "bill-77" });
  });

  it("lasts long enough for Meta's retries and the next morning", () => {
    const token = mintInvoiceToken("bill-77", ENV, NOW);
    expect(LINK_SECONDS).toBeGreaterThanOrEqual(24 * 60 * 60);
    /* Still good a day later. */
    expect(readInvoiceToken(token, ENV, NOW + 24 * 3600_000)?.billId).toBe("bill-77");
  });

  it("stops working, rather than being a permanent public address", () => {
    const token = mintInvoiceToken("bill-77", ENV, NOW);
    expect(readInvoiceToken(token, ENV, NOW + (LINK_SECONDS + 1) * 1000)).toBeNull();
  });

  it("refuses a token signed with another secret", () => {
    const token = mintInvoiceToken("bill-77", { ...ENV, JWT_SECRET: "someone else's" }, NOW);
    expect(readInvoiceToken(token, ENV, NOW)).toBeNull();
  });

  it("refuses one whose payload has been edited", () => {
    /* Swapping the bill id for another company's must not open their
       invoice. */
    const token = mintInvoiceToken("bill-77", ENV, NOW);
    const [, mac] = token.split(".");
    const forged = `${Buffer.from(JSON.stringify({ b: "bill-99", e: 9_999_999_999 }))
      .toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.${mac}`;
    expect(readInvoiceToken(forged, ENV, NOW)).toBeNull();
  });

  it("refuses rubbish without throwing", () => {
    for (const bad of ["", "   ", "nodot", "a.b.c", "....", "%%%.%%%", null, undefined]) {
      expect(readInvoiceToken(bad, ENV, NOW)).toBeNull();
    }
  });

  it("mints nothing at all where there is no secret to sign with", () => {
    /* Better than a link Meta would fetch and we could not verify. */
    expect(mintInvoiceToken("bill-77", {}, NOW)).toBe("");
    expect(readInvoiceToken("anything", {}, NOW)).toBeNull();
  });

  it("is signed with its own key, not with JWT_SECRET itself", () => {
    /* Domain separation. A token minted here must not be usable anywhere
       JWT_SECRET is trusted, and a stolen one must not be a step towards
       forging a session. Signing the same payload with the raw secret is
       what an attacker holding only that secret's output could do — and
       it must not verify. */
    const token = mintInvoiceToken("bill-77", ENV, NOW);
    const [payload] = token.split(".");
    const naive = createHmac("sha256", ENV.JWT_SECRET).update(payload).digest("base64")
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(naive).not.toBe(token.split(".")[1]);
    expect(readInvoiceToken(`${payload}.${naive}`, ENV, NOW)).toBeNull();
  });
});

describe("the address it is served at", () => {
  it("is built from the site's own URL", () => {
    const link = invoiceLinkFor("tok", ENV);
    expect(link).toBe("https://crm.example/api/invoice-pdf?t=tok");
  });

  it("is https or it is nothing", () => {
    /* Meta will not fetch plain http, and a link assembled out of a Host
       header is a link an attacker chooses. */
    expect(invoiceLinkFor("tok", { CRM_PUBLIC_URL: "http://crm.example" })).toBe("");
    expect(invoiceLinkFor("tok", {})).toBe("");
    expect(invoiceLinkFor("", ENV)).toBe("");
  });

  it("escapes the token into the query string", () => {
    expect(invoiceLinkFor("a+b/c=", ENV)).toBe("https://crm.example/api/invoice-pdf?t=a%2Bb%2Fc%3D");
  });
});
