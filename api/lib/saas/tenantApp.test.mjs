import { describe, expect, it } from "vitest";
import { currentTenant, runInTenant, withWorkspaceParam } from "./context.mjs";
import { installEnvOverlay, tenantValue } from "./envOverlay.mjs";
import { kindOf, tenantApp, tenantHttpHandler, tenantTimerHandler, workspaceOf } from "./tenantApp.mjs";

const req = (url, { method = "POST", headers = {} } = {}) => ({
  url, method, headers: new Headers(headers), text: async () => "{}",
});
const tenant = (slug, status = "active") => ({ id: `id-${slug}`, slug, dbName: `crm_t_${slug}`, env: {}, licence: { status, seats: 5 } });

describe("which workspace", () => {
  it("reads the header first, then ?w=", () => {
    expect(workspaceOf(req("https://x/api/q", { headers: { "X-Workspace": "Acme" } }))).toBe("acme");
    expect(workspaceOf(req("https://x/api/portal?w=beta&t=1"))).toBe("beta");
    expect(workspaceOf(req("https://x/api/q"))).toBe("");
  });
  it("classifies requests for the licence", () => {
    expect(kindOf("auth/v1/token", "POST")).toBe("auth");
    expect(kindOf("q", "POST")).toBe("read");
    expect(kindOf("email-send", "POST")).toBe("write");
    expect(kindOf("portal", "GET")).toBe("read");
  });
});

describe("the per-customer handler", () => {
  const load = async (code) => ({ acme: tenant("acme"), old: tenant("old", "readonly"), gone: tenant("gone", "locked") })[code] ?? null;
  const seen = async () => ({ status: 200, jsonBody: { tenant: currentTenant()?.slug ?? null, readOnly: currentTenant()?.readOnly } });

  it("refuses a request that names no workspace", async () => {
    expect((await tenantHttpHandler("q", seen, { load })(req("https://x/api/q"))).status).toBe(400);
  });
  it("refuses an unknown workspace", async () => {
    expect((await tenantHttpHandler("q", seen, { load })(req("https://x/api/q", { headers: { "x-workspace": "nope" } }))).status).toBe(404);
  });
  it("runs the handler as that customer", async () => {
    const r = await tenantHttpHandler("q", seen, { load })(req("https://x/api/q", { headers: { "x-workspace": "acme" } }));
    expect(r.jsonBody).toEqual({ tenant: "acme", readOnly: false });
    expect(currentTenant()).toBeNull();     // nothing leaks out of the request
  });
  it("read-only: reads run (flagged), sends are refused", async () => {
    const h = { headers: { "x-workspace": "old" } };
    expect((await tenantHttpHandler("q", seen, { load })(req("https://x/api/q", h))).jsonBody.readOnly).toBe(true);
    expect((await tenantHttpHandler("email-send", seen, { load })(req("https://x/api/email-send", h))).status).toBe(402);
  });
  it("locked: only signing in", async () => {
    const h = { headers: { "x-workspace": "gone" } };
    expect((await tenantHttpHandler("q", seen, { load })(req("https://x/api/q", h))).status).toBe(402);
    expect((await tenantHttpHandler("auth/v1/token", seen, { load })(req("https://x/api/auth/v1/token", h))).status).toBe(200);
  });
  it("two customers at once never see each other", async () => {
    const slow = async () => { await new Promise((r) => setTimeout(r, 5)); return seen(); };
    const loadAny = async (c) => tenant(c);
    const runs = await Promise.all(Array.from({ length: 40 }, (_, i) => {
      const code = i % 2 ? "alpha" : "bravo";
      return tenantHttpHandler("q", slow, { load: loadAny })(req("https://x/api/q", { headers: { "x-workspace": code } }))
        .then((r) => [code, r.jsonBody.tenant]);
    }));
    for (const [asked, got] of runs) expect(got).toBe(asked);
  });
});

