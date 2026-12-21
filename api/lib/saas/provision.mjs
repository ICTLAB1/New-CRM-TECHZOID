import pg from "pg";
import bcrypt from "bcryptjs";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Build a brand-new, EMPTY CRM for one customer.
 *
 * Exactly the database TechZoid's own CRM runs on — every table, policy,
 * function and numbering rule, applied from supabase/ in the same order —
 * with none of TechZoid's records in it. Then one company (the customer's)
 * and one Admin (the person you name), who adds everyone else from Team,
 * up to the seats they bought.
 *
 * Re-running on a database that half-built is safe: every migration in this
 * repository is written to be re-runnable, and a ledger table records which
 * ones landed, so a retry resumes rather than repeats.
 */

const here = dirname(fileURLToPath(import.meta.url));
/* api/lib/saas → repository root. The API package copies supabase/ to the
   same relative place (infra/package-api.sh). */
/* The package carries this file at lib/saas/ AND api/lib/saas/, so look
   one and two levels up for the folder rather than trusting one layout. */
const firstDir = (...c) => c.find((d) => existsSync(d)) ?? c[0];
export const SQL_DIR = process.env.SAAS_SQL_DIR
  || firstDir(join(here, "..", "..", "..", "supabase"), join(here, "..", "..", "supabase"));

/* The subscription edition's own additions, run after everything above. */
export const SAAS_SQL_DIR = process.env.SAAS_TENANT_SQL_DIR
  || firstDir(join(here, "..", "..", "..", "saas", "tenant"), join(here, "..", "..", "saas", "tenant"));

/**
 * Files to run, in order: bootstrap, schema, every numbered migration, then
 * the subscription edition's own. A new migration added to supabase/ for
 * TechZoid's CRM reaches every customer the next time their database is
 * brought up to date (see `upgradeAll` and the deploy workflow).
 */
