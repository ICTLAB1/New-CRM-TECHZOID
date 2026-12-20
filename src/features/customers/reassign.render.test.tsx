// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CustomersScreen } from "./CustomersScreen";
import type { Customer } from "../../domain/customers/customer";
import type { Workspace } from "../../domain/customers/cascade";

/**
 * Handing an account to another salesperson, from the list.
 *
 * WHO MAY DO IT IS NOT DECIDED HERE. The database decides. Its live
 * policy on customers uses the same expression for USING and WITH CHECK —
 * is_member(company_id) and (owner_id = auth.uid() or
 * is_privileged_in(company_id)) — and WITH CHECK governs the row being
 * written, so a salesperson handing an account to a colleague is refused
 * with "new row violates row-level security policy". That was run against
 * a real PostgreSQL, not inferred.
 *
 * So the button below is the convenience; hiding it from somebody who
 * could not use it anyway is manners, not security. It is still worth a
 * test — a control that appears and then fails at the server is a worse
 * experience than one that was never offered.
 *
 * All names and figures here are invented.
 */

const customer = (over: Partial<Customer>): Customer => ({
  id: "c1", ownerId: "u1", code: "CUST-000001", company: "Ridgeway Components",
  contact: "", email: "", phone: "", currency: "INR", country: "India", state: "Delhi",
  stage: "lead", createdAt: 0, updatedAt: 0, ...over,
} as Customer);

/* One quotation and one order on the customer, plus a challan hanging off
   the order — so the cascade has something to carry and the dialog has a
   number to promise. */
const workspace = (): Workspace => ({
  quotes: [{ id: "q1", ownerId: "u1", customerId: "c1" }],
  proformas: [],
  invoices: [],
  orders: [{ id: "o1", ownerId: "u1", customerId: "c1" }],
  challans: [{ id: "d1", ownerId: "u1", orderId: "o1" }],
  subscriptions: [],
});

const USERS = [
  { id: "u1", name: "Rohan Mehta" },
  { id: "u2", name: "Priya Nair" },
];

afterEach(cleanup);

function screenFor(role: string, onChange = vi.fn()) {
  render(
    <CustomersScreen
      customers={[customer({})]}
      workspace={workspace()}
      users={USERS}
      customFields={[]}
      currentUser={{ id: "u1", name: "Rohan Mehta", role }}
      onChange={onChange}
    />,
  );
  return onChange;
}

/* The row's actions live behind one ⋮ now — six text buttons made every
   row six lines tall on a laptop. Open it, then ask the same questions. */
const openRowMenu = (): void => {
  const menus = screen.queryAllByRole("button", { name: /^More for / });
  if (menus[0]) fireEvent.click(menus[0]);
};
const reassignItems = () => screen.queryAllByRole("menuitem", { name: "Reassign" });

describe("reassigning from the customer list", () => {
  it("OFFERS AN ADMIN THE ACTION ON THE ROW", () => {
    /* The setting already existed on the customer sheet, below the GSTIN
       checks and the address. Being able to reach it from the list, beside
       the Owner column, is the whole point of this. */
    screenFor("Admin");
    openRowMenu();
    expect(reassignItems().length).toBeGreaterThan(0);
  });

  it("DOES NOT OFFER IT TO A MANAGER", () => {
    /* ASKED FOR, after the assignment prompt was narrowed the same way:
       "lead assign option also must be with admin". Reassigning moves
       the customer's quotations, orders and subscriptions with them, so
       it moves the commission trail — an owner's decision about the
       business, not a convenience for whoever is senior enough to see
       the button. A manager can still be HANDED a customer. */
    screenFor("Manager");
    openRowMenu();
    expect(reassignItems()).toEqual([]);
  });

  it("DOES NOT OFFER IT TO A SALESPERSON", () => {
    screenFor("Sales");
    openRowMenu();
    expect(reassignItems()).toEqual([]);
  });

  it("does not offer it to Accounts, who see everything and own nothing", () => {
    screenFor("Accounts");
    openRowMenu();
    expect(reassignItems()).toEqual([]);
  });

  it("SAYS WHAT ELSE MOVES BEFORE ANYTHING MOVES", () => {
    /* The toast after a handover already reports the count. That is the
       wrong moment: by then it has happened. */
    screenFor("Admin");
    openRowMenu();
    fireEvent.click(reassignItems()[0]!);
    expect(screen.getByText(/3 related records/i)).toBeTruthy();
  });

  it("MOVES THE CUSTOMER AND EVERYTHING TIED TO IT", () => {
    const onChange = screenFor("Admin");
    openRowMenu();
    fireEvent.click(reassignItems()[0]!);
    fireEvent.change(screen.getByLabelText("New owner"), { target: { value: "u2" } });
    fireEvent.click(screen.getByRole("button", { name: /Reassign to Priya Nair/ }));

    expect(onChange).toHaveBeenCalled();
    const [customers, ws] = onChange.mock.calls.at(-1)!;
    expect(customers[0].ownerId).toBe("u2");
    /* The quotation, the order, and the challan that hangs off the order —
       a new owner who can see the account and none of its paperwork reads
       as data loss, not as a handover. */
    expect(ws.quotes[0].ownerId).toBe("u2");
    expect(ws.orders[0].ownerId).toBe("u2");
    expect(ws.challans[0].ownerId).toBe("u2");
  });

  it("will not reassign to the owner it already has", () => {
    /* A no-op save that announces a handover is a lie in a toast. */
    screenFor("Admin");
    openRowMenu();
    fireEvent.click(reassignItems()[0]!);
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Reassign" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
  });
});
