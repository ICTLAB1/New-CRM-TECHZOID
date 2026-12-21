import bcrypt from "bcryptjs";
import { announcementsFor, consoleActions, mayDo } from "./consoleV2.mjs";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { derive } from "./envOverlay.mjs";
import { SLUG, cq, describeEnv, forgetTenant, sealEnv } from "./control.mjs";
import { dbNameFor, provisionWorkspace, resetUserPassword, seatsUsed } from "./provision.mjs";
import { applyCoupon, couponProblem, licenceState, proratedSeats, quote, termEnd, todayIST, dayNumber, isoFromDay } from "./licence.mjs";
import { currentTenant } from "./context.mjs";
import { seatCheck } from "./licence.mjs";
import { platformSupport, sendAccessEmail } from "./support.mjs";
import { CORE, MODULES } from "./modules.mjs";

/**
 * The owner's console API — /api/platform/<action>.
 *
 * Everything here acts on the control database and, through provisioning,
 * on customers' databases. A platform token is signed with a key derived
 * for "platform" alone: no customer's sign-in token verifies here, and no
 * platform token verifies in a customer's workspace.
 */

const json = (status, body) => ({ status, jsonBody: body });
const DECOY = "$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";
const TTL = 8 * 3600;

/* ── tokens ──────────────────────────────────────────────────────────── */

const b64 = (x) => Buffer.from(x).toString("base64url");
const key = () => derive(process.env.JWT_SECRET, "platform");

