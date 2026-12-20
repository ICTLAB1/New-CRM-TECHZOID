import { describe, it, expect } from "vitest";
import {
  JUSTIFICATION_MULTIPLE,
  MIN_MARGIN_PERCENT,
  PROFIT_SLABS,
  inPlanWindow,
  monthFigures,
  monthlyIncentive,
  runPlan,
  slabFor,
} from "./profitPlan";
import type { SalesDocument } from "../documents/create";

/**
 * The sales incentive plan of 26/11/2026.
 *
 * Worked examples first, because this is what people are PAID. Every
 * figure below is arithmetic anybody can check against the circular with
 * a calculator — that is the point of them.
 *
 * All names, salaries and figures are invented.
 */

const SALARY = 50000;

describe("the slab table, as the circular prints it", () => {
  it("reads the boundaries the way the words do", () => {
    // "Up to 3 times" is Nil — 3x itself pays nothing.
    expect(slabFor(3).rate).toBe(0);
    // "Above 3x up to 5x" — so just over 3 is 4%, and 5x itself is still 4%.
    expect(slabFor(3.01).rate).toBe(4);
    expect(slabFor(5).rate).toBe(4);
    expect(slabFor(5.01).rate).toBe(6);
    expect(slabFor(7).rate).toBe(6);
    expect(slabFor(7.01).rate).toBe(8);
    expect(slabFor(9).rate).toBe(8);
    expect(slabFor(9.01).rate).toBe(10);
    expect(slabFor(15).rate).toBe(10);
    // "Above 15x" has no ceiling.
    expect(slabFor(15.01).rate).toBe(12);
    expect(slabFor(400).rate).toBe(12);
  });

  it("has an answer for nothing at all, rather than falling off the table", () => {
    expect(slabFor(0).rate).toBe(0);
    expect(slabFor(-4).rate).toBe(0);
    expect(slabFor(Number.NaN).rate).toBe(0);
  });

  it("carries the six bands and no others", () => {
    expect(PROFIT_SLABS.map((s) => s.rate)).toEqual([0, 4, 6, 8, 10, 12]);
  });
});

describe("what a month pays", () => {
  const month = (over: Partial<Parameters<typeof monthlyIncentive>[0]> = {}) =>
    monthlyIncentive({ month: "2026-12", profit: 0, revenue: 0, salary: SALARY, carryIn: 0, ...over });

  it("pays THE RATE ON THE WHOLE ELIGIBLE PROFIT, not on the slice above the band", () => {
    /* DECIDED BY THE COMPANY. ₹4,00,000 on a ₹50,000 salary is 8×, so the
       8% band — and 8% of the whole ₹4,00,000 is ₹32,000. A marginal
       reading would pay ₹14,000, which is a different plan. */
    const r = month({ profit: 400000, revenue: 2000000 });
    expect(r.multiple).toBe(8);
    expect(r.slab.rate).toBe(8);
    expect(r.payout).toBe(32000);
  });

  it("pays nothing up to three times salary", () => {
    const r = month({ profit: 150000, revenue: 1000000 });
    expect(r.multiple).toBe(3);
    expect(r.payout).toBe(0);
    expect(r.why).toMatch(/pays nothing up to 3×/);
  });

  it("REFUSES A MONTH UNDER FIVE PER CENT MARGIN, whatever the profit", () => {
    /* ₹6,00,000 profit is 12× salary and would otherwise pay 10%. On
       ₹2 crore of sales it is a 3% month, and the plan does not pay it. */
    const r = month({ profit: 600000, revenue: 20000000 });
    expect(r.multiple).toBe(12);
    expect(r.marginPercent).toBeCloseTo(3, 5);
    expect(r.marginMet).toBe(false);
    expect(r.payout).toBe(0);
    expect(r.why).toMatch(/under the 5% the plan requires/);
  });

  it("tests THE MONTH'S BLEND, not each invoice", () => {
    /* DECIDED BY THE COMPANY: a thin invoice rides on the good ones so
       long as the month as a whole clears 5%. ₹1,10,000 on ₹14,00,000 is
       7.86%. */
    const r = month({ profit: 110000, revenue: 1400000 });
    expect(r.marginPercent).toBeCloseTo(7.857, 2);
    expect(r.marginMet).toBe(true);
  });

  it("is exactly at the line at five per cent, not just over it", () => {
    const r = month({ profit: 500000, revenue: 10000000 });
    expect(r.marginPercent).toBe(MIN_MARGIN_PERCENT);
    expect(r.marginMet).toBe(true);
  });

  it("NEVER PAYS WITHOUT A SALARY ON FILE", () => {
    /* The plan is measured in multiples of salary. Dividing by zero would
       make the multiple Infinity and put everybody on 12% — the most
       expensive possible bug in this file. */
    const r = month({ profit: 900000, revenue: 3000000, salary: 0 });
    expect(Number.isFinite(r.multiple)).toBe(true);
    expect(r.multiple).toBe(0);
    expect(r.payout).toBe(0);
    expect(r.why).toMatch(/No monthly salary on file/);
  });

  it("says a quiet month was quiet, rather than reporting a margin failure", () => {
    const r = month({ profit: 0, revenue: 0 });
    expect(r.payout).toBe(0);
    expect(r.marginPercent).toBeNull();
    expect(r.why).toMatch(/No invoice was settled in full/);
  });
});

