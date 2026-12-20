import { documentMargin } from "../margin/margin";
import { computePaymentInfo } from "../payments/ledger";
import { computeDocument } from "../tax/compute";
import type { SalesDocument } from "../documents/create";

/**
 * THE SALES INCENTIVE PLAN, per the circular dated 26/11/2026.
 *
 * Effective 01-12-2026 to 31-03-2027. The circular says every previous
 * incentive plan "stands discontinued from the effective date", so this is
 * a separate module from incentives.ts rather than another scheme inside
 * it: the old engine pays a percentage of REVENUE off configurable slabs,
 * and this plan pays a percentage of PROFIT off fixed slabs measured in
 * multiples of a person's own salary. They are different arithmetic, and
 * folding one into the other is how a payout already made gets restated.
 *
 * WHAT THE CIRCULAR LEAVES OPEN, and what was decided (by the company, on
 * 20 Dec 2026 — every one of these changes what somebody is paid, so none
 * of them is a default anybody should change without asking again):
 *
 *   · The rate is FLAT on the whole eligible profit, not marginal per
 *     band. ₹4,00,000 at 8× salary pays 8% of ₹4,00,000, not 8% of the
 *     slice above 7×.
 *   · The monthly salary justification target is 3× salary — the plan's
 *     own Nil threshold, not 1× salary.
 *   · The 5% profit margin condition is tested on the MONTH'S BLENDED
 *     margin, not invoice by invoice.
 *   · "Incentive only after payment received" means an invoice counts
 *     only once it is settled IN FULL, in the month the last payment
 *     arrived. A part-paid invoice contributes nothing yet.
 */

/** The circular's window. Outside it this plan does not apply at all. */
export const PLAN_FROM = "2026-12-01";
export const PLAN_TO = "2027-03-31";

/** "subject to … minimum 5% profit margin condition". */
export const MIN_MARGIN_PERCENT = 5;

/** The salary multiple a month's profit must reach before anything is
 *  payable — and the amount a shortfall is measured against. */
export const JUSTIFICATION_MULTIPLE = 3;

export interface Slab {
  /** Multiples of monthly salary. Exclusive at the bottom, inclusive at
   *  the top: "Above 3x up to 5x" is 3 < m <= 5. */
  aboveX: number;
  toX: number;
  /** Percent of the eligible profit. */
  rate: number;
  label: string;
}

export const PROFIT_SLABS: readonly Slab[] = [
  { aboveX: 0, toX: 3, rate: 0, label: "Up to 3x monthly salary" },
  { aboveX: 3, toX: 5, rate: 4, label: "Above 3x up to 5x monthly salary" },
  { aboveX: 5, toX: 7, rate: 6, label: "Above 5x up to 7x monthly salary" },
  { aboveX: 7, toX: 9, rate: 8, label: "Above 7x up to 9x monthly salary" },
  { aboveX: 9, toX: 15, rate: 10, label: "Above 9x up to 15x monthly salary" },
  { aboveX: 15, toX: Infinity, rate: 12, label: "Above 15x monthly salary" },
];

/** Which slab a salary multiple falls in. Never null: a multiple of 0 or
 *  less is the Nil band, which is a real answer. */
export function slabFor(multiple: number): Slab {
  const m = Number.isFinite(multiple) ? multiple : 0;
  for (const slab of PROFIT_SLABS) {
    if (m > slab.aboveX && m <= slab.toX) return slab;
  }
  return PROFIT_SLABS[0] as Slab;
}

export interface MonthInput {
  /** YYYY-MM, the month being paid for. */
  month: string;
  /** Gross profit from invoices settled in full this month, before tax. */
  profit: number;
  /** What those same invoices were worth, before tax — the denominator of
   *  the margin test. */
  revenue: number;
  /** This person's monthly salary. */
  salary: number;
  /** Unrecovered salary justification brought in from earlier months. */
  carryIn: number;
}

export interface MonthResult extends MonthInput {
  /** 3 × salary. */
  target: number;
  /** profit − carryIn, floored at zero: what the slab is measured on and
   *  what the rate is paid on. */
  eligible: number;
  /** eligible ÷ salary. Zero when no salary is on file. */
  multiple: number;
  slab: Slab;
  /** The month's blended margin, or null when there was no revenue to
   *  divide by — which is not the same as a 0% margin. */
  marginPercent: number | null;
  /** False when the blended margin is under 5%: nothing is payable, and
   *  the reason is this rather than the slab. */
  marginMet: boolean;
  payout: number;
  /** What rolls into next month. */
  carryOut: number;
  /** Plain English, for the payslip line and the screen. */
  why: string;
}

const money = (n: number): number => Math.round(n * 100) / 100;

/**
 * One month for one person.
 *
 * THE CARRY LEDGER, in one line: each month adds `target` to what this
 * person owes, and the month's profit pays it down. carryOut is therefore
 * max(0, (carryIn + target) − profit) — which is both "this month's own
 * shortfall" and "whatever was still outstanding", without counting the
 * same rupee twice.
 *
 * THE SLAB IS MEASURED ON `eligible`, NOT ON `profit` — the circular's
 * point 4: "Only the remaining eligible gross profit, after such
 * adjustment, shall be considered for calculating sales incentives,
 * subject to the applicable incentive slab."
 */
