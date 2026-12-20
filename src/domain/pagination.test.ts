import { describe, it, expect } from "vitest";
import { pageNumbers, pageOf } from "./pagination";

const rows = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("slicing a page", () => {
  it("counts from one, the way the footer reads it", () => {
    const p = pageOf(rows(276), 2, 10);
    expect(p.from).toBe(11);
    expect(p.to).toBe(20);
    expect(p.total).toBe(276);
    expect(p.pages).toBe(28);
    expect(p.rows).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });

  it("does not claim a full page on the last one", () => {
    const p = pageOf(rows(276), 28, 10);
    expect(p.from).toBe(271);
    expect(p.to).toBe(276);
    expect(p.rows).toHaveLength(6);
  });

  it("CLAMPS A PAGE THAT NO LONGER EXISTS, rather than showing nothing", () => {
    // Filtering a 276-row list down to 4 while sitting on page 28 is the
    // ordinary way to arrive here, and an empty table reads as a bug.
    const p = pageOf(rows(4), 28, 10);
    expect(p.page).toBe(1);
    expect(p.rows).toEqual([1, 2, 3, 4]);
  });

  it("has an answer for an empty list", () => {
    const p = pageOf([], 1, 10);
    expect(p).toMatchObject({ page: 1, pages: 1, from: 0, to: 0, total: 0 });
    expect(p.rows).toEqual([]);
  });

  it("survives a nonsense page size", () => {
    expect(pageOf(rows(3), 1, 0).rows).toHaveLength(1);
    expect(pageOf(rows(3), 1, Number.NaN).rows).toHaveLength(1);
  });
});

describe("the page buttons", () => {
  it("shows every page when there are few", () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it("keeps the first, the last and the neighbours", () => {
    expect(pageNumbers(1, 28)).toEqual([1, 2, "gap", 28]);
    expect(pageNumbers(14, 28)).toEqual([1, "gap", 13, 14, 15, "gap", 28]);
    expect(pageNumbers(28, 28)).toEqual([1, "gap", 27, 28]);
  });

  it("draws a lone skipped page instead of hiding it behind a gap", () => {
    // 1 … 3 4 5 would be both longer and less useful than 1 2 3 4 5.
    expect(pageNumbers(4, 6)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("never offers a page that is not there", () => {
    for (const n of pageNumbers(3, 5)) {
      if (n !== "gap") expect(n).toBeGreaterThanOrEqual(1), expect(n).toBeLessThanOrEqual(5);
    }
  });
});