describe("the salary justification that carries forward", () => {
  it("measures the shortfall against THREE times salary", () => {
    /* DECIDED BY THE COMPANY: the target is the plan's own Nil threshold,
       not one month's pay. ₹80,000 against a ₹1,50,000 target leaves
       ₹70,000 outstanding. */
    expect(JUSTIFICATION_MULTIPLE).toBe(3);
    const r = monthlyIncentive({ month: "2026-12", profit: 80000, revenue: 500000, salary: SALARY, carryIn: 0 });
    expect(r.target).toBe(150000);
    expect(r.carryOut).toBe(70000);
    expect(r.payout).toBe(0);
  });

  it("TAKES THE CARRY OFF BEFORE ANYTHING IS PAYABLE", () => {
    const r = monthlyIncentive({ month: "2027-01", profit: 300000, revenue: 2000000, salary: SALARY, carryIn: 70000 });
    expect(r.eligible).toBe(230000);
    // 2,30,000 / 50,000 = 4.6x → the 4% band, on the eligible amount.
    expect(r.multiple).toBeCloseTo(4.6, 5);
    expect(r.slab.rate).toBe(4);
    expect(r.payout).toBe(9200);
    // (70,000 + 1,50,000) − 3,00,000 is negative, so nothing rolls on.
    expect(r.carryOut).toBe(0);
  });

  it("DOES NOT COUNT THE SAME RUPEE TWICE when a shortfall repeats", () => {
    /* Three lean months in a row. Each adds its ₹1,50,000 target and the
       profit pays down what it can; the ledger is one running figure, not
       a stack of separate debts. */
    const months = runPlan([
      { month: "2026-12", profit: 50000, revenue: 400000, salary: SALARY },
      { month: "2027-01", profit: 50000, revenue: 400000, salary: SALARY },
      { month: "2027-02", profit: 50000, revenue: 400000, salary: SALARY },
    ]);
    expect(months.map((m) => m.carryOut)).toEqual([100000, 200000, 300000]);
    expect(months.every((m) => m.payout === 0)).toBe(true);
  });

  it("recovers across months and then pays", () => {
    const months = runPlan([
      { month: "2026-12", profit: 0, revenue: 0, salary: SALARY },          // owes 1,50,000
      { month: "2027-01", profit: 100000, revenue: 600000, salary: SALARY }, // owes 1,50,000+1,50,000−1,00,000
      { month: "2027-02", profit: 800000, revenue: 4000000, salary: SALARY },
    ]);
    expect(months[0]!.carryOut).toBe(150000);
    expect(months[1]!.carryOut).toBe(200000);
    expect(months[1]!.eligible).toBe(0);
    expect(months[1]!.why).toMatch(/went entirely against the salary justification/);

    const last = months[2]!;
    expect(last.eligible).toBe(600000);      // 8,00,000 − 2,00,000
    expect(last.multiple).toBe(12);          // 6,00,000 / 50,000
    expect(last.slab.rate).toBe(10);
    expect(last.payout).toBe(60000);
    expect(last.carryOut).toBe(0);
  });

  it("never carries a negative — a good month does not bank credit", () => {
    const r = monthlyIncentive({ month: "2026-12", profit: 900000, revenue: 4000000, salary: SALARY, carryIn: 0 });
    expect(r.carryOut).toBe(0);
    const next = monthlyIncentive({ month: "2027-01", profit: 0, revenue: 0, salary: SALARY, carryIn: r.carryOut });
    // Last month's surplus does NOT offset this month's target.
    expect(next.carryOut).toBe(150000);
  });
});

