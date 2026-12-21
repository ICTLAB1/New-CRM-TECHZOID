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
      SAAS_APP_URL: "https://app.test", SAAS_SIGNUP_ECHO_TOKEN: "1",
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

d("console v2: full control of a customer, and support access", () => {
  const P = (action, body, tok = platformToken) => call("platform/{action}", { params: { action }, body, headers: { authorization: `Bearer ${tok}` } });
  const signIn = (email, password, code = A) => call("auth/v1/token", { url: "auth/v1/token?grant_type=password", headers: ws(code), body: { email, password } });
  const forget = async () => { const { forgetTenant } = await import("./control.mjs"); forgetTenant(); };

  it("dashboard adds up the business", async () => {
    const r = await P("dashboard", {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.mrr).toBeGreaterThan(0);
    expect(r.body.arr).toBe(Math.round(r.body.mrr * 12 * 100) / 100);
    expect(r.body.support.open).toBeGreaterThanOrEqual(1);
  });

  it("lists a customer's users and changes them — disabling frees a licence and locks them out", async () => {
    const r = await P("tenantUsers", { id: ids.a });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const u1 = r.body.users.find((u) => u.email === "user1@acme.test");
    expect(u1.role).toBe("Sales");
    expect(r.body.seats.used).toBe(4);
    expect((await P("tenantUserUpdate", { id: ids.a, userId: u1.id, role: "Manager" })).status).toBe(200);
    expect((await P("tenantUserUpdate", { id: ids.a, userId: u1.id, disabled: true })).status).toBe(200);
    expect([400, 403]).toContain((await signIn("user1@acme.test", "user-pass-1")).status);
    const after = await P("tenantUsers", { id: ids.a });
    expect(after.body.seats.used).toBe(3);
    expect(after.body.users.find((u) => u.id === u1.id)).toMatchObject({ role: "Manager", disabled: true });
    expect((await P("tenantUserUpdate", { id: ids.a, userId: u1.id, disabled: false, password: "new-pass-22" })).status).toBe(200);
    expect((await signIn("user1@acme.test", "new-pass-22")).status).toBe(200);
  });

  it("adds a user from the console, within the licences bought", async () => {
    const full = await P("tenantUserAdd", { id: ids.a, email: "extra@acme.test", password: "extra-pass-1" });
    expect(full.status).toBe(402);
    await P("seats", { id: ids.a, seats: 5 }); await forget();
    const ok = await P("tenantUserAdd", { id: ids.a, email: "extra@acme.test", name: "Extra", role: "Sales", password: "extra-pass-1" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await signIn("extra@acme.test", "extra-pass-1")).status).toBe(200);
  });

  it("usage and health", async () => {
    const r = await P("tenantUsage", { id: ids.a });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.counts.find((c) => c.label === "Customers").total).toBe(1);
    expect(r.body.health.score).toBeGreaterThan(0);
  });

  it("per-customer features: switch one on beyond the plan, one off within it", async () => {
    const r = await P("setFeatures", { id: ids.a, states: { campaigns: "on", whatsapp: "off" } });
    expect(r.status).toBe(200);
    await forget();
    const w = await call("workspace", { method: "GET", headers: ws(A) });
    expect(w.body.modules).toContain("campaigns");
    expect(w.body.modules).not.toContain("whatsapp");
    const f = await P("features", { id: ids.a });
    expect(f.body.modules.find((m) => m.key === "campaigns")).toMatchObject({ inPlan: false, state: "on", effective: true });
    await P("setFeatures", { id: ids.a, states: {} }); await forget();
  });

  let supportTokens;
  it("support access: a one-time code opens their CRM as an Admin that is not a seat", async () => {
    const r = await P("supportAccess", { id: ids.a, reason: "Checking a quotation layout", minutes: 30 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const code = /#zf-support=([\w-]+)/.exec(r.body.url)[1];
    expect(r.body.url).toContain(`?w=${A}`);
    const ex = await call("support/{action}", { params: { action: "exchange" }, headers: ws(A), body: { code } });
    expect(ex.status, JSON.stringify(ex.body)).toBe(200);
    supportTokens = ex.body;
    expect(ex.body.user.email).toBe("support@zoidflow.support");
    /* Can't be used twice. */
    expect((await call("support/{action}", { params: { action: "exchange" }, headers: ws(A), body: { code } })).status).toBe(400);
    /* Sees everything their Admin sees. */
    const rows = await call("q", { headers: ws(A, ex.body.access_token), body: { table: "customers", op: "select", select: "id" } });
    expect(rows.body.data).toHaveLength(1);
    /* Not a seat. */
    const u = await P("tenantUsers", { id: ids.a });
    expect(u.body.seats.used).toBe(5);
    expect(u.body.users.find((x) => x.support)).toBeTruthy();
    /* No password works for the support account. */
    expect((await signIn("support@zoidflow.support", "")).status).toBe(400);
    /* Its session refreshes, but never beyond the 30 minutes. */
    const re = await call("auth/v1/token", { url: "auth/v1/token?grant_type=refresh_token", headers: ws(A), body: { refresh_token: ex.body.refresh_token } });
    expect(re.status).toBe(200);
    expect(re.body.expires_at).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 30 * 60 + 5);
    /* The code is useless in another workspace. */
    const r2 = await P("supportAccess", { id: ids.a, reason: "again" });
    const code2 = /#zf-support=([\w-]+)/.exec(r2.body.url)[1];
    expect((await call("support/{action}", { params: { action: "exchange" }, headers: ws(B), body: { code: code2 } })).status).toBe(400);
    /* Recorded. */
    const log = await P("supportSessions", { id: ids.a });
    expect(log.body.sessions[0].reason).toBe("again");
    const audit = await P("auditLog", { id: ids.a });
    expect(audit.body.entries.some((e) => e.action === "support_access")).toBe(true);
  });

  it("announcements reach the right customers", async () => {
    expect((await P("announcementSave", { title: "Growth news", audience: "plans", plans: ["growth"] })).status).toBe(200);
    expect((await P("announcementSave", { title: "For everyone", tone: "warning" })).status).toBe(200);
    const a = await call("workspace", { method: "GET", headers: ws(A) });
    expect(a.body.announcements.map((x) => x.title).sort()).toEqual(["For everyone", "Growth news"]);
    const b = await call("workspace", { method: "GET", headers: ws(B) });
    expect(b.body.announcements.map((x) => x.title)).toEqual(["For everyone"]);
  });

  it("raises a numbered GST invoice for a subscription, once", async () => {
    await P("settingsSave", { seller: { legalName: "TechZoid Technologies Private Limited", invoicePrefix: "ZF", gstin: "07AAACT0000A1Z5" } });
    const d = await P("get", { id: ids.a });
    const sub = d.body.subscriptions.find((x) => x.term_months > 0 && !x.cancelled);
    const r = await P("invoiceIssue", { subscriptionId: sub.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.invoice.number).toMatch(/^ZF\/\d{4}-\d{2}\/0001$/);
    expect(Number(r.body.invoice.total)).toBeCloseTo(Number(sub.amount) * 1.18, 1);
    const again = await P("invoiceIssue", { subscriptionId: sub.id });
    expect(again.body.existed).toBe(true);
    const full = await P("invoice", { invoiceId: r.body.invoice.id });
    expect(full.body.seller.legalName).toMatch(/TechZoid/);
    expect(full.body.buyer.name).toBe("Acme Industries");
  });

  it("console roles: support staff can help customers but not change prices", async () => {
    expect((await P("addAdmin", { email: "help@platform.test", name: "Helper", password: "helper-pass-1", role: "support" })).status).toBe(200);
    const login = await call("platform/{action}", { params: { action: "login" }, body: { email: "help@platform.test", password: "helper-pass-1" } });
    const tok = login.body.token;
    expect((await P("savePlan", { code: "growth", name: "Growth", price: 1 }, tok)).status).toBe(403);
    expect((await P("supportAccess", { id: ids.a, reason: "ticket" }, tok)).status).toBe(200);
    expect((await P("macroSave", { title: "Hello", body: "Hi {name}" }, tok)).status).toBe(200);
    const me = (await P("admins", {})).body.admins.find((a) => a.email === "owner@platform.test");
    expect((await P("adminUpdate", { adminId: me.id, role: "support" })).status).toBe(400);
  });
});

d("self-service trial sign-up", () => {
  const P = (action, body) => call("platform/{action}", { params: { action }, body, headers: { authorization: `Bearer ${platformToken}` } });
  const S = (action, body) => call("signup/{action}", { params: { action }, body });
  const signIn = (email, password, code) => call("auth/v1/token", { url: "auth/v1/token?grant_type=password", headers: ws(code), body: { email, password } });
  let signupSlug;

  it("a stranger registers, confirms their email, and their CRM is built on the trial", async () => {
    const avail = await S("check", { slug: "freshco" });
    expect(avail.body.available).toBe(true);
    const start = await S("start", { companyName: "Fresh Co", name: "Nina Rao", email: "nina@freshco.test", password: "fresh-pass-1", slug: "freshco" });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    expect(start.body.slug).toBe("freshco");
    const token = start.body.token;
    expect(token).toBeTruthy();
    /* Nothing is built until the link is opened. */
    expect((await P("overview", {})).body.tenants.some((t) => t.slug === "freshco")).toBe(false);

    const v = await S("verify", { token });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    signupSlug = v.body.slug;
    expect(v.body.signInUrl).toContain("?w=freshco");
    /* They can sign in with the password they chose, and it's a trial. */
    const login = await signIn("nina@freshco.test", "fresh-pass-1", signupSlug);
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const w = await call("workspace", { method: "GET", headers: ws(signupSlug) });
    expect(w.body.status).toBe("trial");
    /* Opening the link twice is harmless. */
    const again = await S("verify", { token });
    expect(again.status).toBe(200);
    expect(again.body.existed).toBe(true);
    /* It shows up in the owner's console. */
    expect((await P("overview", {})).body.tenants.some((t) => t.slug === "freshco")).toBe(true);
  }, 120_000);

  it("won't let the same email start a second live trial, and a bad link is refused", async () => {
    const dup = await S("start", { companyName: "Fresh Again", name: "Nina", email: "nina@freshco.test", password: "fresh-pass-2" });
    expect(dup.status).toBe(409);
    expect((await S("verify", { token: "not-a-real-token" })).status).toBe(400);
  });

  it("auto-generates a free workspace code from the company name", async () => {
    const start = await S("start", { companyName: "Fresh Co", name: "Omar", email: "omar@other.test", password: "omar-pass-1" });
    expect(start.status).toBe(200);
    /* 'freshco' is taken, so a different code is chosen. */
    expect(start.body.slug).not.toBe(signupSlug);
    expect(start.body.slug.startsWith("fresh")).toBe(true);
  });

  it("the owner can switch self-service sign-up off", async () => {
    expect((await P("settingsSave", { signup: { enabled: false } })).status).toBe(200);
    const off = await S("start", { companyName: "Late Co", name: "X", email: "x@late.test", password: "late-pass-1" });
    expect(off.status).toBe(403);
    await P("settingsSave", { signup: { enabled: true, trialDays: 14, seats: 3 } });
  });
});

/* Both suites share the databases; drop them once, at the very end. */
afterAll(async () => {
  if (!BASE) return;
  /* Every tenant database built in this run — including the self-service
     sign-ups, whose codes aren't known up front — so nothing is left behind. */
  const toDrop = new Set([CONTROL, `crm_t_${A}`, `crm_t_${B}`]);
  try {
    const curl = new URL(BASE); curl.pathname = `/${CONTROL}`;
    const ctl = new pg.Client({ connectionString: curl.toString() });
    await ctl.connect();
    for (const r of (await ctl.query("select db_name from tenants")).rows) toDrop.add(r.db_name);
    await ctl.end();
  } catch { /* control DB may already be gone */ }
  const { closePool } = await import("../db.mjs");
  const { closeControlPool } = await import("./control.mjs");
  await closePool(); await closeControlPool();
  const admin = new pg.Client({ connectionString: BASE });
  await admin.connect();
  for (const db of toDrop) await admin.query(`drop database if exists ${db} with (force)`);
  await admin.end();
});
