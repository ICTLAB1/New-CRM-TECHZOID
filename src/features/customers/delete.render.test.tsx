// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { CustomersScreen } from "./CustomersScreen";
import type { Customer } from "../../domain/customers/customer";
import type { Workspace } from "../../domain/customers/cascade";
import type { SalesDocument } from "../../domain/documents/create";

/**
 * Deleting a customer from the list.
 *
 * WHY THE SCREEN IS TESTED AND NOT JUST THE RULE. remove.ts decides what may
 * be deleted and is tested on its own. What this file pins is the WIRING —
 * that the screen hands the guard every document type it has, including the
 * invoices that live on a different prop from everything else. A guard that
 * is correct but asked the wrong question deletes a customer who has tax
 * invoices against them, and the rule's own tests would still pass.
 *
 * All names and figures here are invented.
 */

const customer = (over: Partial<Customer> = {}): Customer => ({
  id: "c1", ownerId: "u1", code: "CUST-000001", company: "TEST - ignore",
  contact: "", email: "", phone: "", currency: "INR", country: "India", state: "Delhi",
  stage: "lead", createdAt: 0, updatedAt: 0, ...over,
} as Customer);

/** Nothing attached: the test-enquiry case this exists for. */
const clean = (): Workspace => ({
  quotes: [], proformas: [], invoices: [], orders: [], challans: [], subscriptions: [],
});

const doc = (customerId: string): SalesDocument =>
  ({ id: "d1", customerId, number: "TZ/2026-27/0001" }) as unknown as SalesDocument;

const USERS = [{ id: "u1", name: "Rohan Mehta" }];

afterEach(cleanup);

interface ShowOpts {
  role?: string;
  workspace?: Workspace;
  documents?: { quotations?: SalesDocument[]; proformas?: SalesDocument[]; invoices?: SalesDocument[] };
  onChange?: ReturnType<typeof vi.fn>;
}

function show(opts: ShowOpts = {}) {
  const role = opts.role ?? "Admin";
  const workspace = opts.workspace ?? clean();
  /* `in` RATHER THAN A DEFAULT VALUE. A destructuring default fires on an
     explicit `undefined` too, so `show({ documents: undefined })` quietly
     got the full set back and the "invoices unknown" case was never
     actually tested — it passed while proving nothing. */
  const documents = "documents" in opts
    ? opts.documents
    : { quotations: [], proformas: [], invoices: [] };
  const onChange = opts.onChange ?? vi.fn();
  render(
    <ToastProvider>
      <CustomersScreen
        customers={[customer()]}
        workspace={workspace}
        documents={documents}
        users={USERS}
        customFields={[]}
        currentUser={{ id: "u1", name: "Rohan Mehta", role }}
        onChange={onChange}
      />
    </ToastProvider>,
  );
  return onChange;
}

/* The row's actions live behind one ⋮ now — six text buttons made every
   row six lines tall on a laptop. Open it, then ask the same questions. */
const openRowMenu = (): void => {
  const menus = screen.queryAllByRole("button", { name: /^More for / });
  if (menus[0]) fireEvent.click(menus[0]);
};
const deleteButtons = () => {
  openRowMenu();
  return screen.queryAllByRole("menuitem", { name: "Delete" });
};

describe("who is offered the delete", () => {
  it("OFFERS IT TO AN ADMIN", () => {
    show({ role: "Admin" });
    expect(deleteButtons().length).toBeGreaterThan(0);
  });

  it("offers it to a Manager", () => {
    show({ role: "Manager" });
    expect(deleteButtons().length).toBeGreaterThan(0);
  });

  it("DOES NOT OFFER IT TO A SALESPERSON", () => {
    /* A salesperson deleting an account they happen to own takes shared
       history with it. The database's own policy would let the owner do
       exactly that, which is why the narrower rule lives in the screen. */
    show({ role: "Sales" });
    expect(deleteButtons()).toHaveLength(0);
  });

  it("DOES NOT OFFER IT AT ALL WHEN THE INVOICES ARE UNKNOWN", () => {
    /* `documents` is an optional prop. A caller that omits it would make a
       customer with fourteen tax invoices look perfectly clean, so the
       button is withheld rather than the caller trusted: not showing a
       delete is recoverable, deleting a customer who has invoices is not. */
    show({ role: "Admin", documents: undefined });
    expect(deleteButtons()).toHaveLength(0);
  });
});

describe("deleting a customer with nothing against them", () => {
  it("ASKS FIRST, NAMING THEM", () => {
    /* On a list of a hundred and eighty rows the dialog is the last chance
       to notice the mouse moved after the click. */
    show();
    fireEvent.click(deleteButtons()[0]!);
    /* The title and the body both carry the name, which is the point —
       so this counts them rather than demanding exactly one. */
    expect(screen.getAllByText(/Delete TEST - ignore\?/).length).toBeGreaterThan(0);
    expect(screen.getByText(/cannot be undone/i)).toBeTruthy();
  });

  it("DELETES NOTHING UNTIL THE CONFIRMATION IS ACCEPTED", () => {
    const onChange = show();
    fireEvent.click(deleteButtons()[0]!);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("REMOVES THE CUSTOMER ONCE CONFIRMED", () => {
    const onChange = show();
    fireEvent.click(deleteButtons()[0]!);
    const confirm = screen.getAllByRole("button", { name: "Delete" })
      .find((b) => b.closest("[role=dialog]"));
    fireEvent.click(confirm!);
    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.calls[0]![0]).toEqual([]);
  });

  it("keeps the customer when the confirmation is cancelled", () => {
    const onChange = show();
    fireEvent.click(deleteButtons()[0]!);
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("a customer who may not be deleted", () => {
  it("REFUSES ONE WITH A TAX INVOICE — which lives on a different prop", () => {
    /* The wiring this file exists for. Invoices are not in `workspace`;
       they arrive on `documents`. A screen that passed only the workspace
       would show a confirmation here and then delete the customer. */
    const onChange = show({ documents: { quotations: [], proformas: [], invoices: [doc("c1")] } });
    fireEvent.click(deleteButtons()[0]!);
    expect(screen.queryByText(/cannot be undone/i)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/1 tax invoice/)).toBeTruthy();
  });

  it("REFUSES ONE WITH A QUOTATION, and says so instead of opening a dialog", () => {
    const onChange = show({ documents: { quotations: [doc("c1")], proformas: [], invoices: [] } });
    fireEvent.click(deleteButtons()[0]!);
    expect(screen.queryByText(/cannot be undone/i)).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/1 quotation/)).toBeTruthy();
  });

  it("REFUSES ONE WITH AN ORDER, which comes from the workspace", () => {
    const onChange = show({
      workspace: { ...clean(), orders: [{ id: "o1", ownerId: "u1", customerId: "c1" }] },
    });
    fireEvent.click(deleteButtons()[0]!);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/1 order/)).toBeTruthy();
  });

  it("TELLS THEM TO MARK IT LOST INSTEAD, so the refusal is not a dead end", () => {
    show({ documents: { quotations: [], proformas: [], invoices: [doc("c1")] } });
    fireEvent.click(deleteButtons()[0]!);
    /* "Lost" is also a pipeline tab on this screen, so the assertion looks
       for the sentence rather than the word. */
    expect(screen.getByText(/set their stage to Lost instead/)).toBeTruthy();
  });
});