export function issuePlatformToken(admin, now = Math.floor(Date.now() / 1000)) {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify({ sub: admin.id, email: admin.email, aud: "platform", iat: now, exp: now + TTL, jti: randomUUID() }));
  const mac = createHmac("sha256", key()).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${mac}`;
}

export function verifyPlatformToken(token, now = Math.floor(Date.now() / 1000)) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const expect = createHmac("sha256", key()).update(`${parts[0]}.${parts[1]}`).digest();
  const got = Buffer.from(parts[2], "base64url");
  if (got.length !== expect.length || !timingSafeEqual(got, expect)) return null;
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); } catch { return null; }
  if (claims.aud !== "platform" || typeof claims.exp !== "number" || now > claims.exp) return null;
  return claims;
}

async function caller(request) {
  const raw = String(request.headers?.get?.("authorization") ?? "");
  const m = /^Bearer\s+(.+)$/i.exec(raw.trim());
  const claims = m ? verifyPlatformToken(m[1]) : null;
  if (!claims) return null;
  const { rows } = await cq("select id, email, name, role from platform_admins where id = $1 and active", [claims.sub]);
  return rows[0] ?? null;
}

async function audit(tenantId, actor, action, detail = {}) {
  await cq("insert into audit_log (tenant_id, actor, action, detail) values ($1, $2, $3, $4)",
    [tenantId, actor?.id ?? null, action, detail]);
}

/* ── reading ─────────────────────────────────────────────────────────── */

async function subsOf(tenantId) {
  return (await cq(
    `select id, plan_code, term_months, seats, starts_on::text, ends_on::text, price_per_user_month,
            currency, amount, cancelled, invoice_ref, notes, created_at
       from subscriptions where tenant_id = $1 order by starts_on`, [tenantId])).rows;
}

async function money(tenantId) {
  const [subs, charges, paid] = await Promise.all([
    cq("select coalesce(sum(amount),0)::float n from subscriptions where tenant_id = $1 and not cancelled", [tenantId]),
    cq("select coalesce(sum(amount),0)::float n from charges where tenant_id = $1", [tenantId]),
    cq("select coalesce(sum(amount),0)::float n from payments where tenant_id = $1", [tenantId]),
  ]);
  const billed = subs.rows[0].n + charges.rows[0].n;
  const gst = Math.round(billed * 0.18 * 100) / 100;
  return { billed, gst, billedWithGst: billed + gst, paid: paid.rows[0].n, due: Math.round((billed + gst - paid.rows[0].n) * 100) / 100 };
}

async function summary(t, { withUsage = true } = {}) {
  const subs = await subsOf(t.id);
  const licence = licenceState({ subscriptions: subs, suspended: t.suspended, today: todayIST() });
  let used = null;
  if (withUsage && t.status === "ready") {
    try { used = await seatsUsed(t.db_name); } catch { used = null; }
  }
  return {
    id: t.id, slug: t.slug, companyName: t.company_name, contactName: t.contact_name,
    contactEmail: t.contact_email, contactPhone: t.contact_phone, gstin: t.gstin,
    billingAddress: t.billing_address, adminEmail: t.admin_email, status: t.status,
    provisionError: t.provision_error, suspended: t.suspended, suspendedReason: t.suspended_reason,
    branding: t.branding, notes: t.notes, createdAt: t.created_at,
    licence, seatsUsed: used, money: await money(t.id),
  };
}

async function tenantRow(id) {
  const { rows } = await cq("select * from tenants where id = $1", [id]);
  if (!rows[0]) throw new Fail(404, "No such customer.");
  return rows[0];
}

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const str = (v, n = 200) => String(v ?? "").trim().slice(0, n);
const int = (v) => Math.trunc(Number(v));

/** Today's current (or most recent) subscription row. */
function currentSub(subs, today = todayIST()) {
  const t = dayNumber(today);
  const live = subs.filter((s) => !s.cancelled);
  return live.find((s) => dayNumber(s.starts_on) <= t && t <= dayNumber(s.ends_on))
    ?? live.sort((a, b) => dayNumber(b.ends_on) - dayNumber(a.ends_on))[0] ?? null;
}

/* ── actions ─────────────────────────────────────────────────────────── */

const actions = {
  async overview() {
    const { rows } = await cq("select * from tenants where status <> 'archived' order by created_at desc");
    const tenants = [];
    for (const t of rows) tenants.push(await summary(t));
    const plans = (await cq("select * from plans order by sort")).rows;
    const support = (await cq(
      `select count(*) filter (where status in ('open','in_progress','waiting_customer'))::int active,
              count(*) filter (where support_unread and status not in ('resolved','closed'))::int unread
         from support_tickets`)).rows[0];
    return { tenants, plans, support, today: todayIST(), catalog: { core: CORE, modules: MODULES.map(({ key, label, description }) => ({ key, label, description })) } };
  },

  async get(b) {
    const t = await tenantRow(str(b.id, 64));
    const [subs, charges, payments, log] = await Promise.all([
      subsOf(t.id),
      cq("select * from charges where tenant_id = $1 order by created_at desc", [t.id]),
      cq("select * from payments where tenant_id = $1 order by paid_on desc", [t.id]),
      cq(`select a.action, a.detail, a.at, p.email actor from audit_log a
            left join platform_admins p on p.id = a.actor where tenant_id = $1 order by at desc limit 100`, [t.id]),
    ]);
    return { tenant: await summary(t), subscriptions: subs, charges: charges.rows, payments: payments.rows,
      env: describeEnv(t.env), log: log.rows };
  },

  async quote(b) {
    const plan = (await cq("select * from plans where code = $1", [str(b.plan, 40)])).rows[0];
    if (!plan) throw new Fail(400, "Unknown plan.");
    const q = quote({ pricePerUserMonth: b.price ?? plan.price_per_user_month, seats: int(b.seats),
      termMonths: int(b.termMonths), threeYearDiscountPct: b.price != null ? 0 : plan.three_year_discount });
    const code = couponCode(b.coupon);
    if (!code || plan.code === "trial") return applyCoupon(q, null);
    try {
      return applyCoupon(q, await couponFor(code, { plan: plan.code, termMonths: int(b.termMonths), kind: b.renewal ? "renewal" : "new" }));
    } catch (err) {
      return { ...applyCoupon(q, null), couponError: err.message };
    }
  },

  /** New customer: control rows, then their own empty CRM. */
  async create(b, admin) {
    const slug = str(b.slug, 31).toLowerCase();
    if (!SLUG.test(slug)) throw new Fail(400, "Workspace code: 3–31 lowercase letters, digits or hyphens, starting with a letter.");
    const companyName = str(b.companyName, 160);
    if (!companyName) throw new Fail(400, "Company name is required.");
    const adminEmail = str(b.adminEmail || b.contactEmail, 320).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(adminEmail)) throw new Fail(400, "Enter the email of their first Admin (under \"Their first Admin\").");
    if (String(b.adminPassword ?? "").length < 8) throw new Fail(400, "Give their first Admin a temporary password of at least 8 characters.");
    const plan = (await cq("select * from plans where code = $1 and active", [str(b.plan, 40) || "standard"])).rows[0];
    if (!plan) throw new Fail(400, "Choose a plan.");
    const termMonths = plan.code === "trial" ? 0 : int(b.termMonths);
    if (plan.code !== "trial" && ![12, 36].includes(termMonths)) throw new Fail(400, "Term must be 1 year or 3 years.");
    const seats = int(b.seats);
    if (!(seats >= 1)) throw new Fail(400, "Seats must be at least 1.");
    if (seats < plan.min_users) throw new Fail(400, `${plan.name} starts at ${plan.min_users} users.`);
    const startsOn = /^\d{4}-\d{2}-\d{2}$/.test(String(b.startsOn)) ? b.startsOn : todayIST();
    const coupon = plan.code === "trial" ? null
      : await couponFor(couponCode(b.coupon), { plan: plan.code, termMonths, kind: "new" });
    const q = applyCoupon(quote({ pricePerUserMonth: b.price ?? plan.price_per_user_month, seats, termMonths,
      threeYearDiscountPct: b.price != null ? 0 : plan.three_year_discount }), coupon);

    const dbName = dbNameFor(slug);
    let tenantId;
    try {
      tenantId = (await cq(
        `insert into tenants (slug, company_name, contact_name, contact_email, contact_phone, gstin,
                              billing_address, db_name, admin_email, notes, branding, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [slug, companyName, str(b.contactName, 120), str(b.contactEmail, 320), str(b.contactPhone, 40),
         str(b.gstin, 20).toUpperCase(), str(b.billingAddress, 500), dbName, adminEmail, str(b.notes, 2000),
         { productName: str(b.productName, 60) || "" }, admin.id])).rows[0].id;
    } catch (err) {
      if (err?.code === "23505") throw new Fail(409, "That workspace code is already taken.");
      throw err;
    }
    await cq(
      `insert into subscriptions (tenant_id, plan_code, term_months, seats, starts_on, ends_on,
                                  price_per_user_month, amount, invoice_ref, created_by, coupon_code, coupon_discount)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [tenantId, plan.code, termMonths, seats, startsOn, termEnd(startsOn, termMonths), q.unitPrice, q.amount,
       str(b.invoiceRef, 60), admin.id, q.couponCode, q.couponDiscount]);
    if (Number(b.onboardingFee) > 0) {
      await cq("insert into charges (tenant_id, kind, description, amount, created_by) values ($1,'onboarding','Onboarding & set-up',$2,$3)",
        [tenantId, Number(b.onboardingFee), admin.id]);
    }
    await audit(tenantId, admin, "created", { plan: plan.code, termMonths, seats, startsOn, coupon: q.couponCode || undefined });

    try {
      const r = await provisionWorkspace(dbName, {
        companyName, adminName: str(b.adminName, 120), adminEmail, adminPassword: b.adminPassword,
        gstin: str(b.gstin, 20).toUpperCase(), address: str(b.billingAddress, 500), phone: str(b.contactPhone, 40),
      });
      await cq("update tenants set status = 'ready', provision_error = null where id = $1", [tenantId]);
      await audit(tenantId, admin, "provisioned", { migrations: r.migrationsApplied });
    } catch (err) {
      await cq("update tenants set status = 'failed', provision_error = $2 where id = $1", [tenantId, String(err?.message ?? err).slice(0, 500)]);
      await audit(tenantId, admin, "provision_failed", { error: String(err?.message ?? err).slice(0, 500) });
      throw new Fail(500, `The customer was saved but their CRM couldn't be built: ${err?.message ?? err}. Press Retry on their page.`);
    }
    forgetTenant(slug);
    const mail = await sendAccessEmail({
      companyName, slug, adminName: str(b.adminName, 120), adminEmail, password: b.adminPassword,
      seats, endsOn: plan.code === "trial" ? "" : termEnd(startsOn, termMonths),
    });
    await audit(tenantId, admin, mail.ok ? "welcome_sent" : "welcome_not_sent", { to: adminEmail });
    return { id: tenantId, slug, welcomeSent: !!mail.ok, adminEmail };
  },

  /** Finish a provisioning that failed half-way. */
  async retry(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const newEmail = str(b.adminEmail, 320).toLowerCase();
    if (newEmail && newEmail !== t.admin_email) {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) throw new Fail(400, "That admin email doesn't look right.");
      await cq("update tenants set admin_email = $2 where id = $1", [t.id, newEmail]);
      t.admin_email = newEmail;
    }
    if (String(b.adminPassword ?? "").length < 8) throw new Fail(400, "Give their first Admin a temporary password of at least 8 characters.");
    await provisionWorkspace(t.db_name, {
      companyName: t.company_name, adminName: str(b.adminName, 120), adminEmail: t.admin_email,
      adminPassword: b.adminPassword, gstin: t.gstin, address: t.billing_address,
    });
    await cq("update tenants set status = 'ready', provision_error = null where id = $1", [t.id]);
    await audit(t.id, admin, "provisioned", { retry: true });
    forgetTenant(t.slug);
    const mail = await sendAccessEmail({
      companyName: t.company_name, slug: t.slug, adminName: str(b.adminName, 120),
      adminEmail: t.admin_email, password: b.adminPassword,
    });
    await audit(t.id, admin, mail.ok ? "welcome_sent" : "welcome_not_sent", { to: t.admin_email });
    return { ok: true, welcomeSent: !!mail.ok, adminEmail: t.admin_email };
  },

  async update(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const branding = { ...(t.branding ?? {}), ...(b.branding ?? {}) };
    await cq(
      `update tenants set company_name = $2, contact_name = $3, contact_email = $4, contact_phone = $5,
              gstin = $6, billing_address = $7, notes = $8, branding = $9 where id = $1`,
      [t.id, str(b.companyName ?? t.company_name, 160), str(b.contactName ?? t.contact_name, 120),
       str(b.contactEmail ?? t.contact_email, 320), str(b.contactPhone ?? t.contact_phone, 40),
       str(b.gstin ?? t.gstin, 20).toUpperCase(), str(b.billingAddress ?? t.billing_address, 500),
       str(b.notes ?? t.notes, 2000), branding]);
    await audit(t.id, admin, "updated", {});
    forgetTenant(t.slug);
    return { ok: true };
  },

  /** Renew: a new term starting the day after the current one ends. */
  async renew(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const subs = await subsOf(t.id);
    const last = subs.filter((s) => !s.cancelled).sort((a, c) => dayNumber(c.ends_on) - dayNumber(a.ends_on))[0];
    const plan = (await cq("select * from plans where code = $1", [str(b.plan, 40) || last?.plan_code || "standard"])).rows[0];
    if (!plan || plan.code === "trial") throw new Fail(400, "Choose a paid plan to renew onto.");
    const termMonths = int(b.termMonths);
    if (![12, 36].includes(termMonths)) throw new Fail(400, "Term must be 1 year or 3 years.");
    const seats = int(b.seats || last?.seats || plan.min_users);
    /* Back-to-back with the old term if renewed early or within grace; from
       today if it lapsed long ago — nobody pays for months they were locked out. */
    const today = todayIST();
    let startsOn = last ? isoFromDay(dayNumber(last.ends_on) + 1) : today;
    if (dayNumber(startsOn) < dayNumber(today) - 15) startsOn = today;
    if (b.startsOn && /^\d{4}-\d{2}-\d{2}$/.test(b.startsOn)) startsOn = b.startsOn;
    const coupon = await couponFor(couponCode(b.coupon), { plan: plan.code, termMonths, kind: "renewal" });
    const q = applyCoupon(quote({ pricePerUserMonth: b.price ?? plan.price_per_user_month, seats, termMonths,
      threeYearDiscountPct: b.price != null ? 0 : plan.three_year_discount }), coupon);
    await cq(
      `insert into subscriptions (tenant_id, plan_code, term_months, seats, starts_on, ends_on,
                                  price_per_user_month, amount, invoice_ref, notes, created_by, coupon_code, coupon_discount)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [t.id, plan.code, termMonths, seats, startsOn, termEnd(startsOn, termMonths), q.unitPrice, q.amount,
       str(b.invoiceRef, 60), str(b.notes, 500), admin.id, q.couponCode, q.couponDiscount]);
    await audit(t.id, admin, "renewed", { plan: plan.code, termMonths, seats, startsOn, amount: q.amount, coupon: q.couponCode || undefined });
    forgetTenant(t.slug);
    return { ok: true, startsOn, endsOn: termEnd(startsOn, termMonths), ...q };
  },

  /** More (or fewer) users on the current term. Extra seats are charged pro rata. */
  async seats(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const sub = currentSub(await subsOf(t.id));
    if (!sub) throw new Fail(400, "This customer has no subscription to change.");
    const seats = int(b.seats);
    if (!(seats >= 1)) throw new Fail(400, "Seats must be at least 1.");
    const added = seats - sub.seats;
    let charge = null;
    if (added > 0 && sub.term_months > 0 && b.charge !== false) {
      charge = proratedSeats({ addSeats: added, unitPrice: sub.price_per_user_month, startsOn: sub.starts_on,
        endsOn: sub.ends_on, today: todayIST(), termMonths: sub.term_months });
      await cq(`insert into charges (tenant_id, subscription_id, kind, description, amount, created_by)
                values ($1,$2,'seats',$3,$4,$5)`,
        [t.id, sub.id, `${added} extra user(s) for ${charge.daysLeft} of ${charge.daysInTerm} days`, charge.amount, admin.id]);
    }
    await cq("update subscriptions set seats = $2 where id = $1", [sub.id, seats]);
    await audit(t.id, admin, "seats_changed", { from: sub.seats, to: seats, charge: charge?.amount ?? 0 });
    forgetTenant(t.slug);
    return { ok: true, charge };
  },

  /**
   * Move a customer to another plan for the rest of their current term —
   * an upgrade or a downgrade. Their features change at once. An upgrade is
   * charged the price difference for the days left in the term; a downgrade
   * is not refunded (the next renewal is at the lower price).
   * `preview: true` works out the charge without changing anything.
   */
  async changePlan(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const sub = currentSub(await subsOf(t.id));
    if (!sub) throw new Fail(400, "This customer has no subscription to change.");
    if (!(sub.term_months > 0)) throw new Fail(400, "They're on a free trial — use Renew to put them on a paid plan.");
    const plan = (await cq("select * from plans where code = $1", [str(b.plan, 40)])).rows[0];
    if (!plan || plan.code === "trial") throw new Fail(400, "Choose a paid plan.");
    if (plan.code === sub.plan_code) throw new Fail(400, `They're already on ${plan.name}.`);
    if (sub.seats < plan.min_users) {
      throw new Fail(400, `${plan.name} starts at ${plan.min_users} users and they have ${sub.seats}. Use Change users first.`);
    }
    const q = quote({ pricePerUserMonth: b.price ?? plan.price_per_user_month, seats: sub.seats, termMonths: sub.term_months,
      threeYearDiscountPct: b.price != null ? 0 : plan.three_year_discount });
    const diff = Math.round((q.unitPrice - Number(sub.price_per_user_month)) * 100) / 100;
    const upgrade = diff > 0;
    const pr = upgrade
      ? proratedSeats({ addSeats: sub.seats, unitPrice: diff, startsOn: sub.starts_on, endsOn: sub.ends_on, today: todayIST(), termMonths: sub.term_months })
      : { amount: 0, daysLeft: 0, daysInTerm: 0 };
    const out = { from: sub.plan_code, to: plan.code, toName: plan.name, unitPrice: q.unitPrice, oldUnitPrice: Number(sub.price_per_user_month),
      upgrade, charge: pr.amount, daysLeft: pr.daysLeft, daysInTerm: pr.daysInTerm };
    if (b.preview) return out;

    await cq("update subscriptions set plan_code = $2, price_per_user_month = $3, amount = $4 where id = $1",
      [sub.id, plan.code, q.unitPrice, q.amount]);
    if (upgrade && pr.amount > 0 && b.charge !== false) {
      await cq(`insert into charges (tenant_id, subscription_id, kind, description, amount, created_by)
                values ($1,$2,'other',$3,$4,$5)`,
        [t.id, sub.id, `Upgrade to ${plan.name}: ${sub.seats} users for ${pr.daysLeft} of ${pr.daysInTerm} days`, pr.amount, admin.id]);
    }
    await audit(t.id, admin, "plan_changed", { from: sub.plan_code, to: plan.code, charge: upgrade && b.charge !== false ? pr.amount : 0 });
    forgetTenant(t.slug);
    return { ok: true, ...out, charged: upgrade && b.charge !== false ? pr.amount : 0 };
  },

  /** Push the end date out — goodwill days, or a late payment agreed. */
  async extend(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const days = int(b.days);
    if (!(days >= 1 && days <= 365)) throw new Fail(400, "Extend by 1–365 days.");
    const subs = await subsOf(t.id);
    const last = subs.filter((s) => !s.cancelled).sort((a, c) => dayNumber(c.ends_on) - dayNumber(a.ends_on))[0];
    if (!last) throw new Fail(400, "Nothing to extend.");
    const newEnd = isoFromDay(Math.max(dayNumber(last.ends_on), dayNumber(todayIST()) - 1) + days);
    await cq("update subscriptions set ends_on = $2 where id = $1", [last.id, newEnd]);
    await audit(t.id, admin, "extended", { days, endsOn: newEnd, reason: str(b.reason, 300) });
    forgetTenant(t.slug);
    return { ok: true, endsOn: newEnd };
  },

  async suspend(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const on = b.suspended !== false;
    await cq("update tenants set suspended = $2, suspended_reason = $3 where id = $1", [t.id, on, on ? str(b.reason, 300) : ""]);
    await audit(t.id, admin, on ? "suspended" : "resumed", { reason: str(b.reason, 300) });
    forgetTenant(t.slug);
    return { ok: true };
  },

  async payment(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const amount = Number(b.amount);
    if (!(amount > 0)) throw new Fail(400, "Amount must be more than zero.");
    await cq(`insert into payments (tenant_id, amount, paid_on, mode, reference, notes, created_by)
              values ($1,$2,$3,$4,$5,$6,$7)`,
      [t.id, amount, /^\d{4}-\d{2}-\d{2}$/.test(String(b.paidOn)) ? b.paidOn : todayIST(),
       str(b.mode, 40), str(b.reference, 80), str(b.notes, 500), admin.id]);
    await audit(t.id, admin, "payment", { amount, reference: str(b.reference, 80) });
    return { ok: true };
  },

  async charge(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const amount = Number(b.amount);
    if (!(amount > 0)) throw new Fail(400, "Amount must be more than zero.");
    const kind = ["onboarding", "customisation", "other"].includes(b.kind) ? b.kind : "other";
    await cq("insert into charges (tenant_id, kind, description, amount, created_by) values ($1,$2,$3,$4,$5)",
      [t.id, kind, str(b.description, 300), amount, admin.id]);
    await audit(t.id, admin, "charge", { kind, amount });
    return { ok: true };
  },

  async resetAdmin(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const email = str(b.email, 320).toLowerCase() || t.admin_email;
    await resetUserPassword(t.db_name, email, b.password);
    await audit(t.id, admin, "password_reset", { email });
    let emailed = false;
    if (b.notify !== false) {
      const mail = await sendAccessEmail({ kind: "reset", companyName: t.company_name, slug: t.slug, adminEmail: email, password: b.password });
      emailed = !!mail.ok;
    }
    return { ok: true, emailed, email };
  },

  /** Their own integration keys (WhatsApp, IndiaMART…). Secrets are sealed. */
  async env(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    const next = { ...(t.env ?? {}) };
    for (const [k, v] of Object.entries(b.set ?? {})) if (String(v).trim()) next[k] = String(v).trim();
    for (const k of b.remove ?? []) delete next[k];
    await cq("update tenants set env = $2 where id = $1", [t.id, sealEnv(next)]);
    await audit(t.id, admin, "settings_changed", { names: Object.keys(b.set ?? {}), removed: b.remove ?? [] });
    forgetTenant(t.slug);
    return { ok: true };
  },

  async archive(b, admin) {
    const t = await tenantRow(str(b.id, 64));
    if (str(b.confirm, 40) !== t.slug) throw new Fail(400, "Type the workspace code to confirm.");
    /* The database is KEPT. Archiving hides the customer and blocks sign-in;
       dropping their data is a separate, manual decision. */
    await cq("update tenants set status = 'archived' where id = $1", [t.id]);
    await audit(t.id, admin, "archived", {});
    forgetTenant(t.slug);
    return { ok: true };
  },

  async coupons() {
    const { rows } = await cq(
      `select c.*, (select count(*)::int from subscriptions s where s.coupon_code = c.code and not s.cancelled) as uses,
              (select coalesce(sum(coupon_discount),0) from subscriptions s where s.coupon_code = c.code and not s.cancelled) as given
         from coupons c order by c.active desc, c.created_at desc`);
    return { coupons: rows };
  },

  async saveCoupon(b, admin) {
    const code = couponCode(b.code);
    if (!/^[A-Z0-9][A-Z0-9_-]{2,30}$/.test(code)) throw new Fail(400, "Coupon code: 3–31 letters, digits, - or _ (e.g. LAUNCH20).");
    const kind = b.kind === "flat" ? "flat" : "percent";
    const value = Number(b.value);
    if (!(value > 0)) throw new Fail(400, "Enter the discount.");
    if (kind === "percent" && value > 100) throw new Fail(400, "A percentage can't be more than 100.");
    const dateOrNull = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? v : null);
    const plans = (Array.isArray(b.plans) ? b.plans : []).map((p) => str(p, 40)).filter(Boolean);
    const terms = (Array.isArray(b.terms) ? b.terms : []).map(int).filter((m) => [12, 36].includes(m));
    const appliesTo = ["new", "renewal"].includes(b.appliesTo) ? b.appliesTo : "both";
    const maxUses = int(b.maxUses) > 0 ? int(b.maxUses) : null;
    await cq(
      `insert into coupons (code, description, kind, value, plans, terms, applies_to, valid_from, valid_until, max_uses, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (code) do update set description = excluded.description, kind = excluded.kind, value = excluded.value,
         plans = excluded.plans, terms = excluded.terms, applies_to = excluded.applies_to, valid_from = excluded.valid_from,
         valid_until = excluded.valid_until, max_uses = excluded.max_uses, active = excluded.active`,
      [code, str(b.description, 200), kind, value, plans, terms, appliesTo, dateOrNull(b.validFrom), dateOrNull(b.validUntil),
       maxUses, b.active !== false]);
    await audit(null, admin, "coupon_saved", { code, kind, value });
    return { ok: true, code };
  },

  async savePlan(b, admin) {
    const code = str(b.code, 40).toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,39}$/.test(code)) throw new Fail(400, "Plan code: lowercase letters and digits.");
    await cq(
      `insert into plans (code, name, price_per_user_month, min_users, three_year_discount, features, active, sort, modules, description)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (code) do update set name = excluded.name, price_per_user_month = excluded.price_per_user_month,
         min_users = excluded.min_users, three_year_discount = excluded.three_year_discount,
         features = excluded.features, active = excluded.active, sort = excluded.sort,
         modules = excluded.modules, description = excluded.description`,
      [code, str(b.name, 80) || code, Number(b.price) || 0, int(b.minUsers) || 1, Number(b.threeYearDiscount) || 0,
       JSON.stringify((b.features ?? []).map((f) => str(f, 120)).filter(Boolean)), b.active !== false, int(b.sort) || 0,
       b.modules === null ? null : (Array.isArray(b.modules) ? b.modules : []).filter((k) => MODULES.some((m) => m.key === k)),
       str(b.description, 300)]);
    await audit(null, admin, "plan_saved", { code });
    forgetTenant();
    return { ok: true };
  },
};


