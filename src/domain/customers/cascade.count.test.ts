import { describe, expect, it } from "vitest";
import { cascadeReassign, countRelated, type Workspace } from "./cascade";

/**
 * The count shown before a handover and the count reported after it are the
 * same number, by construction. If they ever disagree, an admin is told one
 * thing and sold another — and the one they can act on is the one that
 * comes first.
 */
const ws = (): Workspace => ({
  quotes: [
    { id: "q1", ownerId: "a", customerId: "c1" },
    { id: "q2", ownerId: "a", customerId: "c2" },
  ],
  proformas: [{ id: "p1", ownerId: "a", customerId: "c1" }],
  orders: [
    { id: "o1", ownerId: "a", customerId: "c1" },
    { id: "o2", ownerId: "a", customerId: "c2" },
  ],
  /* Challans hang off orders, not customers: o1 moves, so d1 goes with it
     and d2 does not. */
  challans: [
    { id: "d1", ownerId: "a", orderId: "o1" },
    { id: "d2", ownerId: "a", orderId: "o2" },
  ],
  subscriptions: [{ id: "s1", ownerId: "a", customerId: "c1" }],
});

describe("counting a handover before it happens", () => {
  it("AGREES WITH WHAT THE CASCADE ACTUALLY MOVES", () => {
    const w = ws();
    expect(countRelated(w, "c1")).toBe(cascadeReassign(w, "c1", "b").moved);
  });

  it("counts the quotation, proforma, order, its challan and the subscription", () => {
    expect(countRelated(ws(), "c1")).toBe(5);
  });

  it("FOLLOWS CHALLANS THROUGH THEIR ORDER, NOT THE CUSTOMER", () => {
    /* A challan carries no customerId. Counting it by customer would score
       nought; counting every challan would score both. */
    const w = ws();
    expect(countRelated(w, "c2")).toBe(cascadeReassign(w, "c2", "b").moved);
    expect(countRelated(w, "c2")).toBe(3);
  });

  it("counts nothing for a customer with no paperwork", () => {
    expect(countRelated(ws(), "c9")).toBe(0);
  });

  it("DOES NOT MOVE ANYTHING", () => {
    /* It is called while the admin is still deciding. */
    const w = ws();
    countRelated(w, "c1");
    expect(w.quotes.every((q) => q.ownerId === "a")).toBe(true);
    expect(w.orders.every((o) => o.ownerId === "a")).toBe(true);
  });
});