export function monthlyIncentive(input: MonthInput): MonthResult {
  const salary = Math.max(0, Number(input.salary) || 0);
  const profit = Number(input.profit) || 0;
  const revenue = Number(input.revenue) || 0;
  const carryIn = Math.max(0, Number(input.carryIn) || 0);
  const target = salary * JUSTIFICATION_MULTIPLE;

  const eligible = Math.max(0, profit - carryIn);
  const carryOut = money(Math.max(0, carryIn + target - profit));

  const marginPercent = revenue > 0 ? (profit / revenue) * 100 : null;
  const marginMet = marginPercent !== null && marginPercent >= MIN_MARGIN_PERCENT;

  /* NO SALARY ON FILE IS NOT A FREE 12%. Dividing by zero would make the
     multiple Infinity and land everybody on the top slab, so a person with
     no salary recorded earns nothing and the screen says why. */
  const multiple = salary > 0 ? eligible / salary : 0;
  const slab = slabFor(multiple);

  let payout = 0;
  let why: string;
  if (salary <= 0) {
    why = "No monthly salary on file — the plan is measured in multiples of salary, so nothing can be worked out.";
  } else if (revenue <= 0) {
    why = "No invoice was settled in full this month.";
  } else if (!marginMet) {
    why = `The month's margin is ${(marginPercent ?? 0).toFixed(1)}%, under the ${MIN_MARGIN_PERCENT}% the plan requires.`;
  } else if (carryIn > 0 && eligible <= 0) {
    why = "This month's profit went entirely against the salary justification carried forward.";
  } else if (slab.rate === 0) {
    why = `Eligible profit is ${multiple.toFixed(2)}× salary — the plan pays nothing up to ${JUSTIFICATION_MULTIPLE}×.`;
  } else {
    payout = money((eligible * slab.rate) / 100);
    why = `${slab.rate}% of ${inrPlain(eligible)} eligible profit (${multiple.toFixed(2)}× salary).`;
  }

  return {
    ...input,
    salary, profit, revenue, carryIn,
    target: money(target),
    eligible: money(eligible),
    multiple,
    slab,
    marginPercent,
    marginMet,
    payout,
    carryOut,
    why,
  };
}

/** Rupees without decimals, for a sentence rather than a column. */
const inrPlain = (n: number): string => "₹" + Math.round(n).toLocaleString("en-IN");

/**
 * Several months in order, each one's carry feeding the next.
 *
 * The carry is NOT a stored running total: it is recomputed from the
 * months themselves every time. A stored balance drifts the moment an
 * invoice is corrected in a month already closed, and nobody notices
 * until somebody queries a payout.
 */
export function runPlan(months: readonly Omit<MonthInput, "carryIn">[], openingCarry = 0): MonthResult[] {
  let carry = Math.max(0, Number(openingCarry) || 0);
  const out: MonthResult[] = [];
  for (const m of months) {
    const result = monthlyIncentive({ ...m, carryIn: carry });
    out.push(result);
    carry = result.carryOut;
  }
  return out;
}

/* ── what a month actually held ───────────────────────────────────────── */

export interface MonthFigures {
  profit: number;
  revenue: number;
  /** Invoices that counted, and invoices that carried no cost on any line.
   *  An uncosted invoice contributes nothing and is reported rather than
   *  silently treated as pure profit — see domain/margin. */
  invoices: number;
  uncosted: number;
}

/** The month a payment landed in, as YYYY-MM. */
const monthOf = (iso: string | undefined | null): string => String(iso ?? "").slice(0, 7);

/**
 * One person's profit for one month, from the invoices themselves.
 *
 * SETTLED IN FULL ONLY, dated by the LAST payment — the circular's
 * "Incentive Only After payment received", read as the company decided:
 * a part-paid invoice contributes nothing until the balance clears, and
 * then all of it lands in the month that cleared it.
 *
 * BEFORE TAX, which documentMargin already is: it works on qty × rate less
 * discount, and tax is nobody's margin.
 */
export function monthFigures(
  invoices: readonly SalesDocument[],
  ownerId: string,
  month: string,
  sellerState = "Delhi",
): MonthFigures {
  let profit = 0;
  let revenue = 0;
  let invoiceCount = 0;
  let uncosted = 0;

  for (const inv of invoices) {
    if (inv.ownerId !== ownerId) continue;
    const history = inv.paymentHistory ?? [];
    if (history.length === 0) continue;
    /* AGAINST THE DOCUMENT'S OWN GRAND TOTAL, tax included — which is what
       the customer was asked for and so what "settled in full" means.
       computePaymentInfo takes that total as an argument; called without
       it, every comparison is against undefined and NOTHING is ever paid.
       The tests caught exactly that. */
    const grand = computeDocument(inv, sellerState).grand;
    if (computePaymentInfo(inv, grand).paymentStatus !== "paid") continue;

    /* The month the LAST payment arrived — "paid in full" happens on one
       date, and that date is the last one in the ledger, not the first. */
    const settledOn = history
      .map((p) => String(p.date ?? ""))
      .filter(Boolean)
      .sort()
      .at(-1);
    if (monthOf(settledOn) !== month) continue;

    const margin = documentMargin(inv.items ?? []);
    if (!margin.known) { uncosted += 1; continue; }
    profit += margin.amount;
    revenue += margin.revenue;
    invoiceCount += 1;
  }

  return { profit: money(profit), revenue: money(revenue), invoices: invoiceCount, uncosted };
}

/** Whether a month is inside the circular's window. */
export function inPlanWindow(month: string): boolean {
  return month >= PLAN_FROM.slice(0, 7) && month <= PLAN_TO.slice(0, 7);
}