/* ── coupons ─────────────────────────────────────────────────────────── */

const couponCode = (v) => str(v, 31).toUpperCase().replace(/\s+/g, "");

/** The coupon for a sale, or null when none was typed. Throws a Fail when
 *  one was typed and cannot be used. */
async function couponFor(code, ctx) {
  if (!code) return null;
  const c = (await cq("select * from coupons where code = $1", [code])).rows[0];
  const uses = c ? (await cq("select count(*)::int n from subscriptions where coupon_code = $1 and not cancelled", [code])).rows[0].n : 0;
  const why = couponProblem(c, { ...ctx, today: todayIST(), uses });
  if (why) throw new Fail(400, why);
  return c;
}

/* ── the route ───────────────────────────────────────────────────────── */

async function readJson(request) {
  try { return JSON.parse(await request.text()) ?? {}; } catch { return {}; }
}

export async function handlePlatform(request, context) {
  const action = String(request.params?.action ?? "");
  if (String(request.method).toUpperCase() !== "POST") return json(405, { error: "POST only." });
  const b = await readJson(request);
  try {
    if (action === "setup") return json(200, await setup(b));
    if (action === "login") return json(200, await login(b));
    const admin = await caller(request);
    if (!admin) return json(401, { error: "Please sign in." });
    if (action === "me") {
      const { rows } = await cq("select count(*)::int n from platform_admins where active");
      return json(200, { admin, admins: rows[0].n });
    }
    const fn = action === "addAdmin" ? addAdmin : (actions[action] ?? platformSupport[action] ?? consoleActions[action]);
    if (!fn) return json(404, { error: "Unknown action." });
    if (!mayDo(admin.role, action)) return json(403, { error: `Your console role (${admin.role}) can't do that. Ask an owner.` });
    return json(200, await fn(b, admin));
  } catch (err) {
    if (err instanceof Fail || (err?.status && err.status < 500)) return json(err.status, { error: err.message });
    context?.error?.(`platform/${action} failed:`, err?.stack ?? err);
    return json(500, { error: "Something went wrong." });
  }
}