describe("the window the circular sets", () => {
  it("runs December to March and no further", () => {
    expect(inPlanWindow("2026-11")).toBe(false);
    expect(inPlanWindow("2026-12")).toBe(true);
    expect(inPlanWindow("2027-03")).toBe(true);
    expect(inPlanWindow("2027-04")).toBe(false);
  });
});

/* ── reading a month off the invoices ─────────────────────────────────── */

const invoice = (over: Partial<SalesDocument> = {}): SalesDocument => ({
  id: "i1",
  ownerId: "u1",
  items: [{ id: "l1", qty: 10, rate: 1000, cost: 800 }],
  paymentHistory: [],
  ...over,
} as unknown as SalesDocument);

describe("what a month actually held", () => {
  it("counts an invoice SETTLED IN FULL, in the month the last payment arrived", () => {
    /* DECIDED BY THE COMPANY. ₹10,000 of margin on ₹10,000 of… no: ten at
       ₹1,000 is ₹10,000 of revenue, ₹8,000 of cost, ₹2,000 of profit. */
    const inv = invoice({
      items: [{ id: "l1", qty: 10, rate: 1000, cost: 800 }],
      paymentHistory: [
        { id: "p1", amount: 4000, date: "2026-12-20" },
        { id: "p2", amount: 7800, date: "2027-01-06" },
      ],
    } as Partial<SalesDocument>);
    // 10,000 + 18% tax = 11,800 — settled by the January payment.
    expect(monthFigures([inv], "u1", "2026-12")).toMatchObject({ profit: 0, revenue: 0, invoices: 0 });
    expect(monthFigures([inv], "u1", "2027-01")).toMatchObject({ profit: 2000, revenue: 10000, invoices: 1 });
  });

  it("COUNTS NOTHING FOR AN INVOICE STILL PART PAID", () => {
    const inv = invoice({
      paymentHistory: [{ id: "p1", amount: 4000, date: "2026-12-20" }],
    } as Partial<SalesDocument>);
    expect(monthFigures([inv], "u1", "2026-12")).toMatchObject({ profit: 0, revenue: 0, invoices: 0 });
  });

  it("is somebody else's invoice, not yours", () => {
    const inv = invoice({
      ownerId: "u2",
      paymentHistory: [{ id: "p1", amount: 11800, date: "2026-12-20" }],
    } as Partial<SalesDocument>);
    expect(monthFigures([inv], "u1", "2026-12").invoices).toBe(0);
    expect(monthFigures([inv], "u2", "2026-12").invoices).toBe(1);
  });

  it("REPORTS AN UNCOSTED INVOICE RATHER THAN CALLING IT PURE PROFIT", () => {
    /* A line with no cost is unknown, not free. Counting its whole value
       as profit would be a 100% margin month and a very large payout. */
    const inv = invoice({
      items: [{ id: "l1", qty: 10, rate: 1000 }],
      paymentHistory: [{ id: "p1", amount: 11800, date: "2026-12-20" }],
    } as Partial<SalesDocument>);
    const got = monthFigures([inv], "u1", "2026-12");
    expect(got).toMatchObject({ profit: 0, revenue: 0, invoices: 0, uncosted: 1 });
  });

  it("works on the figure before tax", () => {
    const inv = invoice({
      items: [{ id: "l1", qty: 1, rate: 100000, cost: 90000, gst: 18 }],
      paymentHistory: [{ id: "p1", amount: 118000, date: "2026-12-11" }],
    } as Partial<SalesDocument>);
    const got = monthFigures([inv], "u1", "2026-12");
    expect(got.revenue).toBe(100000);   // not 1,18,000
    expect(got.profit).toBe(10000);
  });

  it("takes the discount off before the margin, as the document does", () => {
    const inv = invoice({
      items: [{ id: "l1", qty: 1, rate: 100000, disc: 10, cost: 80000, gst: 18 }],
      paymentHistory: [{ id: "p1", amount: 106200, date: "2026-12-11" }],
    } as Partial<SalesDocument>);
    const got = monthFigures([inv], "u1", "2026-12");
    expect(got.revenue).toBe(90000);
    expect(got.profit).toBe(10000);
  });
});
