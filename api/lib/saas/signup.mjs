import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { SLUG, cq, forgetTenant } from "./control.mjs";
import { dbNameFor, provisionWorkspace } from "./provision.mjs";
import { todayIST, dayNumber, isoFromDay } from "./licence.mjs";
import { sendPlatformMail, sendAccessEmail } from "./support.mjs";

/**
 * Self-service trial sign-up.
 *
 *   POST /api/signup/check    { slug }                         → is this workspace code free?
 *   POST /api/signup/start    { companyName, name, email, password, slug? }
 *                                                              → emails a confirmation link
 *   POST /api/signup/verify   { token }                        → builds their CRM on the trial
 *
 * It provisions a real database per customer, so it is opened only to people
 * who can receive mail at the address they gave: `start` records the request
 * and emails a link, and nothing is built until that link is opened. Per-IP
 * and per-email limits keep it from being used to spin up databases in bulk.
 *
 * Registered on the base app (no workspace context), like the console's
 * /api/platform — a new customer has no workspace yet.
 */

const json = (status, body) => ({ status, jsonBody: body });
const str = (v, n) => String(v ?? "").trim().slice(0, n);
const sha = (s) => createHash("sha256").update(String(s)).digest("hex");
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function slugify(name) {
  return str(name, 80).toLowerCase()
    .replace(/private limited|pvt\.? ?ltd\.?|limited|llp|inc\.?/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .replace(/^[^a-z]+/, "").slice(0, 24);
}

async function slugTaken(slug) {
  const t = await cq("select 1 from tenants where slug = $1", [slug]);
  if (t.rowCount) return true;
  /* A verified sign-up that is mid-build also holds its code. */
  const s = await cq("select 1 from signups where slug = $1 and tenant_id is not null", [slug]);
  return !!s.rowCount;
}

async function freeSlug(base) {
  let slug = base || `co${randomBytes(2).toString("hex")}`;
  if (slug.length < 3) slug = `${slug}-crm`;
  for (let i = 0; i < 40; i++) {
    const candidate = i === 0 ? slug : `${slug}-${i + 1}`.slice(0, 31);
    if (SLUG.test(candidate) && !(await slugTaken(candidate))) return candidate;
  }
  return `${slug}-${randomBytes(2).toString("hex")}`.slice(0, 31);
}

async function settings() {
  const r = await cq("select value from platform_settings where key = 'signup'");
  return { enabled: true, trialDays: 14, seats: 3, ...(r.rows[0]?.value ?? {}) };
}

const ipOf = (request) => str(
  (request.headers?.get?.("x-forwarded-for") || "").split(",")[0] || request.headers?.get?.("x-client-ip") || "", 64);

async function readJson(request) {
  try { return JSON.parse((await request.text?.()) || "{}"); } catch { return {}; }
}

/* ── start: validate, throttle, record, email the confirmation link ── */

async function start(b, request) {
  const cfg = await settings();
  if (!cfg.enabled) throw new Fail(403, "Self sign-up is closed right now. Please contact us for a trial.");

  const companyName = str(b.companyName, 160);
  const name = str(b.name, 120);
  const email = str(b.email, 320).toLowerCase();
  const password = String(b.password ?? "");
  if (!companyName) throw new Fail(400, "Enter your company name.");
  if (!EMAIL.test(email)) throw new Fail(400, "Enter a valid work email.");
  if (password.length < 8) throw new Fail(400, "Choose a password of at least 8 characters.");

  /* One live trial per email. */
  const already = await cq(
    `select n.slug from signups s join tenants n on n.id = s.tenant_id
      where lower(s.admin_email) = $1 and s.verified_at is not null
        and s.created_at > now() - interval '120 days' limit 1`, [email]);
  if (already.rowCount) throw new Fail(409, "You've already started a trial with this email — sign in instead, or use your workspace code.");

  /* Per-IP throttle on unconfirmed requests. */
  const ip = ipOf(request);
  if (ip) {
    const recent = await cq(
      "select count(*)::int n from signups where ip = $1 and verified_at is null and created_at > now() - interval '1 hour'", [ip]);
    if (recent.rows[0].n >= 5) throw new Fail(429, "Too many sign-up attempts. Please try again in a little while.");
  }

  /* A code they chose, or one made from the company name. */
  let slug;
  if (b.slug != null && str(b.slug, 31)) {
    slug = str(b.slug, 31).toLowerCase();
    if (!SLUG.test(slug)) throw new Fail(400, "Workspace code: 3–31 lowercase letters, digits or hyphens, starting with a letter.");
    if (await slugTaken(slug)) throw new Fail(409, "That workspace code is taken — try another.");
  } else {
    slug = await freeSlug(slugify(companyName));
  }

  /* Replace any earlier unconfirmed request from this person. */
  await cq("delete from signups where lower(admin_email) = $1 and verified_at is null", [email]);
  const token = randomBytes(32).toString("base64url");
  await cq(
    `insert into signups (company_name, slug, admin_name, admin_email, password_hash, token_hash, ip, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7, now() + interval '24 hours')`,
    [companyName, slug, name, email, await bcrypt.hash(password, 10), sha(token), ip]);

  const base = String(process.env.SAAS_APP_URL ?? "").replace(/\/+$/, "");
  const link = `${base}/?verify=${token}`;
  const product = process.env.SAAS_PRODUCT_NAME || "ZoidFlow";
  await sendPlatformMail({
    to: email,
    subject: `Confirm your email to start your ${product} trial`,
    text: `Hi${name ? " " + name.split(" ")[0] : ""},\n\n`
      + `You're almost there. Confirm your email to build ${companyName}'s ${product} CRM — free for ${cfg.trialDays} days, up to ${cfg.seats} users, no card needed.\n\n`
      + `Confirm and open your CRM:\n${link}\n\n`
      + `Your workspace code will be: ${slug}\n\n`
      + `This link lasts 24 hours. If you didn't request this, you can ignore this email.\n\n— The ${product} team`,
    replyTo: process.env.SAAS_SUPPORT_EMAIL,
  });
  const out = { ok: true, email, slug };
  if (process.env.SAAS_SIGNUP_ECHO_TOKEN === "1") out.token = token;   // tests only
  return out;
}

/* ── verify: build their CRM on the trial plan ── */

async function verify(b) {
  const token = str(b.token, 200);
  if (!token) throw new Fail(400, "That confirmation link is missing its code.");
  const row = (await cq("select * from signups where token_hash = $1", [sha(token)])).rows[0];
  if (!row) throw new Fail(400, "That confirmation link isn't valid. Start the sign-up again.");

  const base = String(process.env.SAAS_APP_URL ?? "").replace(/\/+$/, "");
  const signInUrl = (slug) => `${base}/?w=${encodeURIComponent(slug)}`;

  /* Opened twice: the CRM is already built — just send them in. */
  if (row.verified_at && row.tenant_id) {
    return { ok: true, slug: row.slug, email: row.admin_email, signInUrl: signInUrl(row.slug), existed: true };
  }
  if (new Date(row.expires_at) <= new Date()) throw new Fail(400, "That confirmation link has expired. Start the sign-up again.");

  const cfg = await settings();
  const plan = (await cq("select * from plans where code = 'trial'")).rows[0];
  if (!plan) throw new Fail(500, "The trial plan isn't set up. Please contact support.");

  /* The code may have been taken since they asked. */
  let slug = row.slug;
  if (await slugTaken(slug)) slug = await freeSlug(slug);
  const seats = Math.max(plan.min_users || 1, Number(cfg.seats) || 3);
  const startsOn = todayIST();
  const endsOn = isoFromDay(dayNumber(startsOn) + (Number(cfg.trialDays) || 14));
  const dbName = dbNameFor(slug);

  let tenantId;
  try {
    tenantId = (await cq(
      `insert into tenants (slug, company_name, contact_name, contact_email, db_name, admin_email, notes, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,null) returning id`,
      [slug, row.company_name, row.admin_name, row.admin_email, dbName, row.admin_email, "Self-service trial sign-up"])).rows[0].id;
  } catch (err) {
    if (err?.code === "23505") { slug = await freeSlug(slug); return verify(b); }
    throw err;
  }
  await cq(
    `insert into subscriptions (tenant_id, plan_code, term_months, seats, starts_on, ends_on, price_per_user_month, amount)
     values ($1,'trial',0,$2,$3,$4,0,0)`, [tenantId, seats, startsOn, endsOn]);
  await cq("insert into audit_log (tenant_id, action, detail) values ($1,'self_signup',$2)",
    [tenantId, { email: row.admin_email, slug, trialDays: Number(cfg.trialDays) || 14 }]);

  try {
    await provisionWorkspace(dbName, {
      companyName: row.company_name, adminName: row.admin_name, adminEmail: row.admin_email,
      adminPasswordHash: row.password_hash,
    });
    await cq("update tenants set status = 'ready', provision_error = null where id = $1", [tenantId]);
  } catch (err) {
    await cq("update tenants set status = 'failed', provision_error = $2 where id = $1", [tenantId, String(err?.message ?? err).slice(0, 500)]);
    throw new Fail(500, "We couldn't finish building your CRM. Our team has been alerted — please try again shortly.");
  }
  await cq("update signups set verified_at = now(), tenant_id = $2 where id = $1", [row.id, tenantId]);
  forgetTenant(slug);

  await sendAccessEmail({
    kind: "welcome", companyName: row.company_name, slug, adminName: row.admin_name,
    adminEmail: row.admin_email, endsOn,
  });
  return { ok: true, slug, email: row.admin_email, signInUrl: signInUrl(slug) };
}

async function check(b) {
  const slug = str(b.slug, 31).toLowerCase();
  if (!SLUG.test(slug)) return { available: false, reason: "3–31 lowercase letters, digits or hyphens, starting with a letter." };
  return { available: !(await slugTaken(slug)) };
}

export async function handleSignup(request) {
  if (String(request.method).toUpperCase() !== "POST") return json(405, { error: "POST only." });
  const action = String(request.params?.action ?? "");
  const b = await readJson(request);
  try {
    if (action === "check") return json(200, await check(b));
    if (action === "start") return json(200, await start(b, request));
    if (action === "verify") return json(200, await verify(b));
    return json(404, { error: "Unknown action." });
  } catch (err) {
    if (err instanceof Fail) return json(err.status, { error: err.message });
    return json(500, { error: "Something went wrong. Please try again." });
  }
}