/**
 * The very first sign-in. Allowed only while no platform admin exists, and
 * only for the address set in PLATFORM_OWNER_EMAIL — and, if set, with the
 * PLATFORM_SETUP_CODE too. After that, admins are added from inside.
 */
async function setup(b) {
  const { rows } = await cq("select count(*)::int n from platform_admins");
  if (rows[0].n > 0) throw new Fail(403, "Setup is already done. Sign in instead.");
  const owner = String(process.env.PLATFORM_OWNER_EMAIL ?? "").trim().toLowerCase();
  const email = str(b.email, 320).toLowerCase();
  if (!owner || email !== owner) throw new Fail(403, "That email can't set up this platform.");
  const code = process.env.PLATFORM_SETUP_CODE;
  if (code && str(b.setupCode, 200) !== code) throw new Fail(403, "The setup code is wrong.");
  if (String(b.password ?? "").length < 10) throw new Fail(400, "Use a password of at least 10 characters.");
  const hash = await bcrypt.hash(String(b.password), 12);
  const id = (await cq("insert into platform_admins (email, name, password_hash) values ($1,$2,$3) returning id",
    [email, str(b.name, 120), hash])).rows[0].id;
  return { token: issuePlatformToken({ id, email }) };
}

async function login(b) {
  const email = str(b.email, 320).toLowerCase();
  const { rows } = await cq("select id, email, password_hash, active from platform_admins where email = $1", [email]);
  const a = rows[0];
  const ok = await bcrypt.compare(String(b.password ?? ""), a?.password_hash || DECOY);
  if (!a || !ok || !a.active) throw new Fail(401, "Wrong email or password.");
  await cq("update platform_admins set last_login_at = now() where id = $1", [a.id]);
  const first = (await cq("select count(*)::int n from platform_admins")).rows[0].n;
  return { token: issuePlatformToken(a), admins: first };
}

