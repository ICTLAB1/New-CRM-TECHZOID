/**
 * After every release of the subscription edition: bring the control
 * database and EVERY customer's database up to the current migrations.
 * Run by .github/workflows/saas-deploy.yml with CONTROL_DATABASE_URL and
 * SAAS_PG_URL read from the Function App. Prints names and counts only.
 */
import pg from "pg";
import { applyControlSchema } from "../api/lib/saas/control.mjs";
import { upgradeAll } from "../api/lib/saas/provision.mjs";

const ctl = new pg.Client({ connectionString: process.env.CONTROL_DATABASE_URL, ssl: process.env.PGSSL === "off" ? false : { rejectUnauthorized: true } });
await ctl.connect();
const files = await applyControlSchema(ctl);
console.log(`control database: ${files.length} file(s) applied`);
const { rows } = await ctl.query("select db_name from tenants where status = 'ready' order by created_at");
await ctl.end();

const results = await upgradeAll(rows.map((r) => r.db_name), { log: (m) => console.log("  " + m) });
let failed = 0;
for (const r of results) {
  if (r.error) { failed += 1; console.log(`::error::${r.db}: ${r.error}`); }
  else console.log(`${r.db}: ${r.applied} new migration(s)`);
}
console.log(`${results.length} customer database(s) checked, ${failed} failed`);
process.exit(failed ? 1 : 0);
