import { describe, it, expect } from "vitest";
import { vendorFromRow, vendorToRow } from "./vendors";
import type { Vendor } from "../domain/purchasing/vendor";

/**
 * The storage contract for a supplier.
 *
 * supabase/080 gives the table id, owner, company and one jsonb blob, so
 * everything a supplier knows about itself survives — or does not — in
 * this round trip. Tested rather than assumed: a field silently dropped
 * on save is invisible until somebody notices their payment terms are
 * blank.
 *
 * All names and figures are invented.
 */

const vendor = (over: Partial<Vendor> = {}): Vendor => ({
  id: "v1",
  ownerId: "u1",
  name: "TEST Distributors - ignore",
  gstin: "07AAACT0000A1Z5",
  city: "New Delhi",
  state: "Delhi",
  country: "India",
  currency: "INR",
  paymentTerms: "30 days",
  leadTimeDays: 5,
  brands: ["Microsoft", "HP"],
  contacts: [{ id: "c1", name: "A Person", email: "a@example.test", forQuotes: true }],
  active: true,
  ...over,
});

const roundTrip = (v: Vendor): Vendor => {
  const row = vendorToRow(v, "co1");
  return vendorFromRow({
    id: row["id"],
    owner_id: row["owner_id"],
    company_id: row["company_id"],
    data: row["data"],
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
  });
};

describe("a supplier, stored and read back", () => {
  it("keeps every field it went in with", () => {
    const got = roundTrip(vendor());
    expect(got).toMatchObject({
      id: "v1", ownerId: "u1", name: "TEST Distributors - ignore",
      gstin: "07AAACT0000A1Z5", city: "New Delhi", state: "Delhi",
      currency: "INR", paymentTerms: "30 days", leadTimeDays: 5,
      active: true,
    });
    expect(got.brands).toEqual(["Microsoft", "HP"]);
    expect(got.contacts).toHaveLength(1);
    expect(got.contacts?.[0]).toMatchObject({ name: "A Person", email: "a@example.test", forQuotes: true });
  });

  it("KEEPS THE KEYS OUT OF THE BLOB, so a stale copy cannot outlive an edit", () => {
    const row = vendorToRow(vendor(), "co1");
    const data = row["data"] as Record<string, unknown>;
    expect(data["id"]).toBeUndefined();
    expect(data["ownerId"]).toBeUndefined();
    expect(data["createdAt"]).toBeUndefined();
    expect(data["updatedAt"]).toBeUndefined();
  });

  it("READS THE ID FROM THE COLUMN, never from the blob", () => {
    /* A blob carrying a different id than its own row is how a save
       overwrites the wrong supplier. The column wins, always. */
    const got = vendorFromRow({
      id: "real-id",
      owner_id: "u1",
      data: { id: "WRONG", ownerId: "WRONG", name: "TEST - ignore" },
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    });
    expect(got.id).toBe("real-id");
    expect(got.ownerId).toBe("u1");
  });

  it("trims the name on the way in, because a trailing space is a second supplier", () => {
    const row = vendorToRow(vendor({ name: "  Ingram Micro  " }), "co1");
    expect((row["data"] as Record<string, unknown>)["name"]).toBe("Ingram Micro");
  });

  it("reads a record that predates half these fields", () => {
    /* The import seeds a supplier with nothing but a name. */
    const got = vendorFromRow({
      id: "v9", owner_id: "u1", data: { name: "Bare Supplier" },
      created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
    });
    expect(got.name).toBe("Bare Supplier");
    expect(got.contacts).toEqual([]);
    expect(got.brands).toEqual([]);
    // Absent is ACTIVE: a record nobody retired is not retired.
    expect(got.active).toBe(true);
  });

  it("keeps a retired supplier retired", () => {
    expect(roundTrip(vendor({ active: false })).active).toBe(false);
  });

  it("survives a blob that is not the shape it should be", () => {
    const got = vendorFromRow({
      id: "v9", owner_id: "u1",
      data: { name: "Odd", contacts: "not a list", brands: { no: 1 } },
      created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
    });
    expect(got.contacts).toEqual([]);
    expect(got.brands).toEqual([]);
  });

  it("carries through a field this version has never heard of", () => {
    /* Another writer's key must not be dropped by a save from here —
       the receivable side learned this the hard way. */
    const got = vendorFromRow({
      id: "v9", owner_id: "u1",
      data: { name: "Odd", msaSignedOn: "2026-04-01" },
      created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
    }) as Vendor & { msaSignedOn?: string };
    expect(got.msaSignedOn).toBe("2026-04-01");

    const back = vendorToRow(got, "co1")["data"] as Record<string, unknown>;
    expect(back["msaSignedOn"]).toBe("2026-04-01");
  });
});