async function addAdmin(b, admin) {
  const email = str(b.email, 320).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Fail(400, "A valid email is required.");
  if (String(b.password ?? "").length < 10) throw new Fail(400, "Use a password of at least 10 characters.");
  const hash = await bcrypt.hash(String(b.password), 12);
  const role = ["owner", "sales", "support", "accounts"].includes(b.role) ? b.role : "support";
  await cq(`insert into platform_admins (email, name, password_hash, role) values ($1,$2,$3,$4)
            on conflict (email) do update set password_hash = excluded.password_hash, active = true, role = excluded.role`,
    [email, str(b.name, 120), hash, role]);
  await audit(null, admin, "admin_added", { email, role });
  return { ok: true };
}

/* ── the customer side: GET /api/workspace ──────────────────────────── */

/**
 * What the CRM shows about its own subscription: the banner, the lock
 * screen, Team's "7 of 10 users". Runs inside the customer's context
 * (tenantApp), so it can only ever describe the caller's own workspace.
 */
export async function handleWorkspace(request) {
  const t = currentTenant();
  if (!t) return json(404, { error: "Unknown workspace." });
  const l = t.licence ?? {};
  const out = {
    slug: t.slug, companyName: t.companyName,
    productName: t.branding?.productName || process.env.SAAS_PRODUCT_NAME || "ZoidFlow",
    accent: t.branding?.accent || null,
    status: l.status, endsOn: l.endsOn, daysLeft: l.daysLeft ?? 0, expiringSoon: !!l.expiringSoon,
    graceDaysLeft: l.graceDaysLeft ?? null, lockInDays: l.lockInDays ?? null, plan: l.plan,
    planName: t.planName ?? l.plan ?? null, modules: t.modules ?? null,
    support: process.env.SAAS_SUPPORT_EMAIL || "",
  };
  /* What every plan includes, for the "Your plan" screen and the locks in
     the menu. Prices are the public list prices. */
  try {
    const { rows } = await cq(
      `select code, name, price_per_user_month, min_users, three_year_discount, features, modules, description, sort
         from plans where active and code <> 'trial' order by sort, price_per_user_month`);
    out.plans = rows.map((p) => ({
      code: p.code, name: p.name, price: Number(p.price_per_user_month), minUsers: p.min_users,
      threeYearDiscount: Number(p.three_year_discount), features: p.features ?? [], modules: p.modules ?? null,
      description: p.description ?? "",
    }));
  } catch { out.plans = []; }
  out.catalog = { core: CORE, modules: MODULES.map(({ key, label, description, nav }) => ({ key, label, description, nav })) };
  try { out.announcements = await announcementsFor(t); } catch { out.announcements = []; }
  /* Seat numbers only for someone signed in to this workspace. */
  const auth = String(request.headers?.get?.("authorization") ?? "");
  if (/^Bearer\s+\S+/.test(auth)) {
    try {
      const { verifyToken } = await import("../identity.mjs");
      await verifyToken(auth.replace(/^Bearer\s+/i, "").trim());
      const used = await seatsUsed(t.dbName);
      out.seats = { ...seatCheck({ seats: l.seats, used, plan: l.plan }) };
    } catch { /* not signed in here — no seat numbers */ }
  }
  return json(200, out);
}
