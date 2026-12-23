import { describe, expect, it } from "vitest";
import { CURRENCIES, currencyOptions, getCurrency, TRADING_CURRENCIES } from "./currencies";

/**
 * TechZoid trades in three currencies and no others: rupees in India,
 * dirhams for the UAE arm, dollars for everything exported. Before this
 * rule there were FOUR different answers in the codebase — the full ISO
 * table of 131 on four screens, and three separate hand-written lists
 * that disagreed with each other (one offered Norwegian krone, another
 * Singapore dollars, and no two were the same).
 */
describe("which currencies a person may choose", () => {
  it("is rupees, dollars and dirhams, and nothing else", () => {
    expect(TRADING_CURRENCIES).toEqual(["INR", "USD", "AED"]);
    expect(currencyOptions(null)).toEqual(["INR", "USD", "AED"]);
    expect(currencyOptions("")).toEqual(["INR", "USD", "AED"]);
  });

  it("does not offer the ones that used to be on the hand-written lists", () => {
    for (const gone of ["EUR", "GBP", "NOK", "SGD", "SAR"]) {
      expect(currencyOptions(null)).not.toContain(gone);
    }
  });

  it("offers one of the three without repeating it", () => {
    expect(currencyOptions("AED")).toEqual(["INR", "USD", "AED"]);
    expect(currencyOptions("aed")).toEqual(["INR", "USD", "AED"]);
  });
});

describe("a record that already holds something else", () => {
  /* The dangerous case. A <select> whose option list leaves out its own
     value renders with nothing selected; the first save then writes
     whatever happened to be showing. Someone opening an old euro bill
     and pressing Save without touching the currency would redenominate
     it to rupees while every figure on it stayed as it was. */
  it("keeps the stray code on offer so it stays selected", () => {
    expect(currencyOptions("EUR")).toEqual(["INR", "USD", "AED", "EUR"]);
    expect(currencyOptions("SGD")).toContain("SGD");
  });

  it("puts the stray one last, so the three come first", () => {
    expect(currencyOptions("GBP").slice(0, 3)).toEqual(["INR", "USD", "AED"]);
  });

  it("still knows how to FORMAT what it no longer offers", () => {
    /* Narrowing the choice must not narrow the rendering: a document
       saved in euros before this rule has to keep printing as euros
       rather than fall back to a rupee sign on top of euro figures. */
    expect(getCurrency("EUR").symbol).toBe("\u20AC");
    expect(getCurrency("EUR").name).toBe("Euro");
    expect(CURRENCIES.length).toBeGreaterThan(100);
  });
});
