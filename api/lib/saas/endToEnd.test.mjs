import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The whole subscription edition against a REAL PostgreSQL: the console
 * builds two customers' CRMs from the migrations, each signs in, and the
 * test proves what must never fail —
 *
 *   · one customer's sign-in does not open another customer's data
 *   · the seat limit holds
 *   · an expired subscription goes read-only, then locked; suspension locks
 *
 * Runs when SAAS_E2E_PG points at a server it may create databases on, e.g.
 *   SAAS_E2E_PG=postgresql://postgres@localhost:5432/postgres
 * Skipped otherwise (CI has no database).
 */

const BASE = process.env.SAAS_E2E_PG;
const d = BASE ? describe : describe.skip;
const RUN = `${Date.now().toString(36)}`.slice(-5);
const CONTROL = `crm_ctl_e2e_${RUN}`;
const A = `acme${RUN}`;
const B = `beta${RUN}`;

const routes = new Map();
const fakeApp = { http: (n, c) => routes.set(c.route ?? n, c), timer: (n, c) => routes.set(`timer:${n}`, c) };

function request(url, { method = "POST", body, headers = {} } = {}) {
  const h = new Headers({ "content-type": "application/json", ...headers });
  const text = body === undefined ? "" : JSON.stringify(body);
  h.set("content-length", String(Buffer.byteLength(text)));
  return { url: `https://app.test/api/${url}`, method, headers: h, params: {}, text: async () => text };
}

async function call(route, opts = {}) {
  const cfg = routes.get(route);
  if (!cfg) throw new Error(`no route ${route}`);
  const req = request(opts.url ?? route, opts);
  if (opts.params) req.params = opts.params;
  const res = await cfg.handler(req, { error: (...a) => { if (process.env.E2E_DEBUG) console.error(...a); } });
  const body = res.jsonBody ?? (res.body ? JSON.parse(res.body) : null);
  return { status: res.status ?? 200, body };
}

const ws = (code, token) => ({ "x-workspace": code, ...(token ? { authorization: `Bearer ${token}` } : {}) });

let platformToken;
let ids = {};

