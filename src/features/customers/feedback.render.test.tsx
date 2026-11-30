// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CustomersScreen } from "./CustomersScreen";
import type { Customer } from "../../domain/customers/customer";
import type { Workspace } from "../../domain/customers/cascade";
import * as feedbackData from "../../data/feedback";

/**
 * The review request, as the Customers screen offers it.
 *
 * All names and addresses invented.
 */

const customer = (over: Partial<Customer>): Customer => ({
  id: "c1", ownerId: "u1", company: "Ridgeway Components", contact: "Priya Nair",
  email: "priya@example.invalid", phone: "", currency: "INR", country: "India",
  state: "Delhi", stage: "won", createdAt: 0, updatedAt: 0, ...over,
} as Customer);

const ws = (): Workspace => ({ quotes: [], proformas: [], orders: [], challans: [], subscriptions: [] });
const USERS = [{ id: "u1", name: "Rohan Mehta" }];
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function show(customers: Customer[], history: Parameters<typeof feedbackData.loadFeedbackRequests> extends never ? never : unknown[] = []) {
  vi.spyOn(feedbackData, "loadFeedbackRequests").mockResolvedValue(history as never);
  const api = { mailbox: vi.fn(async () => ({ email: "rohan@example.invalid" })) };
  render(
    <CustomersScreen
      customers={customers}
      workspace={ws()}
      users={USERS}
      customFields={[]}
      currentUser={{ id: "u1", name: "Rohan Mehta", role: "Sales", email: "rohan@example.invalid" }}
      companyId="co1"
      api={api as never}
      onChange={vi.fn()}
    />,
  );
}

describe("asking for a review, from the Customers screen", () => {
  it("OFFERS THE ACTION TO A SALESPERSON, not only to an admin", () => {
    /* The business asked for Sales and Admin alike. What stops a customer
       being asked twice is the ninety-day history, not a role. */
    show([customer({})]);
    expect(screen.getAllByRole("button", { name: /Feedback/ }).length).toBeGreaterThan(0);
  });

  it("SHOWS THE EMAIL BEFORE IT SENDS ANYTHING", async () => {
    show([customer({})]);
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/A quick favour\?/)).toBeTruthy();
    expect(within(dialog).getByText(/Hi Priya,/)).toBeTruthy();
    expect(within(dialog).getByText(/trustpilot\.com\/evaluate\/techzoidtechnologies\.com/)).toBeTruthy();
  });

  it("WARNS WHEN THIS CUSTOMER WAS ASKED RECENTLY, and makes them tick a box", async () => {
    show([customer({})], [
      { id: "r1", customerId: "c1", contactEmail: "priya@example.invalid", sentBy: "u1", sentAt: daysAgo(12), status: "sent" },
    ]);
    /* The history loads asynchronously; the badge is what says it arrived. */
    await screen.findByText("12 days ago");
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Last requested 12 days ago/)).toBeTruthy();
    /* Send is held until "ask them again anyway" is ticked. */
    const send = within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText(/Ask them again anyway/i));
    expect((within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a dash in the Feedback column for a customer nobody has asked", async () => {
    /* Asserted on the CELL, not on the word "Feedback" anywhere on the
       page — which matched the column header and the row's own button and
       so would have passed with no column at all. */
    show([customer({})]);
    const cell = await screen.findByText("—", { selector: '[data-label="Feedback"]' });
    expect(cell).toBeTruthy();
  });

  it("FILTERS TO THE ONES NOBODY HAS ASKED YET", async () => {
    show(
      [customer({}), customer({ id: "c2", company: "Harbourline Exports", email: "sam@example.invalid" })],
      [{ id: "r1", customerId: "c1", contactEmail: "p@example.invalid", sentBy: "u1", sentAt: daysAgo(5), status: "sent" }],
    );
    await screen.findByText("5 days ago");
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "never" } });
    expect(screen.queryByText("Ridgeway Components")).toBeNull();
    expect(screen.getByText("Harbourline Exports")).toBeTruthy();
  });

  it("A BULK SEND SKIPS THE RECENTLY ASKED UNLESS TOLD OTHERWISE", async () => {
    show(
      [customer({}), customer({ id: "c2", company: "Harbourline Exports", email: "sam@example.invalid" })],
      [{ id: "r1", customerId: "c1", contactEmail: "p@example.invalid", sentBy: "u1", sentAt: daysAgo(5), status: "sent" }],
    );
    await screen.findByText("5 days ago");
    fireEvent.click(screen.getByLabelText("Select every customer shown"));
    fireEvent.click(screen.getByRole("button", { name: /Request feedback/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/1 skipped/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /Send to 1 customer$/ })).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText(/Include them anyway/i));
    expect(within(dialog).getByRole("button", { name: /Send to 2 customers/ })).toBeTruthy();
  });

  it("SAYS WHERE TO GO WHEN NO MAILBOX IS CONNECTED", async () => {
    vi.spyOn(feedbackData, "loadFeedbackRequests").mockResolvedValue([]);
    const api = { mailbox: vi.fn(async () => null) };
    render(
      <CustomersScreen
        customers={[customer({})]} workspace={ws()} users={USERS} customFields={[]}
        currentUser={{ id: "u1", name: "Rohan Mehta", role: "Sales" }}
        companyId="co1" api={api as never} onChange={vi.fn()} onConnectMailbox={vi.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/No mailbox connected/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /Connect a mailbox/ })).toBeTruthy();
  });
});
