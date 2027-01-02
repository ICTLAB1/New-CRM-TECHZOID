import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the payment tracker is told about its own plumbing.
 *
 * ── THE BUG THIS EXISTS FOR ──────────────────────────────────────────
 *
 * The tracker's settings panel shows "WhatsApp is not connected on the
 * server yet" whenever this endpoint answers `whatsappKey: false`. It
 * answered `!!INTERAKT_API_KEY` — a key nothing has used since every
 * send moved to the Sender relay, and one this company no longer holds.
 *
 * So the panel warned, permanently, on a CRM whose WhatsApp reminders
 * were going out perfectly well. A warning that is always on is a
 * warning people learn to scroll past, and the next one that matters
 * goes with it. Nothing failed; the screen simply lied, which is the
 * kind of defect that survives for months because nobody can point at
 * a message that did not arrive.
 *
 * (In netlify/lib/ rather than beside the function: a dotted file name
 * in the functions directory is an illegal function name and fails the
 * whole deploy. See portalEndpoints.test.mjs.)
 */

const DB = { payment_bills: [], payment_tracker_settings: [] };

function makeClient() {
  const from = (table) => {
    const filters = [];
    const q = {
      select() { return q; },
      eq(col, val) { filters.push([col, val]); return q; },
      limit() { return q; },
      _rows() { return (DB[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v)); },
      maybeSingle() { return Promise.resolve({ data: q._rows()[0] ?? null, error: null }); },
      then(resolve) { return Promise.resolve({ data: q._rows(), error: null }).then(resolve); },
    };
    return q;
  };
  return { from };
}

let who = { user: { id: "u1" }, role: "Admin" };

vi.mock("./auth.mjs", () => ({
  adminClient: () => makeClient(),
  signedInProfile: async () => who,
}));

const { handler } = await import("../functions/payment-reminders-send.mjs");

const status = async () => {
  const res = await handler({
    httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "status" }),
  });
  return JSON.parse(res.body);
};

const KEYS = ["WA_SENDER_API_KEY", "INTERAKT_API_KEY", "RESEND_API_KEY"];
const saved = {};

beforeEach(() => {
  for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  who = { user: { id: "u1" }, role: "Admin" };
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("whether the tracker thinks WhatsApp is connected", () => {
  it("says yes when the RELAY key is set", async () => {
    process.env.WA_SENDER_API_KEY = "a-key";
    expect((await status()).whatsappKey).toBe(true);
  });

  it("says no when the relay key is missing", async () => {
    expect((await status()).whatsappKey).toBe(false);
  });

  it("does NOT answer from the retired Interakt key", async () => {
    /* THE WHOLE POINT. With the relay configured and Interakt long gone,
       the old answer was `false` and the panel warned about a WhatsApp
       that worked. With Interakt set and no relay, the old answer was
       `true` and the panel stayed quiet about a WhatsApp that could not
       send at all. Both directions are wrong and both are checked. */
    process.env.WA_SENDER_API_KEY = "a-key";
    process.env.INTERAKT_API_KEY = "";
    expect((await status()).whatsappKey).toBe(true);

    delete process.env.WA_SENDER_API_KEY;
    process.env.INTERAKT_API_KEY = "an-old-key";
    expect((await status()).whatsappKey).toBe(false);
  });

  it("treats a blank or spaces-only key as not set", async () => {
    /* An environment variable added and left empty is the commonest way
       a key is "set" without being set. */
    process.env.WA_SENDER_API_KEY = "   ";
    expect((await status()).whatsappKey).toBe(false);
  });

  it("still reports the email key separately", async () => {
    process.env.RESEND_API_KEY = "re_x";
    const out = await status();
    expect(out.resendKey).toBe(true);
    expect(out.whatsappKey).toBe(false);
  });

  it("NEVER returns a key's value, only whether there is one", async () => {
    process.env.WA_SENDER_API_KEY = "super-secret-value";
    process.env.RESEND_API_KEY = "re_another_secret";
    const body = JSON.stringify(await status());
    expect(body).not.toContain("super-secret-value");
    expect(body).not.toContain("re_another_secret");
    expect(typeof JSON.parse(body).whatsappKey).toBe("boolean");
  });

  it("refuses a caller who is not signed in", async () => {
    who = null;
    const res = await handler({
      httpMethod: "POST", headers: {}, body: JSON.stringify({ action: "status" }),
    });
    expect(res.statusCode).toBe(403);
  });
});