export function migrationFiles(dir = SQL_DIR, saasDir = SAAS_SQL_DIR) {
  const numbered = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  let extra = [];
  try { extra = readdirSync(saasDir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort(); } catch { /* none */ }
  return [
    join(dir, "azure", "000_bootstrap.sql"), join(dir, "schema.sql"),
    ...numbered.map((f) => join(dir, f)),
    ...extra.map((f) => join(saasDir, f)),
  ];
}

export function connect(dbName) {
  const base = process.env.SAAS_PG_URL;
  if (!base) throw new Error("SAAS_PG_URL is not configured.");
  const url = new URL(base);
  url.pathname = `/${dbName}`;
  return new pg.Client({
    connectionString: url.toString(),
    ssl: process.env.PGSSL === "off" ? false : { rejectUnauthorized: true },
    statement_timeout: 120_000,
  });
}

const DB_NAME = /^crm_t_[a-z0-9_]{3,40}$/;

export function dbNameFor(slug) {
  return `crm_t_${String(slug).replace(/-/g, "_")}`;
}

/** CREATE DATABASE, unless it is already there. */
export async function createDatabase(dbName) {
  if (!DB_NAME.test(dbName)) throw new Error(`Refusing database name ${dbName}.`);
  const admin = connect(new URL(process.env.SAAS_PG_URL).pathname.slice(1) || "postgres");
  await admin.connect();
  try {
    const { rowCount } = await admin.query("select 1 from pg_database where datname = $1", [dbName]);
    /* The name is checked against a strict pattern above; CREATE DATABASE
       cannot take a bind parameter. */
    if (!rowCount) await admin.query(`create database ${dbName}`);
  } finally {
    await admin.end();
  }
}

/** Apply every SQL file not yet recorded in the ledger. Returns how many ran. */
export async function applySchema(dbName, { files = migrationFiles(), log = () => {} } = {}) {
  const c = connect(dbName);
  await c.connect();
  let ran = 0;
  try {
    await c.query(`create table if not exists public.schema_migrations (
      name text primary key, applied_at timestamptz not null default now())`);
    await c.query("revoke all on public.schema_migrations from public");
    /* On Azure the API's login must be able to SET ROLE into these.
       Harmless where it already can. */
    await c.query(`do $$ begin
      if exists (select 1 from pg_roles where rolname = 'service_role') then
        begin execute 'grant anon, authenticated, service_role to ' || quote_ident(current_user);
        exception when others then null; end;
      end if; end $$`);
    const done = new Set((await c.query("select name from public.schema_migrations")).rows.map((r) => r.name));
    for (const f of files) {
      const name = f.split(/[\\/]/).slice(-2).join("/");
      if (done.has(name)) continue;
      log(`applying ${name}`);
      await c.query(readFileSync(f, "utf8"));
      /* Bootstrap creates the roles; grant them to the login straight after. */
      if (name.endsWith("000_bootstrap.sql")) {
        await c.query(`do $$ begin execute 'grant anon, authenticated, service_role to ' || quote_ident(current_user);
          exception when others then null; end $$`);
      }
      await c.query("insert into public.schema_migrations(name) values ($1) on conflict do nothing", [name]);
      ran += 1;
    }
  } finally {
    await c.end();
  }
  return ran;
}

/**
 * The customer's company and first Admin.
 * @returns {{ userId: string, companyId: string }}
 */
export async function seedWorkspace(dbName, { companyName, adminName, adminEmail, adminPassword, adminPasswordHash, gstin = "", address = "", phone = "" }) {
  const email = String(adminEmail ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("A valid admin email is required.");
  /* Self-service sign-up seals the password before this point and never
     keeps the plaintext, so it hands in a ready bcrypt hash instead. */
  if (!adminPasswordHash && String(adminPassword ?? "").length < 8) throw new Error("The admin password must be at least 8 characters.");

  const c = connect(dbName);
  await c.connect();
  try {
    await c.query("begin");
    /* As the trusted server: the role guard (041) lets only an Admin or the
       service role make somebody an Admin, and there is no Admin yet. */
    await c.query("set local request.jwt.claim.role = 'service_role'");
    const company = await c.query("select id from public.companies order by created_at nulls last limit 1");
    let companyId = company.rows[0]?.id;
    if (companyId) {
      await c.query("update public.companies set name = $2 where id = $1", [companyId, companyName]);
    } else {
      companyId = (await c.query("insert into public.companies (name) values ($1) returning id", [companyName])).rows[0].id;
    }

    /* What their quotations, invoices and emails print, until their admin
       fills in the rest under Settings → Company. */
    await c.query(
      `update public.settings
          set data = jsonb_set(coalesce(data, '{}'::jsonb), '{company}',
                coalesce(data->'company', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
                  'name', $1::text, 'gstin', nullif($2::text, ''), 'address', nullif($3::text, ''),
                  'phone', nullif($4::text, ''), 'email', $5::text)))
        where id = 'main'`,
      [companyName, gstin, address, phone, email]);

    const existing = await c.query("select id from auth.users where lower(email) = $1", [email]);
    const hash = adminPasswordHash || await bcrypt.hash(String(adminPassword), 10);
    let userId = existing.rows[0]?.id;
    if (userId) {
      await c.query("update auth.users set encrypted_password = $2 where id = $1", [userId, hash]);
    } else {
      userId = (await c.query(
        `insert into auth.users (email, encrypted_password, raw_user_meta_data)
         values ($1, $2, jsonb_build_object('name', $3::text)) returning id`,
        [email, hash, adminName || email.split("@")[0]])).rows[0].id;
    }
    await c.query(
      `insert into public.profiles (id, name, email, role) values ($1, $2, $3, 'Admin')
       on conflict (id) do update set name = excluded.name, email = excluded.email, role = 'Admin'`,
      [userId, adminName || email.split("@")[0], email]);
    await c.query(
      `insert into public.company_members (company_id, user_id, role) values ($1, $2, 'Admin')
       on conflict (company_id, user_id) do update set role = 'Admin'`,
      [companyId, userId]);
    await c.query("commit");
    return { userId, companyId };
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    await c.end();
  }
}

/** Set a new password for one of the customer's users (their Admin, usually). */
export async function resetUserPassword(dbName, email, password) {
  if (String(password ?? "").length < 8) throw new Error("The password must be at least 8 characters.");
  const c = connect(dbName);
  await c.connect();
  try {
    const hash = await bcrypt.hash(String(password), 10);
    const r = await c.query(
      "update auth.users set encrypted_password = $2 where lower(email) = lower($1) and deleted_at is null returning id",
      [email, hash]);
    if (!r.rowCount) throw new Error("No user with that email in this workspace.");
    await c.query("update auth.refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null", [r.rows[0].id]);
    return r.rows[0].id;
  } finally {
    await c.end();
  }
}

/** People who can sign in: the count seats are measured against. */
export async function seatsUsed(dbName) {
  const c = connect(dbName);
  await c.connect();
  try {
    const r = await c.query("select count(*)::int n from public.profiles where coalesce(email, '') <> '' and lower(email) <> 'support@zoidflow.support'");
    return r.rows[0].n;
  } finally {
    await c.end();
  }
}

/** All of it, for the console's "Create customer" button. */
export async function provisionWorkspace(dbName, seed, { log = () => {} } = {}) {
  await createDatabase(dbName);
  const ran = await applySchema(dbName, { log });
  const ids = await seedWorkspace(dbName, seed);
  return { ...ids, migrationsApplied: ran };
}

/**
 * Bring every customer's database up to the current migrations. Run by the
 * deploy workflow after each release, so a fix shipped for one customer
 * reaches all of them.
 */
export async function upgradeAll(dbNames, { log = () => {} } = {}) {
  const out = [];
  for (const db of dbNames) {
    try {
      out.push({ db, applied: await applySchema(db, { log: (m) => log(`${db}: ${m}`) }) });
    } catch (err) {
      out.push({ db, error: String(err?.message ?? err) });
    }
  }
  return out;
}
