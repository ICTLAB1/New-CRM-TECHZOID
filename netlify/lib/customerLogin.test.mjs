import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MIN_PASSWORD, hashPassword, normaliseUserId, suggestPassword, userIdProblem, verifyPassword,
} from "./customerPassword.mjs";
import { describeAgent } from "./customerSession.mjs";

/**
 * The customer sign-in.
 *
 * What these protect is the handful of decisions that make the
 * difference between a login and a liability: that the password is not
 * recoverable, that a wrong ID and a wrong password are indistinguishable,
 * that the comparison does not leak its answer in its timing, and that
 * the cost can be raised later without stranding anybody.
 */

describe("what is stored is not the password", () => {
  it("never contains the password", async () => {
    const pw = "correct horse battery staple";
    const hash = await hashPassword(pw);
    expect(hash).not.toContain(pw);
    expect(hash).not.toContain("correct");
  });

  it("is different every time, even for the same password", async () => {
    /* A random salt per row. Without it, two customers who picked the
       same password would have the same hash — which says so to anybody
       reading the table, and lets one rainbow table do both. */
    const [a, b] = await Promise.all([hashPassword("the same password"), hashPassword("the same password")]);
    expect(a).not.toBe(b);
    await expect(verifyPassword("the same password", a)).resolves.toMatchObject({ ok: true });
    await expect(verifyPassword("the same password", b)).resolves.toMatchObject({ ok: true });
  });

  it("carries its own parameters, so the cost can be raised later", async () => {
    const hash = await hashPassword("a password long enough");
    const [scheme, n, r, p] = hash.split("$");
    expect(scheme).toBe("scrypt");
    expect(Number(n)).toBeGreaterThanOrEqual(32768);
    expect(Number(r)).toBe(8);
    expect(Number(p)).toBe(1);
  });

  it("verifies against an older cost and asks to be rehashed", async () => {
    /* The whole point of storing the parameters. A hash made at a lower
       cost must still let its owner in — and must be upgraded while the
       plaintext is in hand, which is the only moment it can be. */
    const weak = await (async () => {
      const made = await hashPassword("a password long enough");
      const parts = made.split("$");
      parts[1] = "16384";
      /* Re-derive at the lower cost so the digest actually matches. */
      const { scrypt } = await import("node:crypto");
      const { promisify } = await import("node:util");
      const key = await promisify(scrypt)(
        "a password long enough", Buffer.from(parts[4], "base64"), 32,
        { N: 16384, r: 8, p: 1, maxmem: 256 * 1024 * 1024 },
      );
      parts[5] = key.toString("base64");
      return parts.join("$");
    })();

    const out = await verifyPassword("a password long enough", weak);
    expect(out.ok).toBe(true);
    expect(out.needsRehash).toBe(true);
  });

  it("says no to a wrong password without throwing", async () => {
    const hash = await hashPassword("the right password");
    await expect(verifyPassword("the wrong password", hash)).resolves.toEqual({ ok: false, needsRehash: false });
    await expect(verifyPassword("", hash)).resolves.toEqual({ ok: false, needsRehash: false });
  });

  it("says no to a corrupt or tampered row without throwing", async () => {
    /* A caller that has to tell "wrong password" from "corrupt row" in a
       catch block will get it wrong, so neither raises. */
    for (const bad of ["", "not-a-hash", "scrypt$x$8$1$aaa$bbb", "bcrypt$1$2$3$4$5", "scrypt$32768$8$1$$"]) {
      await expect(verifyPassword("anything", bad), bad).resolves.toEqual({ ok: false, needsRehash: false });
    }
  });

  it("refuses a cost somebody inflated to make one login cost a gigabyte", async () => {
    const out = await verifyPassword("anything", "scrypt$1073741824$99$99$YWJj$YWJj");
    expect(out.ok).toBe(false);
  });

  it("will not hash a password too short to be worth hashing", async () => {
    await expect(hashPassword("short")).rejects.toThrow(/at least/);
    await expect(hashPassword("x".repeat(MIN_PASSWORD))).resolves.toBeTruthy();
  });
});

describe("a password an admin reads down a phone", () => {
  it("leaves out the characters nobody can tell apart", () => {
    /* 0/O and 1/l/I. A customer locked out by a font rather than by a
       mistake is a support call that should not exist. */
    for (let i = 0; i < 40; i++) {
      expect(suggestPassword()).not.toMatch(/[0O1lI]/);
    }
  });

  it("is long enough to store and never repeats", () => {
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const pw = suggestPassword();
      expect(pw.length).toBeGreaterThanOrEqual(MIN_PASSWORD);
      expect(seen.has(pw)).toBe(false);
      seen.add(pw);
    }
  });

  it("draws evenly, rather than favouring the start of the alphabet", () => {
    /* A naive byte % length favours the first few characters. Over
       enough draws that shows up as a lopsided distribution, which is
       entropy quietly lost. */
    const counts = new Map();
    for (let i = 0; i < 400; i++) {
      for (const ch of suggestPassword(20)) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
    const tallies = [...counts.values()];
    const mean = tallies.reduce((a, b) => a + b, 0) / tallies.length;
    /* Generous: this is a randomness smoke test, not a chi-squared. */
    expect(Math.min(...tallies)).toBeGreaterThan(mean * 0.5);
    expect(Math.max(...tallies)).toBeLessThan(mean * 1.6);
  });
});

describe("the user id", () => {
  it("is one account however it was typed", () => {
    expect(normaliseUserId("  Meridian  ")).toBe("meridian");
    expect(normaliseUserId("MERIDIAN")).toBe("meridian");
  });

  it("accepts an email address, because some customers will want one", () => {
    expect(userIdProblem("ops@meridian.co.in")).toBe("");
    expect(userIdProblem("meridian-logistics")).toBe("");
    expect(userIdProblem("meridian.ops_2")).toBe("");
  });

  it("refuses what would become a support call", () => {
    expect(userIdProblem("ab")).toMatch(/3 characters/);
    expect(userIdProblem("has a space")).toMatch(/letters, numbers/);
    expect(userIdProblem("x".repeat(65))).toMatch(/under 64/);
    expect(userIdProblem("")).toBeTruthy();
  });
});

describe("what is recorded about the browser", () => {
  it("is a coarse description, never the fingerprint", () => {
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.129 Safari/537.36";
    const said = describeAgent(ua);
    expect(said).toBe("Chrome on Windows");
    /* No version numbers, no build identifiers — those are a
       fingerprint, and storing one against a customer is collecting
       something nobody asked for. */
    expect(said).not.toMatch(/\d/);
  });

  it("says something harmless when it cannot tell", () => {
    expect(describeAgent("")).toBe("a browser");
    expect(describeAgent("curl/8.4.0")).toBe("a browser");
  });
});