describe("timers", () => {
  it("run once per customer whose licence allows jobs, each in its own context", async () => {
    const ran = [];
    const list = async () => [tenant("a"), tenant("b", "readonly"), tenant("c", "grace"), tenant("d", "locked")];
    await tenantTimerHandler("followups-run", async () => { ran.push(currentTenant().slug); }, { list })({}, {});
    expect(ran).toEqual(["a", "c"]);
  });
  it("one customer failing does not stop the next", async () => {
    const ran = [];
    const list = async () => [tenant("a"), tenant("b")];
    await tenantTimerHandler("x", async () => {
      if (currentTenant().slug === "a") throw new Error("boom");
      ran.push(currentTenant().slug);
    }, { list })({}, {});
    expect(ran).toEqual(["b"]);
  });
  it("tenantApp wraps both kinds of registration", () => {
    const got = {};
    const app = { http: (n, c) => { got[n] = c; }, timer: (n, c) => { got[n] = c; } };
    const t = tenantApp(app);
    t.http("q", { route: "q", handler: () => {} });
    t.timer("followups-run", { schedule: "0 0 4 * * *", handler: () => {} });
    expect(got.q.route).toBe("q");
    expect(got["followups-run"].schedule).toBe("0 0 4 * * *");
  });
});

describe("per-customer environment", () => {
  const real = { JWT_SECRET: "m".repeat(40), SAAS_APP_URL: "https://app.example.com/", WHATSAPP_TOKEN: "platform" };
  it("derives a different signing key for every customer", () => {
    const a = tenantValue(tenant("a"), "JWT_SECRET", real);
    const b = tenantValue(tenant("b"), "JWT_SECRET", real);
    expect(a).toHaveLength(64);
    expect(a).not.toBe(b);
    expect(a).not.toBe(real.JWT_SECRET);
  });
  it("a customer's own settings apply, but never to platform-only names", () => {
    const t = { ...tenant("a"), env: { WHATSAPP_TOKEN: "theirs", SAAS_PG_URL: "postgres://evil" } };
    expect(tenantValue(t, "WHATSAPP_TOKEN", real)).toBe("theirs");
    expect(tenantValue(t, "SAAS_PG_URL", real)).toBeUndefined();
    expect(tenantValue(t, "CRM_PUBLIC_URL", real)).toBe("https://app.example.com");
  });
  it("process.env answers per customer only inside that customer", () => {
    process.env.JWT_SECRET = "z".repeat(40);
    installEnvOverlay();
    const outside = process.env.JWT_SECRET;
    const inside = runInTenant(tenant("a"), () => process.env.JWT_SECRET);
    expect(outside).toBe("z".repeat(40));
    expect(inside).not.toBe(outside);
    expect(runInTenant(tenant("a"), () => withWorkspaceParam("https://app.example.com/api/portal?t=1")))
      .toBe("https://app.example.com/api/portal?t=1&w=a");
  });
});

describe("plans include different parts of the CRM", () => {
  const starter = { ...tenant("small"), modules: [], planName: "Starter" };
  const growth = { ...tenant("mid"), modules: ["whatsapp", "followups"], planName: "Growth" };
  const all = { ...tenant("big"), modules: null, planName: "Enterprise" };
  const load = async (c) => ({ small: starter, mid: growth, big: all })[c] ?? null;
  const ok = async () => ({ status: 200, jsonBody: { ok: true } });
  const hit = (route, ws) => tenantHttpHandler(route, ok, { load })(req(`https://x/api/${route}`, { headers: { "x-workspace": ws } }));

  it("refuses a module's endpoint, naming the feature and the plan", async () => {
    const r = await hit("outreach-launch", "small");
    expect(r.status).toBe(403);
    expect(r.jsonBody.error).toMatch(/Prospecting & campaigns isn't included in your Starter plan/);
    expect(r.jsonBody.upgrade).toBe("campaigns");
  });
  it("lets the core through on every plan", async () => {
    expect((await hit("email-send", "small")).status).toBe(200);
    expect((await hit("q", "small")).status).toBe(200);
  });
  it("a plan with the module gets it; 'everything' gets all", async () => {
    expect((await hit("whatsapp-send", "mid")).status).toBe(200);
    expect((await hit("outreach-launch", "mid")).status).toBe(403);
    expect((await hit("outreach-launch", "big")).status).toBe(200);
  });
  it("scheduled jobs skip customers whose plan lacks the module", async () => {
    const ran = [];
    const h = tenantTimerHandler("followups-run", async () => { ran.push(currentTenant().slug); }, { list: async () => [starter, growth, all] });
    await h({}, {});
    expect(ran).toEqual(["mid", "big"]);
  });
});
