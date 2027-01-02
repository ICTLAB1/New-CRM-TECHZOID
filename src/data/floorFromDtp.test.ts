import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The minimum selling price is worked out from what we pay.
 *
 * Reported as "still showing old non dtp prices": a line added from the
 * price book opened at a rate derived from the distributor's LIST price,
 * on a price book that had carried a DTP column since migration 064.
 *
 * These assertions read the SQL rather than run it — the live database is
 * Azure Postgres and no test here can reach it — so what they protect is
 * the thing that actually went wrong: one of several copies of the same
 * arithmetic being left behind when the rule changed.
 */

const SQL = readFileSync(new URL("../../supabase/093_floor_from_dtp.sql", import.meta.url), "utf8");

/** The five functions that work out or enforce a floor. */
const FLOOR_FUNCTIONS = [
  "price_book_search",
  "price_book_search_costed",
  "price_book_minimums",
  "request_discount_approval",
  "enforce_discount_approval",
];

describe("the minimum selling price is set from what we pay", () => {
  it("redefines every function that works out a floor", () => {
    /* MISSING ONE IS THE WHOLE BUG. The floor was computed in five
       places; 064 taught only buying_price() about DTP and left the
       other four on the list price. */
    for (const fn of FLOOR_FUNCTIONS) {
      expect(SQL, fn).toContain(`create or replace function public.${fn}(`);
    }
  });

  it("feeds floor_base into every one of them", () => {
    const calls = SQL.match(/public\.floor_base\(i\.dtp, i\.reseller_price\)/g) ?? [];
    expect(calls).toHaveLength(FLOOR_FUNCTIONS.length);
  });

  it("leaves no floor still computed from the list price", () => {
    /* The distributor's list price may still appear — the costed search
       returns it as a column, and buying_price takes it as a fallback.
       What must not appear is min_selling_price being handed it. */
    const onList = /min_selling_price\(\s*\n\s*i\.reseller_price/.test(SQL);
    expect(onList).toBe(false);
  });

  it("falls back to the list price when a month's list carried no DTP", () => {
    /* Older lists have no DTP column. Their floors must not move, and
       must certainly not become zero. */
    expect(SQL).toMatch(/floor_base\(p_dtp numeric, p_reseller numeric\)[\s\S]{0,200}coalesce\(p_dtp, p_reseller\)/);
  });

  it("keeps floor_base away from the browser", () => {
    /* Cost is Admin's to see. A BDE who could call floor_base directly
       would read the DTP off it. */
    expect(SQL).toContain("revoke execute on function public.floor_base(numeric, numeric) from public, authenticated, anon");
  });

  it("can be applied twice, like every migration here", () => {
    /* infra/migrate.sh replays every supabase/NNN_*.sql on each deploy.
       A bare "create function" would fail the second time and take the
       whole deploy with it. */
    expect(SQL).not.toMatch(/^create function /m);
  });
});