d("the subscription edition, end to end", () => {
  beforeAll(async () => {
    const url = new URL(BASE);
    const admin = new pg.Client({ connectionString: BASE });
    await admin.connect();
    await admin.query(`create database ${CONTROL}`);
    await admin.end();
    url.pathname = `/${CONTROL}`;
    const ctl = new pg.Client({ connectionString: url.toString() });
    await ctl.connect();
    const { applyControlSchema } = await import("./control.mjs");
    await applyControlSchema(ctl);
    await ctl.end();

    Object.assign(process.env, {
      SAAS_MODE: "on", SAAS_PG_URL: BASE, CONTROL_DATABASE_URL: url.toString(), PGSSL: "off",
      JWT_SECRET: "e2e-master-secret-".padEnd(48, "x"), PLATFORM_OWNER_EMAIL: "owner@platform.test",
      SAAS_APP_URL: "https://app.test",
    });
    const { appFor } = await import("./register.mjs");
    const { register } = await import("../../src/functions/register.mjs");
    const { registerNetlifyFunctions } = await import("../../src/functions/netlifyBridge.mjs");
    const target = appFor(fakeApp);
    register(target);
    registerNetlifyFunctions(target);
  }, 60_000);


  it("first sign-in is only for the owner's address", async () => {
    const wrong = await call("platform/{action}", { params: { action: "setup" }, body: { email: "x@y.z", password: "long-enough-pw" } });
    expect(wrong.status).toBe(403);
    const ok = await call("platform/{action}", { params: { action: "setup" }, body: { email: "owner@platform.test", password: "owner-password-1" } });
    expect(ok.status).toBe(200);
    platformToken = ok.body.token;
    const again = await call("platform/{action}", { params: { action: "setup" }, body: { email: "owner@platform.test", password: "owner-password-1" } });
    expect(again.status).toBe(403);
  });

  const P = (action, body) => call("platform/{action}", { params: { action }, body, headers: { authorization: `Bearer ${platformToken}` } });

  it("builds two customers' empty CRMs", async () => {
    const a = await P("create", { slug: A, companyName: "Acme Industries", plan: "growth", termMonths: 12, seats: 3,
      adminEmail: "admin@acme.test", adminName: "Asha", adminPassword: "acme-pass-1" });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const b = await P("create", { slug: B, companyName: "Beta Traders", plan: "enterprise", termMonths: 36, seats: 5,
      adminEmail: "admin@beta.test", adminPassword: "beta-pass-1" });
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    ids = { a: a.body.id, b: b.body.id };
    const o = await P("overview", {});
    const acme = o.body.tenants.find((t) => t.slug === A);
    expect(acme.licence.status).toBe("active");
    expect(acme.seatsUsed).toBe(1);
    expect(acme.money.billed).toBe(999 * 3 * 12);
  }, 120_000);

  let tokenA, tokenB;

  it("each admin signs in to their own workspace only", async () => {
    const a = await call("auth/v1/token", { url: "auth/v1/token?grant_type=password", headers: ws(A), body: { email: "admin@acme.test", password: "acme-pass-1" } });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    tokenA = a.body.access_token;
    const wrongPlace = await call("auth/v1/token", { url: "auth/v1/token?grant_type=password", headers: ws(B), body: { email: "admin@acme.test", password: "acme-pass-1" } });
    expect(wrongPlace.status).toBe(400);
    const b = await call("auth/v1/token", { url: "auth/v1/token?grant_type=password", headers: ws(B), body: { email: "admin@beta.test", password: "beta-pass-1" } });
    tokenB = b.body.access_token;
    expect(tokenB).toBeTruthy();
  });

  it("starts empty, and one customer's records are invisible to the other", async () => {
    const empty = await call("q", { headers: ws(A, tokenA), body: { table: "customers", op: "select", select: "id" } });
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.body.data).toEqual([]);

    const me = await call("q", { headers: ws(A, tokenA), body: { table: "profiles", op: "select", select: "id, role, email" } });
    const adminId = me.body.data.find((p) => p.email === "admin@acme.test").id;
    expect(me.body.data.find((p) => p.email === "admin@acme.test").role).toBe("Admin");
    const ins = await call("q", { headers: ws(A, tokenA), body: { table: "customers", op: "insert", values: { id: "c-1", owner_id: adminId, data: { company: "Acme's first customer" } } } });
    expect(ins.status, JSON.stringify(ins.body)).toBe(200);

    const mine = await call("q", { headers: ws(A, tokenA), body: { table: "customers", op: "select", select: "id" } });
    expect(mine.body.data).toHaveLength(1);
    const theirs = await call("q", { headers: ws(B, tokenB), body: { table: "customers", op: "select", select: "id" } });
    expect(theirs.body.data).toEqual([]);
  });

  it("a token from one workspace is worthless in another", async () => {
    /* Acme's token, aimed at Beta's database: its signature is under Acme's
       key, so Beta treats the caller as nobody. */
    const r = await call("q", { headers: ws(B, tokenA), body: { table: "profiles", op: "select", select: "email" } });
    expect(r.status === 401 || (r.status === 200 && r.body.data.length === 0)).toBe(true);
  });

  it("holds the seat limit (3 bought: admin + 2)", async () => {
    const add = (n) => call("team-accounts", { headers: ws(A, tokenA),
      body: { action: "create_user", email: `user${n}@acme.test`, name: `User ${n}`, role: "Sales", password: "user-pass-1" } });
    expect((await add(1)).status).toBe(200);
    expect((await add(2)).status).toBe(200);
    const third = await add(3);
    expect(third.status).toBe(402);
    expect(third.body.error).toMatch(/licences are in use/);
    /* A new user can sign in with the password their admin set. */
    const u = await call("auth/v1/token", { url: "auth/v1/token?grant_type=password", headers: ws(A), body: { email: "user1@acme.test", password: "user-pass-1" } });
    expect(u.status).toBe(200);
    /* More seats from the console, then the third fits. */
    const s = await P("seats", { id: ids.a, seats: 4 });
    expect(s.status).toBe(200);
    expect(s.body.charge.amount).toBeGreaterThan(0);
    const { forgetTenant } = await import("./control.mjs"); forgetTenant();
    expect((await add(3)).status).toBe(200);
  });

  it("the workspace endpoint reports the licence", async () => {
    const r = await call("workspace", { method: "GET", headers: ws(A, tokenA) });
    expect(r.body.status).toBe("active");
    expect(r.body.companyName).toBe("Acme Industries");
    expect(r.body.seats).toMatchObject({ limit: 4, used: 4 });
    expect(r.body.planName).toBe("Growth");
    expect(r.body.modules).toContain("whatsapp");
    expect(r.body.modules).not.toContain("campaigns");
    expect(r.body.plans.map((p) => p.code)).toEqual(["starter", "growth", "enterprise"]);
    expect(r.body.catalog.modules.length).toBeGreaterThan(10);
    const blocked = await call("q", { headers: ws(A, tokenA), body: { table: "customers", op: "select", select: "id" } });
    expect(blocked.status).toBe(200);
  });

  it("expired → read-only: reads work, saving is refused", async () => {
    const { cq, forgetTenant } = await import("./control.mjs");
    await cq("update subscriptions set starts_on = current_date - 400, ends_on = current_date - 20 where tenant_id = $1", [ids.b]);
    forgetTenant();
    const read = await call("q", { headers: ws(B, tokenB), body: { table: "customers", op: "select", select: "id" } });
    expect(read.status).toBe(200);
    const meB = await call("q", { headers: ws(B, tokenB), body: { table: "profiles", op: "select", select: "id" } });
    const write = await call("q", { headers: ws(B, tokenB), body: { table: "customers", op: "insert", values: { id: "c-x", owner_id: meB.body.data[0].id, data: {} } } });
    expect(write.status).toBe(402);
    const send = await call("team-accounts", { headers: ws(B, tokenB), body: { action: "create_user", email: "n@beta.test", password: "user-pass-1" } });
    expect(send.status).toBe(402);
  });

  it("renewal from the console brings it straight back", async () => {
    const r = await P("renew", { id: ids.b, termMonths: 12, seats: 5 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const { forgetTenant } = await import("./control.mjs"); forgetTenant();
    const meB = await call("q", { headers: ws(B, tokenB), body: { table: "profiles", op: "select", select: "id" } });
    const write = await call("q", { headers: ws(B, tokenB), body: { table: "customers", op: "insert", values: { id: "c-y", owner_id: meB.body.data[0].id, data: {} } } });
    expect(write.status).toBe(200);
  });

  it("coupons: a valid code comes off the renewal, a bad one is refused with a reason", async () => {
    const save = await P("saveCoupon", { code: "renew10", kind: "percent", value: 10, appliesTo: "renewal", maxUses: 1 });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body.code).toBe("RENEW10");
    const q = await P("quote", { plan: "growth", seats: 3, termMonths: 12, coupon: "renew10", renewal: true });
    expect(q.body.couponDiscount).toBe(3596.4);
    expect(q.body.amount).toBe(32367.6);
    const wrongKind = await P("quote", { plan: "growth", seats: 3, termMonths: 12, coupon: "renew10" });
    expect(wrongKind.body.couponError).toMatch(/renewals only/);
    const unknown = await P("renew", { id: ids.a, termMonths: 12, seats: 3, coupon: "NOPE" });
    expect(unknown.status).toBe(400);
    const r = await P("renew", { id: ids.a, termMonths: 12, seats: 3, coupon: "RENEW10" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.couponDiscount).toBe(3596.4);
    const usedUp = await P("renew", { id: ids.a, termMonths: 12, seats: 3, coupon: "RENEW10" });
    expect(usedUp.status).toBe(400);
    expect(usedUp.body.error).toMatch(/used up/);
    const list = await P("coupons", {});
    expect(list.body.coupons.find((c) => c.code === "RENEW10").uses).toBe(1);
  });

  it("change plan: upgrade charges the difference and unlocks features at once", async () => {
    const pv = await P("changePlan", { id: ids.a, plan: "enterprise", preview: true });
    expect(pv.status, JSON.stringify(pv.body)).toBe(400);   // Acme has 3 users; Enterprise starts at 5
    expect(pv.body.error).toMatch(/starts at 5 users/);
    const down = await P("changePlan", { id: ids.a, plan: "starter" });
    expect(down.status, JSON.stringify(down.body)).toBe(200);
    expect(down.body.upgrade).toBe(false);
    const { forgetTenant } = await import("./control.mjs"); forgetTenant();
    let w = await call("workspace", { method: "GET", headers: ws(A, tokenA) });
    expect(w.body.planName).toBe("Starter");
    expect(w.body.modules).toEqual([]);
    const up = await P("changePlan", { id: ids.a, plan: "growth" });
    expect(up.body.upgrade).toBe(true);
    expect(up.body.charged).toBeGreaterThan(0);
    forgetTenant();
    w = await call("workspace", { method: "GET", headers: ws(A, tokenA) });
    expect(w.body.planName).toBe("Growth");
  });

  it("suspension locks everything except signing in", async () => {
    expect((await P("suspend", { id: ids.a, reason: "unpaid" })).status).toBe(200);
    const { forgetTenant } = await import("./control.mjs"); forgetTenant();
    const read = await call("q", { headers: ws(A, tokenA), body: { table: "customers", op: "select", select: "id" } });
    expect(read.status).toBe(402);
    const info = await call("workspace", { method: "GET", headers: ws(A) });
    expect(info.body.status).toBe("suspended");
    expect((await P("suspend", { id: ids.a, suspended: false })).status).toBe(200);
  });

  it("console calls need a platform token — a customer's token is not one", async () => {
    const r = await call("platform/{action}", { params: { action: "overview" }, body: {}, headers: { authorization: `Bearer ${tokenA}` } });
    expect(r.status).toBe(401);
  });

  it("scheduled jobs run once per active customer", async () => {
    const t = routes.get("timer:followups-run");
    expect(t).toBeTruthy();
    await t.handler({}, { error: () => {}, log: () => {} });   // must not throw across workspaces
  }, 60_000);
});

d("support tickets, end to end", () => {
  /* Runs after the suite above (same file, same databases). */
  const P = (action, body) => call("platform/{action}", { params: { action }, body, headers: { authorization: `Bearer ${platformToken}` } });
  const S = (action, body, token, code) => call("support/{action}", { params: { action }, body, headers: ws(code, token) });
  const mails = [];
  let tA, tUser, tB, ticketId;

  beforeAll(async () => {
    const { setMailer } = await import("./support.mjs");
    setMailer(async (m) => { mails.push(m); return { ok: true }; });
    process.env.SAAS_SUPPORT_EMAIL = "support@platform.test";
    const signIn = async (code, email, password) =>
      (await call("auth/v1/token", { url: "auth/v1/token?grant_type=password", headers: ws(code), body: { email, password } })).body.access_token;
    tA = await signIn(A, "admin@acme.test", "acme-pass-1");
    tUser = await signIn(A, "user1@acme.test", "user-pass-1");
    tB = await signIn(B, "admin@beta.test", "beta-pass-1");
  });

  it("a customer's user raises a ticket; support is emailed", async () => {
    const r = await S("create", { subject: "PDF shows wrong GST", body: "The quotation PDF shows IGST for a Delhi customer.", category: "bug", priority: "high", context: { screen: "Quotations" } }, tUser, A);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    ticketId = r.body.ticket.id;
    expect(r.body.ticket.ref).toMatch(/^TKT-\d+$/);
    expect(mails.at(-1)).toMatchObject({ to: "support@platform.test", replyTo: "user1@acme.test" });
    expect(mails.at(-1).subject).toContain("Acme Industries");
  });

  it("the ticket is visible to its raiser and their admin, never to another company", async () => {
    expect((await S("list", {}, tUser, A)).body.tickets).toHaveLength(1);
    expect((await S("list", {}, tA, A)).body.tickets).toHaveLength(1);
    expect((await S("list", {}, tB, B)).body.tickets).toHaveLength(0);
    expect((await S("get", { id: ticketId }, tB, B)).status).toBe(404);
    expect((await S("list", {}, null, A)).status).toBe(401);
  });

  it("shows in the console; an internal note stays internal; a reply reaches the customer", async () => {
    const list = await P("tickets", { status: "active" });
    expect(list.body.tickets.find((t) => t.id === ticketId)).toMatchObject({ company_name: "Acme Industries", priority: "high" });
    await P("ticketUpdate", { id: ticketId, body: "Check their state code first.", internal: true });
    const before = mails.length;
    const r = await P("ticketUpdate", { id: ticketId, body: "Fixed — set the customer's state to Delhi and re-open the quote." });
    expect(r.body.ticket.status).toBe("in_progress");
    expect(mails.length).toBe(before + 1);
    expect(mails.at(-1).to).toBe("user1@acme.test");
    const seen = await S("get", { id: ticketId }, tUser, A);
    const bodies = seen.body.messages.map((m) => m.body).join("\n");
    expect(bodies).toContain("Fixed");
    expect(bodies).not.toContain("state code first");
  });

  it("resolved, then the customer replies and it re-opens", async () => {
    await P("ticketUpdate", { id: ticketId, status: "resolved" });
    const r = await S("reply", { id: ticketId, body: "Still wrong on the proforma." }, tUser, A);
    expect(r.body.ticket.status).toBe("open");
    expect(mails.at(-1).to).toBe("support@platform.test");
  });

  it("support still works when the workspace is locked", async () => {
    await P("suspend", { id: ids.b, reason: "test" });
    const { forgetTenant } = await import("./control.mjs"); forgetTenant();
    const r = await S("create", { subject: "Please renew us", body: "Our CRM says paused.", category: "billing" }, tB, B);
    expect(r.status).toBe(200);
  });
});

/* Both suites share the databases; drop them once, at the very end. */
afterAll(async () => {
  if (!BASE) return;
  const { closePool } = await import("../db.mjs");
  const { closeControlPool } = await import("./control.mjs");
  await closePool(); await closeControlPool();
  const admin = new pg.Client({ connectionString: BASE });
  await admin.connect();
  for (const db of [CONTROL, `crm_t_${A}`, `crm_t_${B}`]) await admin.query(`drop database if exists ${db} with (force)`);
  await admin.end();
});
