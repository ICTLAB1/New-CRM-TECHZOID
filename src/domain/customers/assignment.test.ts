import { describe, expect, it } from "vitest";
import {
  assignTo, awaitingAssignment, isAwaitingAssignment, keepAsIs, mayAssign, mayReassign,
} from "./assignment";
import type { Customer } from "./customer";

/**
 * ASKED FOR: "when a new lead is added in CRM, it must show a popup and
 * ask whom to assign this lead." A website lead is written by a job with
 * nobody present, so the question waits for the first person who can
 * answer it.
 */

const lead = (p: Partial<Customer>): Customer =>
  ({ id: "c1", ownerId: "admin", company: "Acme", stage: "lead", ...p } as Customer);

describe("which leads are waiting", () => {
  it("is the ones the server marked, and nothing else", () => {
    expect(isAwaitingAssignment(lead({ assignmentPending: true }))).toBe(true);
    expect(isAwaitingAssignment(lead({}))).toBe(false);
    expect(isAwaitingAssignment(lead({ assignmentPending: false }))).toBe(false);
  });

  it("ASKS ABOUT THE OLDEST FIRST, because that is the one going cold", () => {
    const got = awaitingAssignment([
      lead({ id: "new", assignmentPending: true, createdAt: 3_000 }),
      lead({ id: "old", assignmentPending: true, createdAt: 1_000 }),
      lead({ id: "mid", assignmentPending: true, createdAt: 2_000 }),
      lead({ id: "claimed" }),
    ]);
    expect(got.map((c) => c.id)).toEqual(["old", "mid", "new"]);
  });

  it("leaves the rest of the list alone", () => {
    expect(awaitingAssignment([lead({}), lead({ id: "c2" })])).toEqual([]);
  });
});

describe("who may answer", () => {
  it("is an Admin, and nobody else", () => {
    /* The database refuses a salesperson handing a row to a colleague
       whatever the browser sends, so a dialog they could not act on
       would be a dialog that lies to them. */
    expect(mayAssign("Admin")).toBe(true);
    /* REPORTED: "why manager also getting popups to assign the leads?
       this option must be with admin only." Who a lead goes to is the
       business's decision, and this dialog opens by itself — so a
       manager was deciding the division of new business by accident,
       simply by being the first to log in. */
    expect(mayAssign("Manager")).toBe(false);
    expect(mayAssign("Sales")).toBe(false);
    expect(mayAssign(undefined)).toBe(false);
  });
});

describe("answering the question", () => {
  const waiting = lead({ assignmentPending: true, ownerId: "admin", createdAt: 1_000 });

  it("hands it over and stops asking", () => {
    const next = assignTo(waiting, "priya", 5_000);
    expect(next.ownerId).toBe("priya");
    expect(next.assignmentPending).toBeUndefined();
    expect(next.assignedAt).toBe(5_000);
  });

  it("STOPS ASKING WHEN IT IS KEPT, because keeping it is a decision too", () => {
    const next = keepAsIs(waiting, 5_000);
    expect(next.ownerId).toBe("admin");
    expect(next.assignmentPending).toBeUndefined();
    expect(next.assignedAt).toBe(5_000);
  });

  it("never blanks the owner, whatever it is passed", () => {
    /* A customer owned by nobody is invisible to the whole team under
       row-level security. There is no answer to this question that
       should be able to produce one. */
    expect(assignTo(waiting, "", 5_000).ownerId).toBe("admin");
  });

  it("touches updatedAt, so the row saves like any other edit", () => {
    expect(assignTo(waiting, "priya", 5_000).updatedAt).toBe(5_000);
  });

  it("changes nothing else about the lead", () => {
    const next = assignTo(waiting, "priya", 5_000);
    expect(next.company).toBe(waiting.company);
    expect(next.stage).toBe(waiting.stage);
    expect(next.createdAt).toBe(1_000);
  });
});

describe("who may move a customer to somebody else", () => {
  it("is an Admin, and nobody else", () => {
    /* ASKED: "lead assign option also must be with admin" — the Reassign
       button and the Owner box, not only the prompt. Reassigning moves
       the customer's quotations, orders and subscriptions with them, so
       it moves the commission trail. */
    expect(mayReassign("Admin")).toBe(true);
    expect(mayReassign("Manager")).toBe(false);
    expect(mayReassign("Sales")).toBe(false);
    expect(mayReassign("")).toBe(false);
    expect(mayReassign(undefined)).toBe(false);
  });

  it("answers the same as being asked whose a new lead is", () => {
    for (const role of ["Admin", "Manager", "Sales", "", undefined]) {
      expect(mayReassign(role)).toBe(mayAssign(role));
    }
  });
});
