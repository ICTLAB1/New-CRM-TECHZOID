import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";

import { open, seal, sealingAvailable } from "./tenantSecret.mjs";

/**
 * The seal around a customer's Microsoft administrator password.
 *
 * Holding that password at all was a decision taken with the
 * alternatives in front of the owner, and keeping it is what was chosen.
 * These are the properties that decision was made on the strength of, so
 * they are the ones held still here. Every one of them is a property a
 * future "small simplification" would quietly drop.
 */

const KEY = randomBytes(32).toString("hex");
let saved;

beforeEach(() => { saved = process.env.TENANT_SECRET_KEY; process.env.TENANT_SECRET_KEY = KEY; });
afterEach(() => {
  if (saved === undefined) delete process.env.TENANT_SECRET_KEY;
  else process.env.TENANT_SECRET_KEY = saved;
});

describe("sealing a tenant password", () => {
  it("opens back to exactly what went in", () => {
    const sealed = seal("Correct-Horse-42", "cust-1");
    expect(open(sealed, "cust-1")).toBe("Correct-Horse-42");
  });

  it("keeps unicode and spaces intact", () => {
    const pw = "  påsswørd with spaces · 42  ";
    expect(open(seal(pw, "c"), "c")).toBe(pw);
  });

  /* The ciphertext must not be the password in disguise. */
  it("does not contain the password", () => {
    expect(seal("Correct-Horse-42", "cust-1")).not.toContain("Correct-Horse-42");
  });

  it("is different every time, so two equal passwords do not look equal", () => {
    expect(seal("same", "c")).not.toBe(seal("same", "c"));
  });

  /* A database-level attacker who cannot read the key could otherwise
     move a sealed credential onto a customer they ARE allowed to see.
     The customer id is authenticated, so the copy does not open. */
  it("will not open against a different customer", () => {
    const sealed = seal("Correct-Horse-42", "cust-1");
    expect(() => open(sealed, "cust-2")).toThrow();
  });

  it("will not open if the stored value has been altered", () => {
    const sealed = seal("Correct-Horse-42", "cust-1");
    expect(() => open(`${sealed.slice(0, -4)}AAAA`, "cust-1")).toThrow();
    expect(() => open(sealed.replace(/^v1\./, "v1x."), "cust-1")).toThrow();
  });

  it("refuses a value that is not one of ours", () => {
    for (const junk of ["", "hello", "v2.a.b.c.d", "v1.a.b.c"]) {
      expect(() => open(junk, "c"), junk).toThrow();
    }
  });

  /* THE ONE THAT MATTERS MOST. A password written in the clear because
     an environment variable was never set is the outcome nobody would
     have chosen, and it is what a helpful fallback produces. */
  it("fails closed when no key is configured, rather than storing plaintext", () => {
    delete process.env.TENANT_SECRET_KEY;
    expect(sealingAvailable()).toBe(false);
    expect(() => seal("Correct-Horse-42", "c")).toThrow(/not configured/i);
    expect(() => open("v1.a.b.c.d", "c")).toThrow(/not configured/i);
  });

  it("says so plainly when the key has been rotated", () => {
    const sealed = seal("Correct-Horse-42", "cust-1");
    process.env.TENANT_SECRET_KEY = randomBytes(32).toString("hex");
    expect(() => open(sealed, "cust-1")).toThrow(/sealed with a different/i);
  });

  it("refuses a key that is not 32 bytes, rather than stretching it into one", () => {
    process.env.TENANT_SECRET_KEY = "too-short";
    expect(sealingAvailable()).toBe(false);
    expect(() => seal("x", "c")).toThrow();
  });

  it("takes a key as hex or as base64, which is what openssl gives you", () => {
    const raw = randomBytes(32);
    process.env.TENANT_SECRET_KEY = raw.toString("hex");
    const fromHex = seal("p", "c");
    process.env.TENANT_SECRET_KEY = raw.toString("base64");
    expect(open(fromHex, "c")).toBe("p");
  });

  it("will not store an empty password", () => {
    expect(() => seal("", "c")).toThrow(/no password/i);
    expect(() => seal(null, "c")).toThrow(/no password/i);
  });
});
