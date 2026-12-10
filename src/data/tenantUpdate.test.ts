import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * An edit must not send the columns that never change.
 *
 * ── THE FAULT THIS IS FOR ────────────────────────────────────────────
 *
 * The Edit button on a recorded tenant failed with "permission denied
 * for table customer_tenants" and saved nothing. supabase/076 takes the
 * table-level UPDATE away from `authenticated` and grants the editable
 * columns back by name, deliberately leaving out `customer_id` and
 * `tenant_id` — which is what stops a tenant row being quietly repointed
 * at another customer, and a customer's Microsoft credentials turning up
 * under somebody else's name. Postgres refuses the WHOLE statement if it
 * touches one ungranted column, so sending the full record broke the
 * edit entirely.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * The refusal happens in the database, so no amount of mocking the
 * client catches it; the real check is in supabase/tests, run against a
 * real Postgres. This is the half that belongs in the unit suite, so
 * somebody who adds a field to the edit form is told here rather than by
 * a support call.
 */

const src = readFileSync(join(process.cwd(), "src/data/tenants.ts"), "utf8");

/** The body of saveTenant, which is the only writer. */
const saveTenant = (() => {
  const from = src.indexOf("export async function saveTenant");
  const to = src.indexOf("export async function markHandedOver");
  expect(from, "saveTenant not found").toBeGreaterThan(-1);
  return src.slice(from, to);
})();

const updateCall = (() => {
  const at = saveTenant.indexOf(".update(");
  return saveTenant.slice(at, saveTenant.indexOf(".select", at));
})();

describe("saving an edited tenant", () => {
  it("updates only the columns the database grants", () => {
    expect(updateCall).toContain(".update(editable)");
  });

  /* The two the grant leaves out. Named here rather than inferred, so
     this fails loudly if either is ever added back to the update. */
  for (const column of ["customer_id", "tenant_id"]) {
    it(`does not send ${column} on an update`, () => {
      expect(updateCall).not.toContain(column);
    });
  }

  it("still sets both of them when the row is first created", () => {
    const insert = saveTenant.slice(saveTenant.indexOf(".insert("));
    expect(insert).toContain("customer_id: args.customerId");
    expect(insert).toContain("tenant_id: args.tenantId.trim()");
    expect(insert).toContain("created_by: args.createdBy");
  });

  it("keeps the editable set to what the grant actually allows", () => {
    const block = saveTenant.slice(saveTenant.indexOf("const editable = {"));
    const fields = block.slice(0, block.indexOf("};"));
    expect(fields).toContain("tenant_domain");
    expect(fields).toContain("admin_user");
    expect(fields).toContain("order_ref");
    expect(fields).toContain("notes");
    /* Written by the server, never by the browser — see supabase/076. */
    expect(fields).not.toContain("admin_secret");
    expect(fields).not.toContain("secret_set_at");
  });
});
