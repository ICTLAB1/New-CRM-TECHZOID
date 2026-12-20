// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { CustomersScreen } from "./CustomersScreen";
import type { Customer } from "../../domain/customers/customer";
import type { Workspace } from "../../domain/customers/cascade";

/**
 * The redesigned Customers screen.
 *
 * WHAT THIS PINS, as opposed to customerBoard.test.ts and pagination.test.ts,
 * which already prove the figures and the slicing: the WIRING. A correct
 * rule asked the wrong question is the bug these catch — a select-all that
 * reaches past the page it is on, or a page number left pointing at rows a
 * filter has just removed.
 *
 * All names and figures here are invented.
 */

const USERS = [{ id: "u1", name: "Rohan Mehta" }, { id: "u2", name: "Priya Nair" }];
const empty = (): Workspace =>
  ({ quotes: [], proformas: [], invoices: [], orders: [], challans: [], subscriptions: [] });

const customer = (n: number, over: Partial<Customer> = {}): Customer => ({
  id: `c${n}`, ownerId: "u1", code: `CUST-${String(n).padStart(6, "0")}`,
  company: `TEST Company ${n} - ignore`, contact: "", email: "", phone: "",
  currency: "INR", country: "India", state: "Delhi", stage: "lead",
  createdAt: n, updatedAt: n, ...over,
} as Customer);

function show(customers: Customer[]) {
  render(
    <ToastProvider>
      <CustomersScreen
        customers={customers}
        workspace={empty()}
        documents={{ quotations: [], proformas: [], invoices: [] }}
        users={USERS}
        customFields={[]}
        currentUser={{ id: "u1", name: "Rohan Mehta", role: "Admin" }}
        onChange={vi.fn()}
      />
    </ToastProvider>,
  );
}

/* THE FIGURES COUNT UP from zero on a tile, and jsdom never runs the
   frames that finish the climb — so a tile read straight after render
   says "0" whatever the figure is. Reduced motion is the product's own
   switch for "show me the number, not the journey", and asking for it
   here reads the settled value rather than racing an animation. */
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

const rows = () => screen.queryAllByRole("row").slice(1); // minus the header
const tile = (label: string) =>
  screen.getByText(label).closest(".tile") as HTMLElement;

afterEach(cleanup);

describe("the figures above the table", () => {
  it("counts each one off the records, and agrees with the tab under it", () => {
    show([
      customer(1, { stage: "quoted" }), customer(2, { stage: "quoted" }),
      customer(3, { stage: "negotiation" }), customer(4, { stage: "won", wonAt: Date.now() }),
      customer(5, { stage: "lost", lostAt: Date.now() }), customer(6),
    ]);
    expect(within(tile("Total Customers")).getByText("6")).toBeTruthy();
    expect(within(tile("Active Quotations")).getByText("2")).toBeTruthy();
    expect(within(tile("Won Deals")).getByText("1")).toBeTruthy();
    const tab = screen.getByRole("tab", { name: /All Customers/ });
    expect(tab.textContent).toContain("6");
  });

  it("SHOWS NO TREND WHERE THE RECORDS CARRY NO HISTORY", () => {
    /* The rule is in customerBoard; what is pinned here is that a null
       trend puts nothing on the tile rather than a 0% chip, which would
       read as "no change" when the truth is "cannot tell". */
    show([customer(1, { stage: "quoted" }), customer(2, { stage: "won", wonAt: Date.now() })]);
    expect(tile("Active Quotations").querySelector(".tile-trend")).toBeNull();
    expect(tile("Won Deals").querySelector(".tile-trend")).toBeNull();
  });

  it("never adds one currency to another in the pipeline figure", () => {
    show([
      customer(1, { stage: "quoted", value: 100000, currency: "INR" }),
      customer(2, { stage: "quoted", value: 2000, currency: "USD" }),
    ]);
    const pipeline = tile("Pipeline Value");
    // The larger currency is the headline; the other is spelled out, not
    // folded in. 102000 of anything would be the bug.
    expect(pipeline.textContent).toMatch(/₹1\.00 L/);
    expect(pipeline.textContent).toMatch(/\$2\.0K/);
    expect(pipeline.textContent).not.toMatch(/1\.02 L/);
  });

  it("has an answer for a CRM with nobody in it", () => {
    show([]);
    expect(within(tile("Total Customers")).getByText("0")).toBeTruthy();
    expect(tile("Pipeline Value").textContent).toContain("—");
  });
});

