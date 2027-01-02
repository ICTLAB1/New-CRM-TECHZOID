import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * DTP — what we actually pay — shown in the CRM.
 *
 * It was read off every price list, checked, stored in its own column and
 * served by its own RPC, and then appeared on no screen at all. The
 * costed search that returns it, `searchWithCost`, had no caller: the
 * whole path existed and nothing used it.
 *
 * Two rules this must not break, and they pull against each other:
 *
 *   1. COST IS ADMIN-ONLY, exactly as line cost and profit already are.
 *      The browse table asks the costed search only for somebody who may
 *      see cost — not as the gate (price_book_search_costed refuses the
 *      rest by itself) but so the CRM does not ask a question it knows
 *      will be refused.
 *
 *   2. A MISSING DTP IS A DASH, never a derived number. Where the OEM's
 *      list carried no DTP column the honest answer is that it did not
 *      say. Filling it from the distributor discount would put a figure
 *      on screen that the OEM never quoted, under a heading that claims
 *      it did.
 *
 * Read from the source rather than mounted: this screen is not mounted in
 * tests anywhere, per the convention the other price-book tests follow.
 */

const bare = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const screen = bare(readFileSync(new URL("./PriceBookScreen.tsx", import.meta.url), "utf8"));
const upload = bare(readFileSync(new URL("./UploadDialog.tsx", import.meta.url), "utf8"));

describe("DTP on the browse table", () => {
  it("has a column of its own", () => {
    expect(screen).toContain(">DTP<");
  });

  it("shows the reseller price beside it, so the two are not confused", () => {
    expect(screen).toContain(">Reseller price<");
  });

  it("asks the costed search, which is the only thing that returns DTP", () => {
    expect(screen).toContain("searchWithCost(");
  });

  it("asks it only for somebody who may see cost", () => {
    /* The branch matters: an ordinary salesperson's search must stay the
       uncosted one. */
    expect(screen).toMatch(/maySeeCost[\s\S]{0,120}searchWithCost\(/);
    expect(screen).toContain("searchPriceBook(");
  });

  it("hides both cost columns from everybody else", () => {
    expect(screen).toContain('{maySeeCost ? <th className="num">DTP</th> : null}');
  });

  it("passes the screen's own privilege down rather than deciding again", () => {
    /* One definition of who may see cost — roleMaySeeCost — decided once
       at the top of the screen. A second test of the role further down is
       a second thing to keep in step. */
    expect(screen).toContain("maySeeCost={privileged}");
    expect(screen).toContain("roleMaySeeCost");
  });

  it("re-runs the search when the privilege changes", () => {
    /* Otherwise the first uncosted result set stays on screen. */
    expect(screen).toMatch(/\[company, query, oem, term, billing, segment, maySeeCost\]/);
  });

  it("does not derive a DTP the list never stated", () => {
    expect(screen).toContain("dtp != null");
  });
});

describe("DTP on the upload preview", () => {
  it("is shown before the list is committed", () => {
    expect(upload).toContain(">DTP<");
  });

  it("no longer calls the reseller price the price we pay", () => {
    /* THE HEADING WAS WRONG, and wrong in a way that mattered: the
       mapping screen in this same file calls resellerPrice "List price
       on the distributor's list", while the preview header called the
       same number "Price we pay". */
    expect(upload).not.toContain("Price we pay");
    expect(upload).toContain(">Reseller price<");
  });

  it("says nothing rather than guessing when the file had no DTP column", () => {
    expect(upload).toContain("i.dtp != null");
  });
});
