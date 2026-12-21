// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { ToastProvider } from "../../components/Toast";
import { QuoteComparison } from "./QuoteComparison";
import type { StoredQuote } from "../../data/requisitionQuotes";
import type { Requisition } from "../../domain/purchasing/requisition";

/**
 * Reading what the suppliers said, and awarding it.
 *
 * The things worth pinning are the ones a buyer would be misled by: a
 * supplier who cannot supply a line must never look like the cheapest
 * one, a line nobody has been awarded must be named out loud before
 * anything is raised, and the button must not promise one order when
 * two are coming.
 *
 * Every supplier, part and price below is invented.
 */

afterEach(cleanup);

const req: Requisition = {
  id: "r1",
  ownerId: "u1",
  number: "TZ/RFQ/26-27/0004",
  state: "closed",
  currency: "INR",
  lines: [
    { id: "L1", desc: "Laptop, 14 inch", qty: 10, unit: "Nos" },
    { id: "L2", desc: "Licence, annual", qty: 15, unit: "Seats" },
  ],
};

const alpha: StoredQuote = {
  id: "q-alpha",
  vendorId: "v-alpha",
  vendorName: "TEST Alpha Distribution - ignore",
  currency: "INR",
  revision: 1,
  late: false,
  freight: 0,
  lines: [
    { lineId: "L1", price: 60000, gst: 18, leadDays: 7, warranty: "3 years" },
    { lineId: "L2", price: 1500, gst: 18, leadDays: 1 },
  ],
};

const beta: StoredQuote = {
  id: "q-beta",
  vendorId: "v-beta",
  vendorName: "TEST Beta Supplies - ignore",
  currency: "INR",
  revision: 2,
  late: true,
  freight: 0,
  lines: [
    { lineId: "L1", price: 58000, gst: 18, leadDays: 20, remarks: "ships from Singapore" },
    { lineId: "L2", unable: true },
  ],
};

const mount = (quotes: StoredQuote[] = [alpha, beta], over: Partial<{ loading: boolean }> = {}) => {
  const onRaise = vi.fn();
  render(
    <ToastProvider>
      <QuoteComparison req={req} quotes={quotes} loading={over.loading} onRaise={onRaise} />
    </ToastProvider>,
  );
  return { onRaise };
};

const rowFor = (desc: string): HTMLElement =>
  screen.getByText(desc).closest("tr") as HTMLElement;

describe("the comparison", () => {
  it("shows every supplier who answered, and what they said", () => {
    mount();
    expect(screen.getByText("TEST Alpha Distribution - ignore")).toBeTruthy();
    expect(screen.getByText("TEST Beta Supplies - ignore")).toBeTruthy();
    expect(screen.getByText(/ships from Singapore/)).toBeTruthy();
    expect(screen.getByText(/3 years/)).toBeTruthy();
  });

  it("marks the one that came in late, and a revised answer", () => {
    mount();
    expect(screen.getByText("late")).toBeTruthy();
    expect(screen.getByText("rev 2")).toBeTruthy();
  });

  it("marks the cheapest and says what the gap is worth", () => {
    mount();
    const row = rowFor("Laptop, 14 inch");
    expect(within(row).getByText("cheapest")).toBeTruthy();
    /* ₹60,000 against ₹58,000 — the gap, a unit, in words a buyer can
       act on rather than a tick they cannot weigh. */
    expect(within(row).getByText(/Cheapest saves ₹2,000 a unit/)).toBeTruthy();
  });

  it("SAYS CANNOT SUPPLY RATHER THAN SHOWING A PRICE", () => {
    /* A supplier who said no must never read as an option, and must
       never become the dearest by being shown at zero. */
    const row = (mount(), rowFor("Licence, annual"));
    expect(within(row).getByText("Cannot supply")).toBeTruthy();
    expect(within(row).queryAllByRole("button", { name: /^Award$/ })).toHaveLength(1);
  });

  it("says plainly when only one supplier has priced anything", () => {
    mount([alpha]);
    expect(screen.getByText(/a single quote is a price, not a market/)).toBeTruthy();
  });

  it("says nobody has answered rather than showing an empty grid", () => {
    mount([]);
    expect(screen.getByText("No answers yet")).toBeTruthy();
  });
});

describe("awarding it", () => {
  it("awards a line to the supplier whose cell was pressed", () => {
    mount();
    const row = rowFor("Laptop, 14 inch");
    fireEvent.click(within(row).getAllByRole("button", { name: /^Award$/ })[1]!);
    expect(within(row).getByRole("button", { name: "Awarded" })).toBeTruthy();
  });

  it("fills every line in from the cheapest, as a starting point", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Take the cheapest everywhere/ }));
    expect(screen.getAllByRole("button", { name: "Awarded" })).toHaveLength(2);
  });

  it("NAMES THE LINES THAT WILL NOT BE ORDERED", () => {
    /* The failure this prevents: a requirement that looks awarded and
       is half ordered, found weeks later by a customer asking where
       the rest of it is. */
    mount();
    const row = rowFor("Laptop, 14 inch");
    fireEvent.click(within(row).getAllByRole("button", { name: /^Award$/ })[0]!);
    expect(screen.getByText(/Not on any order:/)).toBeTruthy();
    expect(screen.getByText(/Licence, annual — Nobody has been awarded this line\./)).toBeTruthy();
  });

  it("COUNTS THE ORDERS IT IS ABOUT TO RAISE", () => {
    /* One order per supplier. A button promising "the purchase order"
       while two are coming is how somebody sends one and forgets the
       other. */
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Take the cheapest everywhere/ }));
    expect(screen.getByRole("button", { name: "Raise 2 purchase orders" })).toBeTruthy();
  });

  it("hands back one draft per supplier, with the quoted rate on it", () => {
    const { onRaise } = mount();
    fireEvent.click(screen.getByRole("button", { name: /Take the cheapest everywhere/ }));
    fireEvent.click(screen.getByRole("button", { name: /Raise 2 purchase orders/ }));

    expect(onRaise).toHaveBeenCalledTimes(1);
    const orders = onRaise.mock.calls[0]![0] as { vendorId: string; lines: { rate: number }[] }[];
    expect(orders.map((o) => o.vendorId).sort()).toEqual(["v-alpha", "v-beta"]);
    expect(orders.find((o) => o.vendorId === "v-beta")!.lines[0]!.rate).toBe(58000);
  });

  it("says they are drafts, because nothing has reached a supplier", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Take the cheapest everywhere/ }));
    expect(screen.getByText(/Nothing reaches a supplier until you send it/)).toBeTruthy();
  });

  it("offers nothing to raise until something is awarded", () => {
    mount();
    expect(screen.queryByRole("button", { name: /Raise/ })).toBe(null);
  });
});
