import { type Person } from "./mayDelete";

/**
 * Who may see what we pay, and what we make.
 *
 * DECIDED: "only admin can enter the cost per item before GST. And only
 * admin can see the profit or cost, no one else can see the actual
 * profit made on a deal."
 *
 * ── THE SCREEN WAS WIDER THAN THE DATABASE ──────────────────────────
 *
 * The price book's own tables have been on is_admin_in() since 056, but
 * PriceBookScreen offered "Monthly lists", "Minimum margins" and "What
 * it earns" to Admin OR Manager. So a Manager could open three tabs
 * that the database would then refuse to fill — the decision was being
 * kept, but in the worst way: as an empty screen rather than as an
 * absent one.
 *
 * catalog_costs was the real leak, and the other half of the same
 * mistake: 058 put it on is_privileged_in() — Admin or Manager — with a
 * comment saying it matched the price book, which by then it did not.
 * supabase/085_admin_only_deletes.sql closes it.
 *
 * This is the browser's copy of that rule. The database is still what
 * enforces it.
 */
export function maySeeCost(person: Person | null | undefined): boolean {
  return String(person?.role ?? "") === "Admin";
}

/** The same question when all that is to hand is the role itself. */
export function roleMaySeeCost(role: string | null | undefined): boolean {
  return String(role ?? "") === "Admin";
}
