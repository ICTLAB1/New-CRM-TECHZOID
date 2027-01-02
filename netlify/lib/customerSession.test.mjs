import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashToken } from "./portalToken.mjs";
import { SESSION_DAYS, resolveSession, revokeAllSessions, revokeSession, startSession } from "./customerSession.mjs";
import { resolvePortalCaller } from "./portalCaller.mjs";

/**
 * Resolving a session, and the two doors into the portal.
 *
 * WHY THESE EXIST: a mutation test found that removing the expiry
 * check broke nothing. A session that never expires is the difference
 * between "signed in for a fortnight" and "signed in until somebody
 * notices", and nothing was holding it.
 *
 * Each rejection below is a separate decision, and each is pinned here:
 * expired, revoked, unknown, malformed, and a login that was turned
 * off while its sessions were still running.
 */

let ROW = null;
let TOKENS = [];
const UPDATES = [];

const admin = {
  from: (table) => {
    if (table === "customer_sessions") {
      return {
        select: () => ({
          eq: (_col, value) => ({
            maybeSingle: () => Promise.resolve({
              data: ROW && ROW.token_hash === value ? ROW : null,
              error: null,
            }),
          }),
        }),
        insert: (row) => { TOKENS.push(row); return Promise.resolve({ error: null }); },
        update: (patch) => ({
          eq: (_c, v) => {
            const chain = { is: () => { UPDATES.push({ patch, key: v }); return Promise.resolve({ error: null }); } };
            UPDATES.push({ patch, key: v });
            return Object.assign(Promise.resolve({ error: null }), chain);
          },
        }),
      };
    }
    if (table === "portal_tokens") {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: LINK, error: null }) }),
        }),
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    }
    return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }) }) };
  },
};

let LINK = null;

const future = () => new Date(Date.now() + 3600_000).toISOString();
const past = () => new Date(Date.now() - 1000).toISOString();

const SESSION = "S".repeat(43);
const LINK_TOKEN = "Xk3p_Qa9ZbLm2Rt7Yu4Wv1Nc8Hd5Ge0Jf6Ki3Ll9Ss";

const live = (over = {}) => ({
  id: "sess-1",
  login_id: "login-1",
  token_hash: hashToken(SESSION),
  expires_at: future(),
  revoked_at: null,
  customer_logins: { id: "login-1", customer_id: "CUST-000315", disabled_at: null },
  ...over,
});

beforeEach(() => {
  ROW = live();
  TOKENS = [];
  UPDATES.length = 0;
  LINK = null;
});

describe("resolving a session", () => {
  it("answers with the customer behind it", async () => {
    const out = await resolveSession(admin, SESSION);
    expect(out).toMatchObject({ ok: true, customerId: "CUST-000315", loginId: "login-1" });
  });

  it("refuses one that has expired", async () => {
    /* THE CHECK A MUTATION TEST CAUGHT MISSING. Without it a session
       is good forever, whatever the column says. */
    ROW = live({ expires_at: past() });
    expect(await resolveSession(admin, SESSION)).toMatchObject({ ok: false, reason: "expired" });
  });

  it("refuses one that was revoked", async () => {
    ROW = live({ revoked_at: new Date().toISOString() });
    expect(await resolveSession(admin, SESSION)).toMatchObject({ ok: false });
  });

  it("refuses every session of a login that was turned off", async () => {
    /* "Disabled" has to mean disabled now, not in a fortnight. */
    ROW = live({ customer_logins: { id: "login-1", customer_id: "c", disabled_at: new Date().toISOString() } });
    expect(await resolveSession(admin, SESSION)).toMatchObject({ ok: false });
  });

  it("never asks the database about something that is not token-shaped", async () => {
    let asked = false;
    const watching = { from: () => { asked = true; return admin.from("customer_sessions"); } };
    for (const bad of ["", "short", "' or 1=1 --", "has a space", "a".repeat(200)]) {
      const out = await resolveSession(watching, bad);
      expect(out.ok, bad).toBe(false);
    }
    expect(asked).toBe(false);
  });

  it("says nothing different for revoked than for never-existed", async () => {
    const revoked = await resolveSession(admin, SESSION);
    ROW = live({ revoked_at: new Date().toISOString() });
    const gone = await resolveSession(admin, SESSION);
    ROW = null;
    const never = await resolveSession(admin, SESSION);
    expect(revoked.ok).toBe(true);
    expect(gone.reason).toBe(never.reason);
  });
});

describe("opening one", () => {
  it("stores the hash and hands back the secret once", async () => {
    const out = await startSession(admin, "login-1", "Mozilla/5.0 (Windows NT 10.0) Chrome/120");
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(TOKENS[0].token_hash).toBe(hashToken(out.token));
    expect(JSON.stringify(TOKENS[0])).not.toContain(out.token);
  });

  it("expires in a fortnight, not never", async () => {
    const out = await startSession(admin, "login-1");
    const days = (new Date(out.expiresAt).getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(SESSION_DAYS - 1);
    expect(days).toBeLessThan(SESSION_DAYS + 1);
  });
});

describe("ending them", () => {
  it("revokes one without touching the rest", async () => {
    await revokeSession(admin, SESSION);
    expect(UPDATES.some((u) => u.patch.revoked_at)).toBe(true);
  });

  it("ignores a token that is not even token-shaped", async () => {
    await revokeSession(admin, "nonsense");
    expect(UPDATES).toHaveLength(0);
  });

  it("revokes every session of a login, for a password reset", async () => {
    await revokeAllSessions(admin, "login-1");
    expect(UPDATES.some((u) => u.patch.revoked_at && u.key === "login-1")).toBe(true);
  });
});

describe("the two doors", () => {
  it("takes a link when that is all there is", async () => {
    LINK = { id: "tok-1", customer_id: "CUST-000900", expires_at: null, revoked_at: null, purpose: "documents" };
    const out = await resolvePortalCaller(admin, { token: LINK_TOKEN });
    expect(out).toMatchObject({ ok: true, via: "link", customerId: "CUST-000900" });
  });

  it("prefers the session when both are sent", async () => {
    /* A signed-in customer following an old link in their own inbox
       sends both. The session is the stronger claim. */
    LINK = { id: "tok-1", customer_id: "SOMEONE-ELSE", expires_at: null, revoked_at: null, purpose: "documents" };
    const out = await resolvePortalCaller(admin, { token: LINK_TOKEN, session: SESSION });
    expect(out.via).toBe("session");
    expect(out.customerId).toBe("CUST-000315");
  });

  it("falls back to the link when the session has gone stale", async () => {
    ROW = live({ expires_at: past() });
    LINK = { id: "tok-1", customer_id: "CUST-000900", expires_at: null, revoked_at: null, purpose: "documents" };
    const out = await resolvePortalCaller(admin, { token: LINK_TOKEN, session: SESSION });
    expect(out).toMatchObject({ ok: true, via: "link" });
  });

  it("reports a dead session as a session, so the page offers a password box", async () => {
    ROW = null;
    const out = await resolvePortalCaller(admin, { session: SESSION });
    expect(out).toMatchObject({ ok: false, via: "session" });
  });

  it("refuses when neither is sent", async () => {
    expect(await resolvePortalCaller(admin, {})).toMatchObject({ ok: false, reason: "missing" });
  });
});
