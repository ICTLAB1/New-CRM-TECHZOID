import { describe, expect, it } from "vitest";
import { splitBillable } from "./stillBillable";

/**
 * REPORTED: "once a PO is settled with invoice it must not show in the
 * list to file an invoice."
 *
 * The picker filtered on the order's STATUS — cancelled, draft — which
 * says whether an order was ever billable, not whether it still is.
 * Nothing looked at the invoices already filed against it.
 */

const order = (id: string, over: { grand?: number; status?: string } = {}) =>
  ({ id, ...over });
const bill = (poId: string, total?: number) => ({ poId, total });

describe("orders still waiting for an invoice", () => {
  it("offers an order nothing has been filed against", () => {
    const { open } = splitBillable([order("po1")], []);
    expect(open.map((o) => o.id)).toEqual(["po1"]);
  });

  it("stops offering an order billed to its full value", () => {
    const { open, done } = splitBillable(
      [order("po1", { grand: 354236 })],
      [bill("po1", 354236)],
    );
    expect(open).toEqual([]);
    expect(done.map((o) => o.id)).toEqual(["po1"]);
  });

  it("keeps offering an order only part billed", () => {
    const { open } = splitBillable(
      [order("po1", { grand: 354236 })],
      [bill("po1", 100000)],
    );
    expect(open.map((o) => o.id)).toEqual(["po1"]);
  });

  it("adds up several invoices against the one order", () => {
    const { open } = splitBillable(
      [order("po1", { grand: 354236 })],
      [bill("po1", 200000), bill("po1", 154236)],
    );
    expect(open).toEqual([]);
  });

  /* A scan reads round-off differently from a calculator. */
  it("treats a rupee short as fully billed", () => {
    const { open } = splitBillable(
      [order("po1", { grand: 354236 })],
      [bill("po1", 354235.5)],
    );
    expect(open).toEqual([]);
  });

  it("counts being billed over the value as settled too", () => {
    const { open } = splitBillable(
      [order("po1", { grand: 100000 })],
      [bill("po1", 120000)],
    );
    expect(open).toEqual([]);
  });

  it("leaves other orders alone", () => {
    const { open } = splitBillable(
      [order("po1", { grand: 100 }), order("po2")],
      [bill("po1", 100)],
    );
    expect(open.map((o) => o.id)).toEqual(["po2"]);
  });
});

describe("when the order carries no value at all", () => {
  /* Which is how they actually read here — the picker shows "—" in the
     Value column — so the billed-to-value rule alone would never fire. */
  it("counts any invoice on it as settled", () => {
    const { open, done } = splitBillable([order("po1")], [bill("po1", 354236)]);
    expect(open).toEqual([]);
    expect(done.map((o) => o.id)).toEqual(["po1"]);
  });

  it("counts a bill carrying no total either", () => {
    const { open } = splitBillable([order("po1")], [bill("po1", undefined)]);
    expect(open).toEqual([]);
  });

  /* Adding zero would leave an invoiced order looking untouched. */
  it("does not mistake a zero-total bill for no bill", () => {
    const { done } = splitBillable([order("po1")], [bill("po1", 0)]);
    expect(done.map((o) => o.id)).toEqual(["po1"]);
  });
});

describe("orders nobody should bill against at all", () => {
  it("drops a cancelled order, billed or not", () => {
    const { open, done } = splitBillable([order("po1", { status: "cancelled" })], []);
    expect(open).toEqual([]);
    expect(done).toEqual([]);
  });

  it("drops a draft, which was never sent to the vendor", () => {
    const { open } = splitBillable([order("po1", { status: "Draft" })], []);
    expect(open).toEqual([]);
  });

  it("keeps an ordinary open order", () => {
    const { open } = splitBillable([order("po1", { status: "sent" })], []);
    expect(open.map((o) => o.id)).toEqual(["po1"]);
  });
});

describe("nothing disappears without being counted", () => {
  /* The hiding rule is a judgement and can be wrong — an order billed
     in two parts with no value recorded drops off after the first. So
     the settled ones are handed back, not thrown away. */
  it("hands back what it took out, so the picker can say so", () => {
    const { open, done } = splitBillable(
      [order("po1"), order("po2")],
      [bill("po1", 1000)],
    );
    expect(open.map((o) => o.id)).toEqual(["po2"]);
    expect(done.map((o) => o.id)).toEqual(["po1"]);
  });

  it("ignores a bill filed against no order at all", () => {
    const { open } = splitBillable([order("po1")], [bill("", 1000)]);
    expect(open.map((o) => o.id)).toEqual(["po1"]);
  });
});
