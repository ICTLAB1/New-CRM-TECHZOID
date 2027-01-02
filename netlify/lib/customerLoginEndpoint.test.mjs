import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashPassword } from "./customerPassword.mjs";

/**
 * The sign-in endpoint itself.
 *
 * NOT in netlify/functions/ — every file there is deployed as a function
 * and a dotted name fails the whole build.
 *
 * WHAT THESE HOLD, worst first:
 *
 *   1. NO USER ENUMERATION. A user ID that does not exist, a password
 *      that is wrong, and an account somebody turned off all answer the
 *      same sentence with the same status. Anything else lets a stranger
 *      type company names until the message changes, which is a list of
 *      who our customers are.
 *   2. A DISABLED LOGIN REFUSES THE RIGHT PASSWORD. "Disabled" has to
 *      mean disabled, not "disabled unless they know it".
 *   3. LOCKOUT AFTER REPEATED FAILURES, counted on the server.
 *   4. The session that comes back is a secret the database does not
 *      hold — only its hash.
 */

const STATE = {
  login: null,
  updates: [],
  sessions: [],
};

vi.mock("./auth.mjs", () => ({ adminClient: () => FAKE }));
vi.mock("../lib/auth.mjs", () => ({ adminClient: () => FAKE }));

let limitAllowed = true;
vi.mock("../lib/ratelimit.mjs", () => ({
  consume: () => Promise.resolve({ allowed: limitAllowed, retryAfterSeconds: 600 }),
  tooManyMessage: (s) => `Too many. ${s}s.`,
}));

const FAKE = {
  from: (table) => {
    if (table === "customer_logins") {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: STATE.login }) }),
        }),
        update: (patch) => ({
          eq: (_c, id) => { STATE.updates.push({ id, patch }); return Promise.resolve({ error: null }); },
        }),
      };
    }
    if (table === "customer_sessions") {
      return {
        insert: (row) => { STATE.sessions.push(row); return Promise.resolve({ error: null }); },
        update: () => ({ eq: () => ({ is: () => Promise.resolve({ error: null }) }) }),
      };
    }
    if (table === "customers") {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: { data: { company: "Meridian Logistics Pvt Ltd" } } }) }),
        }),
      };
    }
    return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }) }) };
  },
};

const { handler } = await import("../functions/customer-login.mjs");

const post = (body) => handler({
  httpMethod: "POST",
  headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4", "user-agent": "Mozilla/5.0 (Macintosh) Chrome/120" },
  body: JSON.stringify(body),
});

const read = (res) => JSON.parse(res.body);

const GOOD = "a good long password";
let goodHash = "";

beforeEach(async () => {
  limitAllowed = true;
  STATE.updates = [];
  STATE.sessions = [];
  goodHash ||= await hashPassword(GOOD);
  STATE.login = {
    id: "login-1",
    customer_id: "CUST-000315",
    password_hash: goodHash,
    disabled_at: null,
    failed_count: 0,
    locked_until: null,
  };
});

describe("signing in", () => {
  it("lets the right password through and returns a session", async () => {
    const res = await post({ userId: "meridian", password: GOOD });
    expect(res.statusCode).toBe(200);

    const out = read(res);
    expect(out.ok).toBe(true);
    expect(out.session).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(out.company).toBe("Meridian Logistics Pvt Ltd");
  });

  it("stores only the hash of the session, never the session", async () => {
    const out = read(await post({ userId: "meridian", password: GOOD }));
    const stored = STATE.sessions[0];

    expect(stored.token_hash).toBeTruthy();
    expect(stored.token_hash).not.toBe(out.session);
    expect(JSON.stringify(stored)).not.toContain(out.session);
  });

  it("records the browser coarsely and not the full agent string", async () => {
    await post({ userId: "meridian", password: GOOD });
    expect(STATE.sessions[0].user_agent).toBe("Chrome on Mac");
  });

  it("clears the failure count and stamps the sign-in", async () => {
    STATE.login.failed_count = 3;
    await post({ userId: "meridian", password: GOOD });

    const patch = STATE.updates.at(-1).patch;
    expect(patch.failed_count).toBe(0);
    expect(patch.locked_until).toBeNull();
    expect(patch.last_login_at).toBeTruthy();
  });

  it("takes the user ID however it was typed", async () => {
    for (const typed of ["meridian", "MERIDIAN", "  Meridian  "]) {
      const res = await post({ userId: typed, password: GOOD });
      expect(read(res).ok, typed).toBe(true);
    }
  });
});

describe("saying no", () => {
  /* THE ONE THAT MATTERS MOST. */
  it("answers identically for an unknown ID, a wrong password and a disabled account", async () => {
    const answers = [];

    STATE.login = null;
    answers.push(await post({ userId: "nobody", password: GOOD }));

    STATE.login = { id: "l", customer_id: "c", password_hash: goodHash, disabled_at: null, failed_count: 0, locked_until: null };
    answers.push(await post({ userId: "meridian", password: "the wrong password" }));

    STATE.login = { ...STATE.login, disabled_at: new Date().toISOString() };
    answers.push(await post({ userId: "meridian", password: GOOD }));

    const statuses = new Set(answers.map((r) => r.statusCode));
    const messages = new Set(answers.map((r) => read(r).error));

    expect(statuses.size, "three different statuses is an oracle").toBe(1);
    expect(messages.size, "three different messages is an oracle").toBe(1);
    expect([...statuses][0]).toBe(401);
  });

  it("refuses the right password on a disabled account", async () => {
    STATE.login.disabled_at = new Date().toISOString();
    const res = await post({ userId: "meridian", password: GOOD });
    expect(res.statusCode).toBe(401);
    expect(read(res).session).toBeUndefined();
    expect(STATE.sessions).toHaveLength(0);
  });

  it("counts failures and locks the account", async () => {
    STATE.login.failed_count = 7;
    await post({ userId: "meridian", password: "wrong" });

    const patch = STATE.updates.at(-1).patch;
    expect(patch.failed_count).toBe(8);
    expect(patch.locked_until).toBeTruthy();
  });

  it("does not lock on the way there", async () => {
    STATE.login.failed_count = 2;
    await post({ userId: "meridian", password: "wrong" });
    expect(STATE.updates.at(-1).patch.locked_until).toBeNull();
  });

  it("refuses a locked account even with the right password, and says how long", async () => {
    STATE.login.locked_until = new Date(Date.now() + 9 * 60000).toISOString();
    const res = await post({ userId: "meridian", password: GOOD });

    expect(res.statusCode).toBe(429);
    expect(read(res).error).toMatch(/minutes/);
    expect(STATE.sessions).toHaveLength(0);
  });

  it("opens no session when the rate limiter says no", async () => {
    limitAllowed = false;
    const res = await post({ userId: "meridian", password: GOOD });
    expect(res.statusCode).toBe(429);
    expect(STATE.sessions).toHaveLength(0);
  });

  it("asks for both fields rather than guessing", async () => {
    expect((await post({ userId: "meridian", password: "" })).statusCode).toBe(400);
    expect((await post({ userId: "", password: GOOD })).statusCode).toBe(400);
  });
});

describe("signing out", () => {
  it("always reports success", async () => {
    /* A sign-out that says "no such session" tells the caller something
       and helps nobody: they wanted to be signed out, and they are. */
    for (const session of ["a".repeat(43), "nonsense", ""]) {
      const res = await post({ action: "signout", session });
      expect(res.statusCode, session).toBe(200);
      expect(read(res).ok).toBe(true);
    }
  });
});
