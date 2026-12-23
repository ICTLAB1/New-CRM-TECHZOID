import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Reading many customers' receipts in one go, for a screen that lists
 * many customers' documents.
 *
 * The failures worth guarding are both about the `in` clause: an empty
 * list that reads the whole table instead of nothing, and a list long
 * enough to need splitting that quietly loses its tail.
 */

const calls: string[][] = [];
const query = {
  select: () => query,
  in: (_col: string, ids: string[]) => { calls.push(ids); return query; },
  eq: () => query,
  order: () => query,
  limit: () => Promise.resolve({ data: [], error: null }),
};

vi.mock("./backend", () => ({
  getDb: () => ({ from: () => query }),
  hasBackend: () => true,
}));

const { vouchersForCustomers } = await import("./receiptVouchers");

beforeEach(() => { calls.length = 0; });

describe("receipts for a list of customers", () => {
  it("ASKS FOR NOTHING WHEN THE LIST IS EMPTY", async () => {
    /* The hazard is an `in` clause with no ids becoming no clause at
       all, and so a whole-table read. Two things prevent it — the early
       return and the loop bound — so removing either alone leaves this
       passing; the behaviour is what is pinned here, not one of them. */
    expect(await vouchersForCustomers([])).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("ignores blanks, and asks once for a short list", async () => {
    await vouchersForCustomers(["c1", "", "c2"]);
    expect(calls).toEqual([["c1", "c2"]]);
  });

  it("asks for each customer once, however often they appear", async () => {
    await vouchersForCustomers(["c1", "c1", "c1"]);
    expect(calls).toEqual([["c1"]]);
  });

  it("SPLITS A LONG LIST AND KEEPS THE TAIL", async () => {
    /* A URL has a length and an `in` clause is spelled out in it. A
       split that drops the last chunk would show the first two hundred
       customers' receipts and silently none of the rest. */
    const ids = Array.from({ length: 450 }, (_, i) => `c${i}`);
    await vouchersForCustomers(ids);
    expect(calls.map((c) => c.length)).toEqual([200, 200, 50]);
    expect(calls.flat()).toEqual(ids);
  });
});
