import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The account panel reads the receipts THIS SHEET loaded.
 *
 * FOUND IN A PREVIEW, not by a test. `profile` is built outside the
 * customer sheet and does not reload when a voucher is issued inside
 * it. The documents list reads the sheet's own freshly-loaded
 * vouchers, so the two halves of one panel disagreed the moment a
 * receipt was recorded: the proforma said part paid, and the advances
 * table directly below it showed no advance at all.
 *
 * Pinned as source text because the disagreement is between two props
 * of one component, and the render test that would catch it would have
 * to stand up the whole sheet. Weaker than a behaviour test, and said
 * so plainly here rather than dressed up.
 */

const SRC = readFileSync(new URL("./CustomerSheet.tsx", import.meta.url), "utf8");

describe("which receipts the account panel is given", () => {
  it("HANDS IT THIS SHEET'S VOUCHERS, not the outer snapshot", () => {
    expect(SRC).toMatch(/profile=\{vouchers\.length \? \{ \.\.\.profile, advances: vouchers \} : profile\}/);
  });

  it("FALLS BACK TO THE SNAPSHOT WHEN NONE ARE LOADED", () => {
    /* An empty list means "not read yet" as often as "none", and
       blanking a snapshot that does have advances on the strength of
       that would lose them off the screen. */
    expect(SRC).toMatch(/vouchers\.length \?[\s\S]{0,80}: profile\}/);
  });
});
