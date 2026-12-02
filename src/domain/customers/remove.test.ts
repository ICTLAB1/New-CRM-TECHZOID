import { describe, expect, it } from "vitest";
import {
  attachedCount, attachedRecords, canDelete, confirmDeleteMessage, deleteBlockers,
  type RemoveWorkspace,
} from "./remove";
import type { Customer } from "./customer";

/**
 * Deleting a customer. All names and figures invented.
 *
 * `customer_id` is a plain text column with no foreign key behind it, so
 * the DATABASE will not stop any of this — which means every assertion
 * below is the only thing standing between somebody and a tax invoice
 * addressed to a customer who no longer exists.
 */

const ws = (over: Partial<RemoveWorkspace> = {}): RemoveWorkspace => ({
  quotations: [], proformas: [], invoices: [], purchaseOrders: [],
  orders: [], challans: [], subscriptions: [],
  ...over,
});

const cust = (over: Partial<Customer> = {}): Customer =>
  ({ id: "cust-1", company: "Example Trading Co", ...over }) as Customer;

const row = (customerId: string, id = "r" + Math.random().toString(36).slice(2, 6)) =>
  ({ id, customerId });

describe("what stops a customer being deleted", () => {
  it("REFUSES A CUSTOMER WITH A TAX INVOICE — the case the cascade misses", () => {
    /* countRelated in cascade.ts does not count invoices, because it answers
       "what does a reassignment move". Reusing it here would have let a
       customer with nothing but tax invoices be deleted, which is the worst
       case of all: under GST the invoice has to remain accounted for, and
       losing the party it was addressed to is a hole in the records. */
    const w = ws({ invoices: [row("cust-1")] });
    expect(canDelete(w, cust())).toBe(false);
    expect(deleteBlockers(w, cust()).join(" ")).toContain("1 tax invoice");
  });

  it("REFUSES ON EVERY OTHER DOCUMENT TYPE TOO", () => {
    const types: Array<[keyof RemoveWorkspace, string]> = [
      ["quotations", "1 quotation"],
      ["proformas", "1 proforma"],
      ["invoices", "1 tax invoice"],
      ["purchaseOrders", "1 purchase order"],
      ["orders", "1 order"],
      ["subscriptions", "1 subscription"],
    ];
    for (const [key, phrase] of types) {
      const w = ws({ [key]: [row("cust-1")] } as Partial<RemoveWorkspace>);
      expect(canDelete(w, cust()), key).toBe(false);
      expect(deleteBlockers(w, cust()).join(" "), key).toContain(phrase);
    }
  });

  it("REFUSES ON A DELIVERY CHALLAN, which hangs off the order and not the customer", () => {
    /* Matched through its order, exactly as cascadeReassign does it. A
       challan matched on customerId would never be found, because it does
       not carry one. */
    const w = ws({
      orders: [{ id: "ord-1", customerId: "cust-1" }],
      challans: [{ id: "ch-1", orderId: "ord-1" }],
    });
    const why = deleteBlockers(w, cust()).join(" ");
    expect(why).toContain("1 order");
    expect(why).toContain("1 delivery challan");
  });

  it("does not count a challan belonging to somebody else's order", () => {
    const w = ws({
      orders: [{ id: "ord-9", customerId: "other" }],
      challans: [{ id: "ch-1", orderId: "ord-9" }],
    });
    expect(canDelete(w, cust())).toBe(true);
  });

  it("LISTS EVERY KIND AT ONCE, not just the first", () => {
    const w = ws({
      quotations: [row("cust-1"), row("cust-1")],
      invoices: [row("cust-1")],
      subscriptions: [row("cust-1")],
    });
    const why = deleteBlockers(w, cust()).join(" ");
    expect(why).toContain("2 quotations");
    expect(why).toContain("1 tax invoice");
    expect(why).toContain("1 subscription");
    expect(attachedCount(w, "cust-1")).toBe(4);
  });

  it("SAYS WHAT TO DO INSTEAD, so a refusal is not a dead end", () => {
    /* Nine times in ten "delete this customer" means "take them off my
       list", and Lost does that without losing what was sent. */
    expect(deleteBlockers(ws({ invoices: [row("cust-1")] }), cust()).join(" ")).toContain("Lost");
  });

  it("counts singular and plural properly", () => {
    expect(deleteBlockers(ws({ quotations: [row("cust-1")] }), cust()).join(" ")).toContain("1 quotation ");
    expect(deleteBlockers(ws({ quotations: [row("cust-1"), row("cust-1")] }), cust()).join(" "))
      .toContain("2 quotations");
  });
});

describe("what may be deleted", () => {
  it("ALLOWS A CUSTOMER WITH NOTHING AGAINST THEM — the test enquiry", () => {
    /* The whole point. A test enquiry, a duplicate from a website form, a
       row typed into the wrong field: these have nothing attached, and the
       guard above is worthless if it also refuses the normal case. */
    expect(canDelete(ws(), cust())).toBe(true);
    expect(deleteBlockers(ws(), cust())).toEqual([]);
    expect(attachedRecords(ws(), "cust-1")).toEqual([]);
  });

  it("IGNORES OTHER CUSTOMERS' DOCUMENTS", () => {
    const w = ws({
      quotations: [row("someone-else"), row("another")],
      invoices: [row("someone-else")],
      orders: [{ id: "o1", customerId: "someone-else" }],
    });
    expect(canDelete(w, cust())).toBe(true);
  });

  it("does not match a document whose customer is blank against a blank id", () => {
    /* An empty customerId matching an empty id would make every orphaned
       document block every delete. */
    const w = ws({ quotations: [{ id: "q1", customerId: "" }, { id: "q2" }] });
    expect(canDelete(w, cust())).toBe(true);
    expect(attachedRecords(w, "")).toEqual([]);
  });

  it("survives a workspace with lists missing", () => {
    expect(canDelete({} as RemoveWorkspace, cust())).toBe(true);
  });

  it("refuses when there is no customer at all", () => {
    expect(canDelete(ws(), null)).toBe(false);
  });
});

describe("the confirmation", () => {
  it("NAMES THE CUSTOMER, because the dialog is the last chance to notice the wrong row", () => {
    expect(confirmDeleteMessage("Example Trading Co")).toContain("Example Trading Co");
    expect(confirmDeleteMessage("Example Trading Co")).toContain("cannot be undone");
  });

  it("still reads as a sentence with no name to use", () => {
    expect(confirmDeleteMessage("")).toBe("Delete this customer? This cannot be undone.");
  });
});