describe("paging a long list", () => {
  const many = () => Array.from({ length: 24 }, (_, i) => customer(i + 1));

  it("shows one page at a time and says so", () => {
    show(many());
    fireEvent.change(screen.getByLabelText("Rows per page"), { target: { value: "10" } });
    expect(rows()).toHaveLength(10);
    expect(screen.getByText(/Showing 1 – 10 of 24 customers/)).toBeTruthy();
  });

  it("does not claim a full page on the last one", () => {
    show(many());
    fireEvent.change(screen.getByLabelText("Rows per page"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Page 3" }));
    expect(rows()).toHaveLength(4);
    expect(screen.getByText(/Showing 21 – 24 of 24 customers/)).toBeTruthy();
  });

  it("GOES BACK TO PAGE ONE WHEN THE LIST UNDERNEATH CHANGES", () => {
    /* Filtering from page 3 otherwise leaves you on page 3 of a shorter
       list — rows 21 to 24 of a list that now ends at 12. Clamping alone
       does not fix that: the narrowed list here is still two pages long,
       so a clamp would land on page 2 and show rows 11 and 12. Only
       going back to the first page shows the first match. */
    show([
      ...Array.from({ length: 12 }, (_, i) => customer(i + 1, { stage: "lead" })),
      ...Array.from({ length: 12 }, (_, i) => customer(i + 13, { stage: "won" })),
    ]);
    fireEvent.change(screen.getByLabelText("Rows per page"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Page 3" }));
    expect(document.querySelector(".pager")?.textContent).toMatch(/Showing 21 – 24/);

    fireEvent.click(screen.getByRole("tab", { name: /^Won/ }));
    expect(document.querySelector(".pager")?.textContent).toMatch(/Showing 1 – 10 of 12 customers/);
    expect(rows()).toHaveLength(10);
  });

  it("TICKS ONLY THE PAGE IN FRONT OF YOU", () => {
    /* A select-all that quietly took all 24 is how a feedback request
       goes to everybody. */
    show(many());
    fireEvent.change(screen.getByLabelText("Rows per page"), { target: { value: "10" } });
    fireEvent.click(screen.getByLabelText("Select every customer shown"));
    expect(screen.getByText("10 selected")).toBeTruthy();
  });
});

describe("the row", () => {
  it("carries the company's mark, its contact and the owner's mark", () => {
    show([customer(1, { contact: "A Buyer", phone: "+91 90000 00000", city: "Pune", state: "Maharashtra" })]);
    const row = rows()[0]!;
    expect(row.querySelector(".obj-tile")).toBeTruthy();
    expect(row.querySelector(".who-mark")).toBeTruthy();
    expect(row.textContent).toContain("A Buyer");
    expect(row.textContent).toContain("Pune, Maharashtra");
  });

  it("offers call and write ONLY where the record has them", () => {
    show([
      customer(1, { phone: "+91 90000 00000", email: "buyer@example.test" }),
      customer(2),
    ]);
    /* Newest first, so customer 2 — the one with neither — is the top row. */
    const [withNeither, withBoth] = rows() as [HTMLElement, HTMLElement];
    expect(within(withBoth).getByRole("link", { name: /^Call / })).toBeTruthy();
    expect(within(withBoth).getByRole("link", { name: /^Write to / })).toBeTruthy();
    expect(within(withNeither).queryByRole("link", { name: /^Call / })).toBeNull();
    expect(within(withNeither).queryByRole("link", { name: /^Write to / })).toBeNull();
  });
});

describe("the cards view", () => {
  it("shows the same customers the table does", () => {
    show([customer(1), customer(2)]);
    fireEvent.click(screen.getByRole("button", { name: "Cards" }));
    expect(screen.queryAllByRole("row")).toHaveLength(0);
    expect(document.querySelectorAll(".mini-card")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(rows()).toHaveLength(2);
  });
});
