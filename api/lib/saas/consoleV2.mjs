import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { cq, forgetTenant } from "./control.mjs";
import { connect, seatsUsed } from "./provision.mjs";
import { dayNumber, licenceState, seatCheck, todayIST } from "./licence.mjs";
import { MODULES, MODULE_KEYS, effectiveModules } from "./modules.mjs";
import { SUPPORT_USER_EMAIL } from "../localAuth.mjs";

/**
 * The owner console's wider powers (console v2): the business dashboard,
 * full control of each customer's workspace, the support desk's tools,
 * signing in to a customer's CRM as ZoidFlow Support, ZoidFlow's own
 * invoices, announcements, console roles and the audit log.
 *
 * Every action takes (body, admin) like the ones in platform.mjs and is
 * checked against the caller's role in ROLE_ACTIONS before it runs.
 */

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const str = (v, n = 200) => String(v ?? "").trim().slice(0, n);
const int = (v) => Math.trunc(Number(v));
const sha = (s) => createHash("sha256").update(String(s)).digest("hex");
const round2 = (n) => Math.round(Number(n) * 100) / 100;

async function audit(tenantId, actor, action, detail = {}) {
  await cq("insert into audit_log (tenant_id, actor, action, detail) values ($1,$2,$3,$4)", [tenantId, actor?.id ?? null, action, detail]);
}
async function tenantRow(id) {
  const t = (await cq("select * from tenants where id = $1", [str(id, 64)])).rows[0];
  if (!t) throw new Fail(404, "No such customer.");
  return t;
}
async function inTenant(t, fn) {
  if (t.status !== "ready") throw new Fail(400, "Their CRM isn't built yet.");
  const c = connect(t.db_name);
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
async function subsOf(tenantId) {
  return (await cq(
    `select id, plan_code, term_months, seats, starts_on::text, ends_on::text, price_per_user_month, amount, cancelled, invoice_ref, coupon_code, coupon_discount
       from subscriptions where tenant_id = $1 order by starts_on`, [tenantId])).rows;
}
function currentSub(subs, today = todayIST()) {
  const d = dayNumber(today);
  const live = subs.filter((s) => !s.cancelled);
  return live.find((s) => dayNumber(s.starts_on) <= d && d <= dayNumber(s.ends_on))
    ?? live.sort((a, b) => dayNumber(b.ends_on) - dayNumber(a.ends_on))[0] ?? null;
}

/* ── who may do what ─────────────────────────────────────────────────── */

export const ROLES = ["owner", "sales", "support", "accounts"];
const READ = ["overview", "get", "quote", "dashboard", "tickets", "ticket", "macros", "coupons", "tenantUsers", "tenantUsage",
  "auditLog", "invoices", "invoice", "announcements", "admins", "settingsGet", "supportSessions", "features"];
export const ROLE_ACTIONS = {
  owner: "*",
  sales: [...READ, "create", "retry", "update", "renew", "seats", "changePlan", "extend", "resetAdmin", "ticketUpdate"],
  support: [...READ, "ticketUpdate", "ticketAssign", "ticketTags", "macroSave", "macroDelete", "supportAccess",
    "tenantUserUpdate", "tenantUserAdd", "resetAdmin", "extend"],
  accounts: [...READ, "payment", "charge", "invoiceIssue", "renew"],
};
export function mayDo(role, action) {
  const allowed = ROLE_ACTIONS[role] ?? ROLE_ACTIONS.owner;
  return allowed === "*" || allowed.includes(action);
}

/* ── SLA: when a first reply is due, by priority ─────────────────────── */

export const SLA_HOURS = { urgent: 4, high: 8, normal: 24, low: 72 };
export function slaDue(createdAt, priority, hours = SLA_HOURS) {
  return new Date(new Date(createdAt).getTime() + (hours[priority] ?? 24) * 3600_000);
}

/* ── dashboard ───────────────────────────────────────────────────────── */

export function businessNumbers(tenants, today = todayIST()) {
  /* tenants: [{ status, suspended, subs:[...], plan names... }] */
  const d = dayNumber(today);
  let mrr = 0; const planMix = {}; const renewals = { d30: [], d60: [], d90: [] }; const atRisk = [];
  let live = 0; let trial = 0;
  for (const t of tenants) {
    if (t.status !== "ready") continue;
    const lic = licenceState({ subscriptions: t.subs, suspended: t.suspended, today });
    const cur = currentSub(t.subs, today);
    if (["active", "grace"].includes(lic.status) && cur && cur.term_months > 0) {
      live += 1;
      mrr += Number(cur.price_per_user_month) * cur.seats;
      planMix[cur.plan_code] = (planMix[cur.plan_code] ?? 0) + 1;
    }
    if (lic.status === "trial") trial += 1;
    if (lic.endsOn) {
      const left = dayNumber(lic.endsOn) - d;
      const row = { id: t.id, companyName: t.company_name, slug: t.slug, endsOn: lic.endsOn, daysLeft: left, status: lic.status };
      if (left >= 0 && left <= 30) renewals.d30.push(row);
      else if (left > 30 && left <= 60) renewals.d60.push(row);
      else if (left > 60 && left <= 90) renewals.d90.push(row);
    }
    if (["grace", "readonly", "locked", "suspended"].includes(lic.status)) {
      atRisk.push({ id: t.id, companyName: t.company_name, slug: t.slug, status: lic.status, endsOn: lic.endsOn });
    }
  }
  mrr = round2(mrr);
  return { mrr, arr: round2(mrr * 12), live, trial, planMix, renewals, atRisk };
}

const dashboard = async () => {
  const tenants = (await cq("select id, slug, company_name, status, suspended, created_at from tenants where status <> 'archived'")).rows;
  for (const t of tenants) t.subs = await subsOf(t.id);
  const nums = businessNumbers(tenants);
  const [billed, paid, months, newThisMonth, tickets, firstResp] = await Promise.all([
    cq(`select (coalesce((select sum(amount) from subscriptions where not cancelled),0)
              + coalesce((select sum(amount) from charges),0))::float n`),
    cq("select coalesce(sum(amount),0)::float n from payments"),
    cq(`select to_char(date_trunc('month', paid_on), 'YYYY-MM') m, sum(amount)::float collected
          from payments where paid_on >= (current_date - interval '11 months') group by 1 order by 1`),
    cq("select count(*)::int n from tenants where status <> 'archived' and created_at >= date_trunc('month', now())"),
    cq(`select count(*) filter (where status in ('open','in_progress','waiting_customer'))::int open,
               count(*) filter (where status in ('open','in_progress','waiting_customer') and priority in ('urgent','high'))::int hot,
               count(*) filter (where status in ('open','in_progress') and first_response_at is null
                                and coalesce(due_at, created_at + interval '24 hours') < now())::int overdue,
               count(*) filter (where assigned_to is null and status in ('open','in_progress'))::int unassigned
          from support_tickets`),
    cq(`select coalesce(avg(extract(epoch from (first_response_at - created_at)) / 3600), 0)::float h
          from support_tickets where first_response_at is not null and created_at > now() - interval '30 days'`),
  ]);
  const billedWithGst = round2(billed.rows[0].n * 1.18);
  const plans = (await cq("select code, name from plans")).rows;
  const planName = Object.fromEntries(plans.map((p) => [p.code, p.name]));
  return {
    ...nums,
    planMix: Object.entries(nums.planMix).map(([code, n]) => ({ code, name: planName[code] ?? code, customers: n })),
    billedWithGst, collected: round2(paid.rows[0].n), outstanding: round2(billedWithGst - paid.rows[0].n),
    collectedByMonth: months.rows, newThisMonth: newThisMonth.rows[0].n,
    support: { ...tickets.rows[0], avgFirstResponseHours: round2(firstResp.rows[0].h) },
    today: todayIST(),
  };
};

/* ── a customer's users ──────────────────────────────────────────────── */

const tenantUsers = async (b) => {
  const t = await tenantRow(b.id);
  return inTenant(t, async (c) => {
    const { rows } = await c.query(
      `select p.id, p.name, p.email, p.role, p.created_at, u.last_sign_in_at,
              (u.banned_until is not null and u.banned_until > now()) as disabled
         from public.profiles p join auth.users u on u.id = p.id
        where coalesce(p.email,'') <> '' and u.deleted_at is null
        order by (lower(p.email) = $1), p.role, p.name`, [SUPPORT_USER_EMAIL]);
    const lic = licenceState({ subscriptions: await subsOf(t.id), suspended: t.suspended, today: todayIST() });
    const used = rows.filter((r) => r.email.toLowerCase() !== SUPPORT_USER_EMAIL && !r.disabled).length;
    return {
      users: rows.map((r) => ({ ...r, support: r.email.toLowerCase() === SUPPORT_USER_EMAIL })),
      seats: seatCheck({ seats: lic.seats, used, plan: lic.plan }),
    };
  });
};

const tenantUserUpdate = async (b, admin) => {
  const t = await tenantRow(b.id);
  const userId = str(b.userId, 64);
  const did = await inTenant(t, async (c) => {
    await c.query("begin");
    try {
      await c.query("set local request.jwt.claim.role = 'service_role'");
      const u = (await c.query("select p.email from public.profiles p where p.id = $1", [userId])).rows[0];
      if (!u) throw new Fail(404, "No such user.");
      const out = [];
      if (b.role && ["Admin", "Manager", "Sales"].includes(b.role)) {
        await c.query("update public.profiles set role = $2 where id = $1", [userId, b.role]);
        out.push(`role → ${b.role}`);
      }
      if (b.disabled === true) {
        await c.query("update auth.users set banned_until = '9999-12-31' where id = $1", [userId]);
        await c.query("update auth.refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);
        out.push("disabled");
      } else if (b.disabled === false) {
        await c.query("update auth.users set banned_until = null where id = $1", [userId]);
        out.push("enabled");
      }
      if (b.password) {
        if (String(b.password).length < 8) throw new Fail(400, "Use a password of at least 8 characters.");
        await c.query("update auth.users set encrypted_password = $2 where id = $1", [userId, await bcrypt.hash(String(b.password), 10)]);
        await c.query("update auth.refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);
        out.push("password reset");
      }
      if (b.signOut) {
        await c.query("update auth.refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [userId]);
        out.push("signed out everywhere");
      }
      await c.query("commit");
      return { email: u.email, changes: out };
    } catch (err) { await c.query("rollback").catch(() => {}); throw err; }
  });
  await audit(t.id, admin, "user_changed", { email: did.email, changes: did.changes });
  return { ok: true, ...did };
};

const tenantUserAdd = async (b, admin) => {
  const t = await tenantRow(b.id);
  const email = str(b.email, 320).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Fail(400, "Enter a valid email.");
  if (String(b.password ?? "").length < 8) throw new Fail(400, "Use a password of at least 8 characters.");
  const role = ["Admin", "Manager", "Sales"].includes(b.role) ? b.role : "Sales";
  const lic = licenceState({ subscriptions: await subsOf(t.id), suspended: t.suspended, today: todayIST() });
  const used = await seatsUsed(t.db_name);
  const seat = seatCheck({ seats: lic.seats, used, plan: lic.plan });
  if (!seat.allowed && !b.overSeats) throw new Fail(402, `All ${seat.limit} user licences are in use. Use Change users first.`);
  const name = str(b.name, 120) || email.split("@")[0];
  await inTenant(t, async (c) => {
    await c.query("begin");
    try {
      await c.query("set local request.jwt.claim.role = 'service_role'");
      if ((await c.query("select 1 from public.profiles where lower(email) = $1", [email])).rowCount) throw new Fail(409, "That person already has an account here.");
      const id = (await c.query(
        `insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1,$2,jsonb_build_object('name',$3::text)) returning id`,
        [email, await bcrypt.hash(String(b.password), 10), name])).rows[0].id;
      await c.query(`insert into public.profiles (id, name, email, role) values ($1,$2,$3,$4)
                     on conflict (id) do update set name = excluded.name, email = excluded.email, role = excluded.role`, [id, name, email, role]);
      const co = (await c.query("select id from public.companies order by created_at nulls last limit 1")).rows[0];
      if (co) await c.query(`insert into public.company_members (company_id, user_id, role) values ($1,$2,$3) on conflict do nothing`, [co.id, id, role]);
      await c.query("commit");
    } catch (err) { await c.query("rollback").catch(() => {}); throw err; }
  });
  await audit(t.id, admin, "user_added", { email, role });
  return { ok: true };
};

/* ── usage and health ────────────────────────────────────────────────── */

const COUNTED = [["customers", "Customers"], ["quotes", "Quotations"], ["proformas", "Proformas"], ["invoices", "Tax invoices"],
  ["orders", "Sales orders"], ["tasks", "Tasks"], ["deals", "Deals"]];

const tenantUsage = async (b) => {
  const t = await tenantRow(b.id);
  return inTenant(t, async (c) => {
    const counts = [];
    for (const [table, label] of COUNTED) {
      try {
        const r = await c.query(`select count(*)::int n,
                  count(*) filter (where created_at > now() - interval '30 days')::int recent
             from public.${table}`);
        counts.push({ label, total: r.rows[0].n, last30: r.rows[0].recent });
      } catch { counts.push({ label, total: null, last30: null }); }
    }
    const seen = (await c.query(
      `select max(last_sign_in_at) last, count(*) filter (where last_sign_in_at > now() - interval '7 days')::int active7
         from auth.users where lower(email) <> $1 and deleted_at is null`, [SUPPORT_USER_EMAIL])).rows[0];
    /* Health: signs-ins this week, work done this month, licence state. */
    const lic = licenceState({ subscriptions: await subsOf(t.id), suspended: t.suspended, today: todayIST() });
    const recentWork = counts.reduce((s, x) => s + (x.last30 ?? 0), 0);
    let score = 40;
    score += Math.min(30, (seen.active7 ?? 0) * 10);
    score += Math.min(30, recentWork * 2);
    if (["grace", "readonly"].includes(lic.status)) score -= 25;
    if (["locked", "suspended"].includes(lic.status)) score -= 45;
    score = Math.max(0, Math.min(100, score));
    return { counts, lastSignIn: seen.last, activeUsers7d: seen.active7, health: { score, label: score >= 70 ? "Healthy" : score >= 40 ? "Needs a nudge" : "At risk" } };
  });
};

/* ── per-customer features ───────────────────────────────────────────── */

const features = async (b) => {
  const t = await tenantRow(b.id);
  const lic = licenceState({ subscriptions: await subsOf(t.id), suspended: t.suspended, today: todayIST() });
  const plan = lic.plan ? (await cq("select name, modules from plans where code = $1", [lic.plan])).rows[0] : null;
  const planModules = plan ? (plan.modules ?? null) : null;
  const ov = t.feature_overrides ?? {};
  const eff = effectiveModules(planModules, ov);
  return {
    planName: plan?.name ?? lic.plan,
    modules: MODULES.map((m) => ({
      key: m.key, label: m.label, description: m.description,
      inPlan: planModules == null || planModules.includes(m.key),
      state: (ov.add ?? []).includes(m.key) ? "on" : (ov.remove ?? []).includes(m.key) ? "off" : "plan",
      effective: eff == null || eff.includes(m.key),
    })),
  };
};

const setFeatures = async (b, admin) => {
  const t = await tenantRow(b.id);
  const add = []; const remove = [];
  for (const [k, v] of Object.entries(b.states ?? {})) {
    if (!MODULE_KEYS.includes(k)) continue;
    if (v === "on") add.push(k); else if (v === "off") remove.push(k);
  }
  await cq("update tenants set feature_overrides = $2 where id = $1", [t.id, { add, remove }]);
  await audit(t.id, admin, "features_changed", { add, remove });
  forgetTenant(t.slug);
  return { ok: true, add, remove };
};

/* ── signing in to a customer's CRM as ZoidFlow Support ─────────────── */

async function ensureSupportUser(t) {
  await inTenant(t, async (c) => {
    await c.query("begin");
    try {
      await c.query("set local request.jwt.claim.role = 'service_role'");
      let id = (await c.query("select id from auth.users where lower(email) = $1", [SUPPORT_USER_EMAIL])).rows[0]?.id;
      if (!id) {
        /* No password at all: a one-time code from the console is the only way in. */
        id = (await c.query(
          `insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, null, jsonb_build_object('name','ZoidFlow Support')) returning id`,
          [SUPPORT_USER_EMAIL])).rows[0].id;
      }
      await c.query("update auth.users set deleted_at = null, banned_until = null, encrypted_password = null where id = $1", [id]);
      await c.query(`insert into public.profiles (id, name, email, role) values ($1,'ZoidFlow Support',$2,'Admin')
                     on conflict (id) do update set role = 'Admin', name = 'ZoidFlow Support'`, [id, SUPPORT_USER_EMAIL]);
      const cos = (await c.query("select id from public.companies")).rows;
      for (const co of cos) {
        await c.query(`insert into public.company_members (company_id, user_id, role) values ($1,$2,'Admin')
                       on conflict (company_id, user_id) do update set role = 'Admin'`, [co.id, id]);
      }
      await c.query("commit");
    } catch (err) { await c.query("rollback").catch(() => {}); throw err; }
  });
}

const supportAccess = async (b, admin) => {
  const t = await tenantRow(b.id);
  const reason = str(b.reason, 300);
  if (!reason) throw new Fail(400, "Say why you're opening their CRM — it's recorded.");
  const minutes = [15, 30, 60, 120, 240].includes(int(b.minutes)) ? int(b.minutes) : 60;
  await ensureSupportUser(t);
  const code = randomBytes(24).toString("base64url");
  await cq(
    `insert into support_sessions (tenant_id, admin_id, reason, ticket_id, code_hash, minutes, expires_at)
     values ($1,$2,$3,$4,$5,$6, now() + interval '10 minutes')`,
    [t.id, admin.id, reason, b.ticketId ? str(b.ticketId, 64) : null, sha(code), minutes]);
  await audit(t.id, admin, "support_access", { reason, minutes, ticket: b.ticketId ?? null });
  const base = String(process.env.SAAS_APP_URL ?? "").replace(/\/+$/, "");
  return { url: `${base}/?w=${encodeURIComponent(t.slug)}#zf-support=${code}`, minutes };
};

/** Customer side: trade the one-time code for a session that ends on time. */
export async function exchangeSupportCode(tenant, code, userAgent, asService) {
  const row = (await cq(
    `update support_sessions set used_at = now()
      where code_hash = $1 and tenant_id = $2 and used_at is null and expires_at > now()
      returning minutes`, [sha(code), tenant.id])).rows[0];
  if (!row) throw new Fail(400, "That support link has expired or was already used. Open a new one from the console.");
  const until = new Date(Date.now() + row.minutes * 60_000).toISOString();
  const { supportSession } = await import("../localAuth.mjs");
  return asService((c) => supportSession(c, until, userAgent));
}

const supportSessions = async (b) => {
  const { rows } = await cq(
    `select s.created_at, s.used_at, s.minutes, s.reason, a.email as admin_email, a.name as admin_name
       from support_sessions s left join platform_admins a on a.id = s.admin_id
      where s.tenant_id = $1 order by s.created_at desc limit 50`, [str(b.id, 64)]);
  return { sessions: rows };
};

/* ── ZoidFlow's own invoices ─────────────────────────────────────────── */

async function settings() {
  const { rows } = await cq("select key, value from platform_settings");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

function fyOf(iso) {
  const [y, m] = iso.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

const invoiceIssue = async (b, admin) => {
  const subId = b.subscriptionId ? str(b.subscriptionId, 64) : null;
  const chargeId = b.chargeId ? str(b.chargeId, 64) : null;
  if (!subId === !chargeId) throw new Fail(400, "Choose a subscription or a charge to invoice.");
  const existing = (await cq("select * from platform_invoices where subscription_id = $1 or charge_id = $2", [subId, chargeId])).rows[0];
  if (existing) return { invoice: existing, existed: true };
  let tenantId; let lines;
  if (subId) {
    const s = (await cq("select s.*, p.name plan_name from subscriptions s join plans p on p.code = s.plan_code where s.id = $1", [subId])).rows[0];
    if (!s) throw new Fail(404, "No such subscription.");
    tenantId = s.tenant_id;
    const months = s.term_months;
    lines = [{ description: `ZoidFlow ${s.plan_name} plan — ${s.seats} user${s.seats === 1 ? "" : "s"} × ${months} months (${s.starts_on.toISOString?.().slice(0, 10) ?? s.starts_on} to ${s.ends_on.toISOString?.().slice(0, 10) ?? s.ends_on})`,
      sac: "998314", qty: s.seats, rate: round2(Number(s.amount) / Math.max(1, s.seats)), amount: round2(s.amount) }];
    if (Number(s.coupon_discount) > 0) lines[0].note = `Includes coupon ${s.coupon_code} (−₹${Number(s.coupon_discount).toLocaleString("en-IN")})`;
  } else {
    const ch = (await cq("select * from charges where id = $1", [chargeId])).rows[0];
    if (!ch) throw new Fail(404, "No such charge.");
    tenantId = ch.tenant_id;
    lines = [{ description: ch.description || "ZoidFlow services", sac: "998314", qty: 1, rate: round2(ch.amount), amount: round2(ch.amount) }];
  }
  const st = await settings();
  const prefix = str(st.seller?.invoicePrefix, 20) || "ZF";
  const today = todayIST();
  const fy = fyOf(today);
  const seq = (await cq("select count(*)::int n from platform_invoices where number like $1", [`${prefix}/${fy}/%`])).rows[0].n + 1;
  const number = `${prefix}/${fy}/${String(seq).padStart(4, "0")}`;
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const gst = round2(subtotal * 0.18);
  const inv = (await cq(
    `insert into platform_invoices (number, tenant_id, subscription_id, charge_id, issued_on, lines, subtotal, gst, total, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [number, tenantId, subId, chargeId, today, JSON.stringify(lines), subtotal, gst, round2(subtotal + gst), admin.id])).rows[0];
  if (subId) await cq("update subscriptions set invoice_ref = $2 where id = $1 and invoice_ref = ''", [subId, number]);
  await audit(tenantId, admin, "invoice_issued", { number, total: inv.total });
  return { invoice: inv };
};

const invoices = async (b) => ({
  invoices: (await cq("select * from platform_invoices where tenant_id = $1 order by issued_on desc, number desc", [str(b.id, 64)])).rows,
});

const invoice = async (b) => {
  const inv = (await cq("select * from platform_invoices where id = $1", [str(b.invoiceId, 64)])).rows[0];
  if (!inv) throw new Fail(404, "No such invoice.");
  const t = await tenantRow(inv.tenant_id);
  return { invoice: inv, buyer: { name: t.company_name, gstin: t.gstin, address: t.billing_address, email: t.contact_email, phone: t.contact_phone }, seller: (await settings()).seller ?? {} };
};

/* ── console settings ────────────────────────────────────────────────── */

const settingsGet = async () => {
  const s = await settings();
  return { settings: { signup: { enabled: true, trialDays: 14, seats: 3 }, ...s }, slaHours: SLA_HOURS };
};
const settingsSave = async (b, admin) => {
  if (b.seller) {
    const clean = {};
    for (const k of ["legalName", "gstin", "pan", "address", "email", "phone", "bankName", "accountName", "accountNo", "ifsc", "upi", "invoicePrefix", "invoiceNote"]) {
      clean[k] = str(b.seller[k], k === "address" || k === "invoiceNote" ? 600 : 120);
    }
    await cq("insert into platform_settings (key, value) values ('seller', $1) on conflict (key) do update set value = excluded.value", [clean]);
  }
  if (b.signup) {
    const su = { enabled: !!b.signup.enabled, trialDays: Math.min(90, Math.max(1, int(b.signup.trialDays) || 14)), seats: Math.min(50, Math.max(1, int(b.signup.seats) || 3)) };
    await cq("insert into platform_settings (key, value) values ('signup', $1) on conflict (key) do update set value = excluded.value", [su]);
  }
  await audit(null, admin, "settings_saved", { keys: Object.keys(b) });
  return { ok: true };
};

/* ── support desk tools ──────────────────────────────────────────────── */

const macros = async () => ({ macros: (await cq("select id, title, body from support_macros order by title")).rows });
const macroSave = async (b, admin) => {
  const title = str(b.title, 120); const body = str(b.body, 4000);
  if (!title || !body) throw new Fail(400, "Give the saved reply a title and some text.");
  if (b.macroId) await cq("update support_macros set title = $2, body = $3 where id = $1", [str(b.macroId, 64), title, body]);
  else await cq("insert into support_macros (title, body, created_by) values ($1,$2,$3)", [title, body, admin.id]);
  return { ok: true };
};
const macroDelete = async (b) => { await cq("delete from support_macros where id = $1", [str(b.macroId, 64)]); return { ok: true }; };

const ticketAssign = async (b, admin) => {
  const to = b.adminId ? str(b.adminId, 64) : null;
  const t = (await cq("update support_tickets set assigned_to = $2, updated_at = now() where id = $1 returning tenant_id, number", [str(b.id, 64), to])).rows[0];
  if (!t) throw new Fail(404, "No such ticket.");
  const who = to ? (await cq("select coalesce(nullif(name,''), email) n from platform_admins where id = $1", [to])).rows[0]?.n : "nobody";
  await cq(`insert into support_messages (ticket_id, author_kind, author_name, body, internal) values ($1,'system',$2,$3,true)`,
    [str(b.id, 64), admin.name || admin.email, `Assigned to ${who}.`]);
  return { ok: true };
};
const ticketTags = async (b) => {
  const tags = [...new Set((b.tags ?? []).map((x) => str(x, 30).toLowerCase()).filter(Boolean))].slice(0, 10);
  await cq("update support_tickets set tags = $2 where id = $1", [str(b.id, 64), tags]);
  return { ok: true, tags };
};

/* ── announcements ───────────────────────────────────────────────────── */

const announcements = async () => ({
  announcements: (await cq("select * from announcements order by active desc, created_at desc limit 200")).rows,
});
const announcementSave = async (b, admin) => {
  const title = str(b.title, 140);
  if (!title) throw new Fail(400, "Give the announcement a title.");
  const tone = ["info", "success", "warning", "critical"].includes(b.tone) ? b.tone : "info";
  const audience = ["all", "plans", "tenants"].includes(b.audience) ? b.audience : "all";
  const vals = [title, str(b.body, 1000), tone, audience, (b.plans ?? []).map((p) => str(p, 40)), (b.tenantIds ?? []).map((x) => str(x, 64)),
    str(b.linkLabel, 60), /^https:\/\//.test(String(b.linkUrl ?? "")) ? str(b.linkUrl, 400) : "",
    b.startsAt || new Date().toISOString(), b.endsAt || null, b.active !== false];
  if (b.announcementId) {
    await cq(`update announcements set title=$2, body=$3, tone=$4, audience=$5, plans=$6, tenant_ids=$7, link_label=$8, link_url=$9,
              starts_at=$10, ends_at=$11, active=$12 where id=$1`, [str(b.announcementId, 64), ...vals]);
  } else {
    await cq(`insert into announcements (title, body, tone, audience, plans, tenant_ids, link_label, link_url, starts_at, ends_at, active, created_by)
              values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [...vals, admin.id]);
  }
  await audit(null, admin, "announcement_saved", { title, audience });
  return { ok: true };
};

/** What a customer's CRM shows: live announcements for them. */
export async function announcementsFor(tenant) {
  const plan = tenant.licence?.plan ?? null;
  const { rows } = await cq(
    `select id, title, body, tone, link_label, link_url from announcements
      where active and starts_at <= now() and (ends_at is null or ends_at > now())
        and (audience = 'all' or (audience = 'plans' and $1 = any(plans)) or (audience = 'tenants' and $2::uuid = any(tenant_ids)))
      order by case tone when 'critical' then 0 when 'warning' then 1 else 2 end, created_at desc limit 3`,
    [plan, tenant.id]);
  return rows;
}

/* ── console team and audit ──────────────────────────────────────────── */

const admins = async () => ({
  admins: (await cq("select id, email, name, role, active, last_login_at, created_at from platform_admins order by active desc, created_at")).rows,
  roles: ROLES,
});
const adminUpdate = async (b, admin) => {
  const id = str(b.adminId, 64);
  if (id === admin.id && (b.active === false || (b.role && b.role !== "owner"))) throw new Fail(400, "You can't remove your own owner access.");
  if (b.role && !ROLES.includes(b.role)) throw new Fail(400, "Unknown role.");
  await cq("update platform_admins set role = coalesce($2, role), active = coalesce($3, active) where id = $1",
    [id, b.role ?? null, typeof b.active === "boolean" ? b.active : null]);
  const owners = (await cq("select count(*)::int n from platform_admins where role = 'owner' and active")).rows[0].n;
  if (!owners) {
    await cq("update platform_admins set role = 'owner', active = true where id = $1", [admin.id]);
    throw new Fail(400, "There must always be at least one owner.");
  }
  await audit(null, admin, "admin_changed", { id, role: b.role, active: b.active });
  return { ok: true };
};

const auditLog = async (b) => {
  const params = [];
  let where = "";
  if (b.id) { params.push(str(b.id, 64)); where = "where l.tenant_id = $1"; }
  const { rows } = await cq(
    `select l.id, l.action, l.detail, l.at, n.company_name, n.slug, a.email actor_email, a.name actor_name
       from audit_log l left join tenants n on n.id = l.tenant_id left join platform_admins a on a.id = l.actor
       ${where} order by l.at desc limit ${Math.min(500, int(b.limit) || 200)}`, params);
  return { entries: rows };
};

export const consoleActions = {
  dashboard, tenantUsers, tenantUserUpdate, tenantUserAdd, tenantUsage, features, setFeatures,
  supportAccess, supportSessions, invoiceIssue, invoices, invoice, settingsGet, settingsSave,
  macros, macroSave, macroDelete, ticketAssign, ticketTags, announcements, announcementSave,
  admins, adminUpdate, auditLog,
};
