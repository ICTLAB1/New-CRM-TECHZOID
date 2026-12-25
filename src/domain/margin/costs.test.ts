import { describe, expect, it } from "vitest";
import { indexCosts, mismatchedCurrencies, withCosts, type LineCost } from "./costs";
import { documentMargin } from "./margin";
import type { LineItem } from "../tax/types";

const line = (id: string, over: Partial<LineItem> = {}): LineItem =>
  ({ id, qty: 10, rate: 1000, ...over }) as LineItem;

const cost = (lineId: string, unitCost: number, currency = "INR"): LineCost =>
  ({ lineId, unitCost, currency });

describe("putting costs back onto the lines", () => {
  it("costs a line the admin has priced", () => {
    const out = withCosts([line("a")], indexCosts([cost("a", 800)]), "INR");
    expect(out[0]?.cost).toBe(800);
  });

  it("leaves a line nobody has costed alone", () => {
    const out = withCosts([line("a")], indexCosts([]), "INR");
    expect(out[0]?.cost).toBeUndefined();
  });

  /* THE WHOLE POINT OF THE SEPARATE TABLE. A salesperson's query returns
     no costs at all, so the same code path reports the margin as unknown
     without ever being told who is looking. */
  it("reports an unknown margin when no costs came back", () => {
    const items = withCosts([line("a"), line("b")], indexCosts([]), "INR");
    const m = documentMargin(items);
    expect(m.known).toBe(false);
    expect(m.costedLines).toBe(0);
  });

  it("reports a real margin when they did", () => {
    const items = withCosts([line("a")], indexCosts([cost("a", 800)]), "INR");
    const m = documentMargin(items);
    expect(m.known).toBe(true);
    expect(m.revenue).toBe(10000);
    expect(m.cost).toBe(8000);
    expect(m.amount).toBe(2000);
    expect(m.percent).toBeCloseTo(20);
  });

  /* The UAE arm buys in USD and sells in AED. Subtracting 800 USD from
     4,500 AED reports 82% on a deal that made 9%, and reports it
     confidently. There is no exchange rate here to convert with. */
  it("drops a cost in another currency rather than subtracting it", () => {
    const out = withCosts([line("a")], indexCosts([cost("a", 800, "USD")]), "AED");
    expect(out[0]?.cost, "a USD cost must not be treated as AED").toBeUndefined();
  });

  it("is not fussy about case or spacing in a currency code", () => {
    const out = withCosts([line("a")], indexCosts([cost("a", 800, " inr ")]), "INR");
    expect(out[0]?.cost).toBe(800);
  });

  it("says which currencies it had to drop", () => {
    const costs = indexCosts([cost("a", 800, "USD"), cost("b", 90, "INR")]);
    expect(mismatchedCurrencies([line("a"), line("b")], costs, "INR")).toEqual(["USD"]);
  });

  it("names a dropped currency once, however many lines carry it", () => {
    const costs = indexCosts([cost("a", 800, "USD"), cost("b", 700, "USD")]);
    expect(mismatchedCurrencies([line("a"), line("b")], costs, "AED")).toEqual(["USD"]);
  });

  it("reports nothing mismatched when everything lines up", () => {
    const costs = indexCosts([cost("a", 800)]);
    expect(mismatchedCurrencies([line("a")], costs, "INR")).toEqual([]);
  });

  /* A half-costed document must report the half it knows and say so,
     rather than treating the rest as pure profit. margin.ts already does
     this; the point here is that routing costs through the index has not
     broken it. */
  it("still counts how many lines it could not account for", () => {
    const items = withCosts([line("a"), line("b")], indexCosts([cost("a", 800)]), "INR");
    const m = documentMargin(items);
    expect(m.costedLines).toBe(1);
    expect(m.totalLines).toBe(2);
  });

  it("ignores a cost row with no line id", () => {
    const idx = indexCosts([{ lineId: "", unitCost: 5, currency: "INR" }]);
    expect(idx.size).toBe(0);
  });

  it("does not mutate the lines it was given", () => {
    const items = [line("a")];
    withCosts(items, indexCosts([cost("a", 800)]), "INR");
    expect(items[0]?.cost).toBeUndefined();
  });
});
