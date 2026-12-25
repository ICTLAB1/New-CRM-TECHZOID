// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * The cost and profit panel.
 *
 * The REAL guarantee — that a non-Admin cannot obtain a cost — is not
 * testable from here, because it is not enforced from here. It lives in
 * the policy on `line_costs` and is proved against a live database, as
 * the salesperson who owns the document, in
 * supabase/proofs/086_line_costs_proof.sql.
 *
 * What is tested here is the screen's part: that it does not render a
 * profit figure to the wrong person, that it does not ask the database
 * for costs it has no business asking for, and that an uncosted line
 * never quietly counts as free.
 */

const load = vi.fn();
const save = vi.fn();
vi.mock("../../data/lineCosts", () => ({
  loadLineCosts: (...a: unknown[]) => load(...a),
  setLineCost: (...a: unknown[]) => save(...a),
}));

import { CostPanel } from "./CostPanel";

const items = [
  { id: "a", desc: "M365 Business Standard", qty: 25, rate: 1000 },
  { id: "b", desc: "Acrobat Pro", qty: 2, rate: 2000 },
] as never[];

const panel = (role: string | undefined, over: Record<string, unknown> = {}) => (
  <CostPanel docType="quote" docId="q1" items={items} currency="INR" role={role} {...over} />
);

beforeEach(() => {
  load.mockReset(); load.mockResolvedValue([]);
  save.mockReset(); save.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("who sees the panel at all", () => {
  it("shows it to an Admin", async () => {
    render(panel("Admin"));
    await waitFor(() => expect(screen.getByText(/Cost and profit/)).toBeTruthy());
  });

  /* Not a locked box, not asterisks, not "profit hidden" — a greyed panel
     announces that there is a figure here worth wanting. */
  it.each(["Sales", "Manager", "Accounts", undefined])("renders nothing at all for %s", (role) => {
    const { container } = render(panel(role as string | undefined));
    expect(container.textContent).toBe("");
  });

  /* It must not even ask. A refused query is noise in the logs and tells
     anyone reading them which screens try for it. */
  it.each(["Sales", "Manager", "Accounts"])("does not ask the database for costs as %s", (role) => {
    render(panel(role));
    expect(load).not.toHaveBeenCalled();
  });
});

describe("the figures", () => {
  it("works out the profit from the costs it was given", async () => {
    load.mockResolvedValue([
      { lineId: "a", unitCost: 800, currency: "INR" },
      { lineId: "b", unitCost: 1500, currency: "INR" },
    ]);
    render(panel("Admin"));
    /* 25 × (1000 − 800) = 5,000; 2 × (2000 − 1500) = 1,000 → 6,000 */
    await waitFor(() => expect(screen.getByText(/₹6,000 profit/)).toBeTruthy());
  });

  /* An uncosted line is unknown, not free. Counting it as free reports a
     100% margin on a line nobody has priced. */
  it("leaves an uncosted line out and says how many it left out", async () => {
    load.mockResolvedValue([{ lineId: "a", unitCost: 800, currency: "INR" }]);
    render(panel("Admin"));
    await waitFor(() => expect(screen.getByText(/Counting 1 of 2 lines/)).toBeTruthy());
    expect(screen.getByText(/₹5,000 profit/)).toBeTruthy();
  });

  it("says plainly when nothing has been costed", async () => {
    render(panel("Admin"));
    await waitFor(() => expect(screen.getByText(/nothing on this document has been costed/i)).toBeTruthy());
  });

  /* "−₹2,650 profit" makes the reader work out from a minus sign that the
     deal lost money. The word says it. */
  it("calls a loss a loss, not a negative profit", async () => {
    load.mockResolvedValue([{ lineId: "a", unitCost: 1200, currency: "INR" }]);
    render(panel("Admin"));
    const summary = await screen.findByText(/₹5,000 loss/);
    expect(summary.textContent).not.toMatch(/-/);
  });

  /* Whether a currency code takes "a" or "an" depends on how it is said. */
  it("does not put an article in front of a currency code", async () => {
    load.mockResolvedValue([{ lineId: "a", unitCost: 800, currency: "USD" }]);
    const { container } = render(panel("Admin", { currency: "AED" }));
    await waitFor(() => expect(screen.getByText(/USD cost was entered/)).toBeTruthy());
    expect(container.textContent).toContain("on this AED document");
  });

  it("warns when a line is priced below what it cost", async () => {
    load.mockResolvedValue([{ lineId: "a", unitCost: 1200, currency: "INR" }]);
    render(panel("Admin"));
    await waitFor(() => expect(screen.getByText(/priced below what it cost/)).toBeTruthy());
  });

  /* The UAE arm buys in USD and sells in AED. */
  it("will not subtract a cost entered in another currency", async () => {
    load.mockResolvedValue([{ lineId: "a", unitCost: 800, currency: "USD" }]);
    render(panel("Admin"));
    await waitFor(() => expect(screen.getByText(/USD cost was entered on this INR document/)).toBeTruthy());
    expect(screen.getByText(/nothing on this document has been costed/i)).toBeTruthy();
  });

  it("says so when the costs could not be read", async () => {
    load.mockRejectedValue(new Error("nope"));
    render(panel("Admin"));
    await waitFor(() => expect(screen.getByText(/could not be read/)).toBeTruthy());
  });
});

describe("entering a cost", () => {
  it("saves what an admin types", async () => {
    render(panel("Admin"));
    const box = await screen.findByLabelText(/Cost each for M365/);
    fireEvent.change(box, { target: { value: "800" } });
    fireEvent.blur(box, { target: { value: "800" } });
    await waitFor(() => expect(save).toHaveBeenCalledWith("quote", "q1", "a", 800, "INR"));
  });

  /* A blank clears the row. Storing a zero would claim the line cost
     nothing, which is a different thing from nobody having costed it. */
  it("clears the cost rather than storing a zero", async () => {
    load.mockResolvedValue([{ lineId: "a", unitCost: 800, currency: "INR" }]);
    render(panel("Admin"));
    const box = await screen.findByLabelText(/Cost each for M365/);
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.blur(box, { target: { value: "" } });
    await waitFor(() => expect(save).toHaveBeenCalledWith("quote", "q1", "a", null, "INR"));
  });

  it("refuses a negative cost and says why", async () => {
    render(panel("Admin"));
    const box = await screen.findByLabelText(/Cost each for M365/);
    fireEvent.change(box, { target: { value: "-5" } });
    fireEvent.blur(box, { target: { value: "-5" } });
    await waitFor(() => expect(screen.getByText(/has to be a number/)).toBeTruthy());
    expect(save).not.toHaveBeenCalled();
  });

  it("reports a refused save instead of pretending it worked", async () => {
    save.mockRejectedValue(new Error("permission denied"));
    render(panel("Admin"));
    const box = await screen.findByLabelText(/Cost each for M365/);
    fireEvent.change(box, { target: { value: "800" } });
    fireEvent.blur(box, { target: { value: "800" } });
    await waitFor(() => expect(screen.getByText(/permission denied/)).toBeTruthy());
  });

  it("updates the profit without reloading the page", async () => {
    render(panel("Admin"));
    const box = await screen.findByLabelText(/Cost each for M365/);
    fireEvent.change(box, { target: { value: "800" } });
    fireEvent.blur(box, { target: { value: "800" } });
    await waitFor(() => expect(screen.getByText(/₹5,000 profit/)).toBeTruthy());
  });
});
