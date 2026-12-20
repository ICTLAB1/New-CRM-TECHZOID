// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ProfitPlanCard } from "./ProfitPlanCard";
import type { SalesDocument } from "../../domain/documents/create";

/**
 * The incentive plan on screen.
 *
 * The arithmetic is proved in domain/incentives/profitPlan.test. What this
 * pins is the WIRING: that the card reads the invoices it is given, runs
 * the months in order so the carry-forward is real, and refuses to show a
 * figure it cannot stand behind.
 *
 * All names and figures are invented.
 */

afterEach(cleanup);

/** ₹1,00,000 of goods costing ₹80,000, settled in full on one date. */
const paid = (id: string, settledOn: string, over: Partial<SalesDocument> = {}): SalesDocument => ({
  id,
  ownerId: "u1",
  items: [{ id: "l1", qty: 1, rate: 100000, cost: 80000, gst: 18 }],
  paymentHistory: [{ id: "p1", amount: 118000, date: settledOn }],
  ...over,
} as unknown as SalesDocument);

const show = (invoices: SalesDocument[], salary: number, today = new Date("2027-01-20")) =>
  render(
    <ProfitPlanCard
      invoices={invoices}
      ownerId="u1"
      personName="Rohan Mehta"
      salary={salary}
      sellerState="Delhi"
      today={today}
    />,
  );

/* The Pays cell by position, not by scanning the row's text. Scanning
   matched the slab chip's "15.00×" against a money pattern and called a
   month paid when it had paid nothing — a false green on the assertion
   that matters most in this file. */
const paysCell = (row: HTMLElement): string =>
  within(row).getAllByRole("cell")[6]?.textContent?.trim() ?? "";

const rowFor = (month: string): HTMLElement => {
  const cell = screen.getByText(month);
  const row = cell.closest("tr");
  if (!row) throw new Error(`no row for ${month}`);
  return row;
};

describe("the plan card", () => {
  it("SAYS SO WHEN NOBODY HAS FILLED IN A SALARY, instead of showing a figure", () => {
    show([paid("i1", "2026-12-14")], 0);
    expect(screen.getByText(/No monthly salary on file for Rohan Mehta/)).toBeTruthy();
    expect(screen.getByText(/Settings → Incentives/)).toBeTruthy();
  });

  it("runs every month of the plan, oldest first", () => {
    show([], 50000);
    for (const m of ["Dec 2026", "Jan 2027", "Feb 2027", "Mar 2027"]) {
      expect(screen.getByText(m)).toBeTruthy();
    }
  });

  it("shows a month that has not happened as 'Not yet', not as a zero", () => {
    /* A blank future month and a month that earned nothing are different
       facts, and a column of zeros reads as the second. */
    show([], 50000, new Date("2027-01-20"));
    expect(rowFor("Feb 2027").textContent).toContain("Not yet");
    expect(rowFor("Mar 2027").textContent).toContain("Not yet");
    expect(rowFor("Dec 2026").textContent).not.toContain("Not yet");
  });

  it("PAYS THE SLAB OFF THE INVOICES IT WAS GIVEN", () => {
    /* Eight invoices settled in December: ₹8,00,000 of revenue, ₹1,60,000
       of profit, on a ₹20,000 salary. 1,60,000 / 20,000 = 8x → the 8%
       band, flat: ₹12,800. Margin is 20%, well over the 5% floor. */
    const invoices = Array.from({ length: 8 }, (_, i) => paid(`i${i}`, "2026-12-1" + (i % 9)));
    show(invoices, 20000);
    const dec = rowFor("Dec 2026");
    expect(dec.textContent).toContain("20.0%");
    expect(dec.textContent).toContain("8.00×");
    expect(dec.textContent).toContain("8%");
    expect(paysCell(dec)).toBe("₹12,800.00");
  });

  it("CARRIES A SHORT MONTH INTO THE NEXT ONE", () => {
    /* December: one invoice, ₹20,000 profit against a ₹1,50,000 target
       (3 × ₹50,000) — ₹1,30,000 short. January: eight invoices,
       ₹1,60,000 profit, less the ₹1,30,000 brought forward = ₹30,000
       eligible, which is 0.6x and pays nothing. */
    const invoices = [
      paid("d1", "2026-12-14"),
      ...Array.from({ length: 8 }, (_, i) => paid(`j${i}`, "2027-01-1" + (i % 9))),
    ];
    show(invoices, 50000);

    const dec = rowFor("Dec 2026");
    expect(dec.textContent).toContain("₹1,30,000");   // carried on

    const jan = rowFor("Jan 2027");
    expect(jan.textContent).toContain("₹1,30,000");   // brought forward
    expect(jan.textContent).toContain("₹30,000");     // eligible
    expect(jan.textContent).toContain("0.60×");
    expect(paysCell(jan)).toBe("—");
  });

  it("REFUSES A THIN MONTH, and shows the margin that refused it", () => {
    const thin = paid("t1", "2026-12-14", {
      items: [{ id: "l1", qty: 1, rate: 1000000, cost: 970000, gst: 18 }],
      paymentHistory: [{ id: "p1", amount: 1180000, date: "2026-12-14" }],
    } as Partial<SalesDocument>);
    show([thin], 2000);
    const dec = rowFor("Dec 2026");
    expect(dec.textContent).toContain("3.0%");
    // 15x salary would otherwise pay 10%; the margin floor is what stops it.
    expect(dec.textContent).toContain("15.00×");
    expect(paysCell(dec)).toBe("—");
  });

  it("REPORTS AN UNCOSTED INVOICE rather than counting it as all profit", () => {
    const uncosted = paid("u1", "2026-12-14", {
      items: [{ id: "l1", qty: 1, rate: 100000, gst: 18 }],
    } as Partial<SalesDocument>);
    show([uncosted], 50000);
    expect(screen.getByText(/carried no cost on any line/)).toBeTruthy();
  });

  it("leaves somebody else's invoices out", () => {
    show([paid("x1", "2026-12-14", { ownerId: "u2" } as Partial<SalesDocument>)], 50000);
    expect(rowFor("Dec 2026").textContent).not.toContain("20.0%");
  });

  it("prints the circular's own table, so the figure can be checked against it", () => {
    show([], 50000);
    expect(screen.getByText("Above 9x up to 15x monthly salary")).toBeTruthy();
    expect(screen.getByText("Above 15x monthly salary")).toBeTruthy();
  });
});
