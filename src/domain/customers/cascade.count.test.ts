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
  /* A tax invoice on c1 and one on c2 — the documents that used to be
     left behind by a handover. */
  invoices: [
    { id: "i1", ownerId: "a", customerId: "c1" },
    { id: "i2", ownerId: "a", customerId: "c2" },
  ],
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

  it("counts the quotation, proforma, TAX INVOICE, order, its challan and the subscription", () => {
    expect(countRelated(ws(), "c1")).toBe(6);
  });

  it("FOLLOWS CHALLANS THROUGH THEIR ORDER, NOT THE CUSTOMER", () => {
    /* A challan carries no customerId. Counting it by customer would score
       nought; counting every challan would score both. */
    const w = ws();
    expect(countRelated(w, "c2")).toBe(cascadeReassign(w, "c2", "b").moved);
    expect(countRelated(w, "c2")).toBe(4);
  });

  it("MOVES THE TAX INVOICES, which this used to leave behind", () => {
    /* The worst documents to forget. Row-level security scopes a
       salesperson to what they own, so a handover that moved the
       quotations and the orders but not the invoices gave the new owner an
       account whose money they could not see — still visible only to
       somebody who no longer handles it. */
    const { workspace: after } = cascadeReassign(ws(), "c1", "b");
    expect(after.invoices.find((i) => i.id === "i1")?.ownerId).toBe("b");
    /* And not somebody else's. */
    expect(after.invoices.find((i) => i.id === "i2")?.ownerId).toBe("a");
  });

  it("COUNTS THEM BEFORE THE HANDOVER TOO, so the promise matches the act", () => {
    /* The count was short by exactly the documents that were not moving,
       so the screen agreed with itself and both were wrong. */
    const withInvoice = ws();
    const without = { ...withInvoice, invoices: [] };
    expect(countRelated(withInvoice, "c1") - countRelated(without, "c1")).toBe(1);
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
