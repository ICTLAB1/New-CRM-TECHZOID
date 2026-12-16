// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { AssignLeadsDialog } from "./AssignLeadsDialog";
import { awaitingAssignment } from "../../domain/customers/assignment";
import type { Customer } from "../../domain/customers/customer";

afterEach(cleanup);

/**
 * The popup, driven the way a director meets it: they open Customers in
 * the morning and three website enquiries came in overnight.
 */

const USERS = [
  { id: "admin", name: "Abhinav Jain" },
  { id: "priya", name: "Priyanshi Sharma" },
  { id: "sagar", name: "Sagar Rao" },
];

const lead = (p: Partial<Customer>): Customer =>
  ({
    id: "c1", ownerId: "admin", stage: "lead", assignmentPending: true,
    company: "Leksa Lighting Technologies", contact: "Sagar", city: "Mangaluru", country: "India",
    createdAt: 1_000, ...p,
  } as Customer);

/** The screen's own behaviour: assigning commits and the lead leaves the queue. */
function Harness({ initial, onCommit }: { initial: Customer[]; onCommit?: (c: Customer) => void }) {
  const [customers, setCustomers] = useState(initial);
  const [later, setLater] = useState(false);
  const waiting = awaitingAssignment(customers);
  return (
    <AssignLeadsDialog
      open={!later && waiting.length > 0}
      leads={waiting}
      users={USERS}
      defaultOwnerId="admin"
      onAssign={(next) => {
        onCommit?.(next);
        setCustomers((cs) => cs.map((c) => (c.id === next.id ? next : c)));
      }}
      onClose={() => setLater(true)}
    />
  );
}

/* Modal animates itself out, so it is in the DOM for a moment after it
   closes, carrying is-leaving. Closed means closed OR on its way. */
const dialog = () => {
  const el = screen.queryByRole("dialog");
  return el && !el.className.includes("is-leaving") ? el : null;
};
const picker = () => screen.getByLabelText(/assign to/i);
const assign = () => fireEvent.click(screen.getByRole("button", { name: /^assign$/i }));

describe("the popup for a lead from the website", () => {
  it("asks about a lead nobody has claimed", () => {
    render(<Harness initial={[lead({})]} />);
    expect(screen.getByText(/new lead from the website/i)).not.toBeNull();
    expect(screen.getByText(/Leksa Lighting Technologies/)).not.toBeNull();
  });

  it("SAYS NOTHING WHEN EVERY LEAD HAS BEEN CLAIMED", () => {
    render(<Harness initial={[lead({ assignmentPending: undefined })]} />);
    expect(dialog()).toBeNull();
  });

  it("shows what the enquiry actually asked for, which is the basis for deciding", () => {
    render(<Harness initial={[lead({
      notes: [{ id: "web-asked-77", ts: 1, user: "Website", userId: "", text: "Need 40 seats of Business Premium", type: "Note" }],
    })]} />);
    expect(screen.getByText(/Need 40 seats of Business Premium/)).not.toBeNull();
  });

  it("hands it over and moves to the next one, oldest first", () => {
    const committed = vi.fn();
    render(<Harness onCommit={committed} initial={[
      lead({ id: "new", company: "Troopod", createdAt: 3_000 }),
      lead({ id: "old", company: "HALEFORM", createdAt: 1_000 }),
    ]} />);

    expect(screen.getByText(/HALEFORM/)).not.toBeNull();
    expect(screen.getByText(/1 of 2/)).not.toBeNull();
    fireEvent.change(picker(), { target: { value: "priya" } });
    assign();

    expect(committed.mock.calls[0]?.[0]).toMatchObject({ id: "old", ownerId: "priya", assignmentPending: undefined });
    /* The queue moved on by itself. */
    expect(screen.getByText(/Troopod/)).not.toBeNull();
  });

  it("DOES NOT CARRY ONE ANSWER TO THE NEXT LEAD", () => {
    /* Otherwise a whole morning's enquiries land on one person because
       the picker kept the last answer and somebody pressed Assign. */
    render(<Harness initial={[
      lead({ id: "old", company: "HALEFORM", createdAt: 1_000 }),
      lead({ id: "new", company: "Troopod", createdAt: 3_000 }),
    ]} />);
    fireEvent.change(picker(), { target: { value: "sagar" } });
    assign();
    expect((picker() as HTMLSelectElement).value).toBe("admin");
  });

  it("stops asking when it is kept, because keeping it is an answer", () => {
    const committed = vi.fn();
    render(<Harness onCommit={committed} initial={[lead({})]} />);
    fireEvent.click(screen.getByRole("button", { name: /keep it with me/i }));
    expect(committed.mock.calls[0]?.[0]).toMatchObject({ ownerId: "admin", assignmentPending: undefined });
    expect(dialog()).toBeNull();
  });

  it("leaves the question for next time on Not now, without changing anything", () => {
    const committed = vi.fn();
    render(<Harness onCommit={committed} initial={[lead({})]} />);
    fireEvent.click(screen.getByRole("button", { name: /not now/i }));
    expect(dialog()).toBeNull();
    expect(committed).not.toHaveBeenCalled();
  });

  it("will not assign to nobody", () => {
    render(<Harness initial={[lead({})]} />);
    fireEvent.change(picker(), { target: { value: "" } });
    expect((screen.getByRole("button", { name: /^assign$/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});
