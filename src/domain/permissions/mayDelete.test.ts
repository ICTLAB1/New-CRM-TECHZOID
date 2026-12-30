import { describe, expect, it } from "vitest";
import { DELETE_IS_ADMIN_ONLY, mayDelete, shouldCancelInstead } from "./mayDelete";
import { maySeeCost, roleMaySeeCost } from "./maySeeCost";

/**
 * ASKED FOR: "admin only can delete".
 *
 * The database is what actually refuses a delete — see
 * supabase/085_admin_only_deletes.sql. This rule exists so the screen
 * agrees with it, and these tests are what stop the two drifting.
 */

describe("who may delete", () => {
  it("lets an Admin", () => {
    expect(mayDelete({ role: "Admin" })).toBe(true);
  });

  /* is_privileged_in() in the schema means Admin OR Manager, and most
     delete policies were on it. That is the hole this closes. */
  it("does not let a Manager", () => {
    expect(mayDelete({ role: "Manager" })).toBe(false);
  });

  it("does not let Sales", () => {
    expect(mayDelete({ role: "Sales" })).toBe(false);
  });

  it("does not let Accounts", () => {
    expect(mayDelete({ role: "Accounts" })).toBe(false);
  });

  it("does not let somebody with no role at all", () => {
    expect(mayDelete({})).toBe(false);
    expect(mayDelete({ role: null })).toBe(false);
    expect(mayDelete(null)).toBe(false);
    expect(mayDelete(undefined)).toBe(false);
  });

  /* A role that does not exist is not a role that may delete. */
  it("does not let an unrecognised role", () => {
    expect(mayDelete({ role: "Owner" })).toBe(false);
    expect(mayDelete({ role: "admin" })).toBe(false);
    expect(mayDelete({ role: "ADMIN" })).toBe(false);
  });
});

describe("what is cancelled rather than deleted", () => {
  /* Under GST the invoice numbering has to stay continuous, so a
     document that has left the building is a fact, not a mistake. */
  it("anything that has been paid against", () => {
    expect(shouldCancelInstead({ paidTotal: 5000 })).toBe(true);
  });

  it("anything that has been sent", () => {
    expect(shouldCancelInstead({ sentAt: 1767000000000 })).toBe(true);
  });

  it("not a row that was never sent and never paid", () => {
    expect(shouldCancelInstead({ paidTotal: 0, sentAt: null })).toBe(false);
  });

  it("not an empty record", () => {
    expect(shouldCancelInstead({})).toBe(false);
    expect(shouldCancelInstead(null)).toBe(false);
  });

  /* A part payment is still a payment. */
  it("counts a part payment", () => {
    expect(shouldCancelInstead({ paidTotal: 1 })).toBe(true);
  });
});

describe("what somebody who cannot delete is told", () => {
  /* A refusal that does not say who to ask is a dead end. */
  it("names the role that can", () => {
    expect(DELETE_IS_ADMIN_ONLY).toMatch(/Admin/);
  });

  it("offers the thing they should do instead", () => {
    expect(DELETE_IS_ADMIN_ONLY).toMatch(/[Cc]ancel/);
  });
});

describe("who may see what we pay", () => {
  /* Decided: "only admin can see the profit or cost, no one else". */
  it("lets an Admin", () => {
    expect(maySeeCost({ role: "Admin" })).toBe(true);
    expect(roleMaySeeCost("Admin")).toBe(true);
  });

  /* 058 put catalog_costs on is_privileged_in, and PriceBookScreen
     offered the margin tabs to Managers. Both are closed. */
  it("does not let a Manager", () => {
    expect(maySeeCost({ role: "Manager" })).toBe(false);
    expect(roleMaySeeCost("Manager")).toBe(false);
  });

  it("does not let Sales or Accounts", () => {
    expect(maySeeCost({ role: "Sales" })).toBe(false);
    expect(maySeeCost({ role: "Accounts" })).toBe(false);
  });

  it("does not let an absent role", () => {
    expect(maySeeCost(null)).toBe(false);
    expect(roleMaySeeCost(undefined)).toBe(false);
  });
});
