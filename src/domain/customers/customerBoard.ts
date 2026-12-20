import type { StageId } from "../pipeline/stages";
import { STAGES, isOpenStage, stageOf } from "../pipeline/stages";
import { totalsByCurrency, type CurrencyTotal } from "../currency/format";

/**
 * The figures above the customers table.
 *
 * EVERY ONE OF THEM IS COUNTED FROM THE RECORDS. There is no seed data and
 * no placeholder: a tile with nothing behind it shows a zero, and a trend
 * with no history behind it shows nothing at all. A dashboard that invents
 * "+12%" is worse than one that admits it cannot tell, because the invented
 * figure gets quoted in a meeting.
 */

/** The little a board figure needs from a customer record. */
export interface BoardCustomer {
  stage?: StageId;
  value?: number | string;
  currency?: string;
  wonAt?: number;
  wonValue?: number;
  lostAt?: number;
  createdAt?: number;
}

/** 30 days, in milliseconds — the window every trend on this board compares. */
export const TREND_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface Trend {
  /** Which way it moved. "flat" covers both "no change" and "both halves
   *  were zero", which read the same on a tile and mean the same thing:
   *  nothing to report. */
  direction: "up" | "down" | "flat";
  /** The change as a whole-number percentage of the earlier window. */
  percent: number;
  /** What the two windows held, so a tooltip can say where the figure
   *  came from rather than asking the reader to trust it. */
  recent: number;
  earlier: number;
}

/**
 * The change between the last 30 days and the 30 before that.
 *
 * Returns null when there is nothing to compare — no timestamps at all, or
 * an earlier window of zero. GROWTH FROM ZERO IS NOT A PERCENTAGE: one win
 * last month against none the month before is not "+100%", and showing
 * "+∞%" or "+100%" both misstate it. The tile then shows the count alone.
 */
export function trendOf(stamps: readonly (number | undefined)[], now: number): Trend | null {
  const recentFrom = now - TREND_WINDOW_MS;
  const earlierFrom = now - 2 * TREND_WINDOW_MS;
  let recent = 0;
  let earlier = 0;
  let any = false;
  for (const s of stamps) {
    if (typeof s !== "number" || !Number.isFinite(s) || s <= 0) continue;
    any = true;
    if (s > now) continue;
    if (s >= recentFrom) recent += 1;
    else if (s >= earlierFrom) earlier += 1;
  }
  if (!any) return null;
  if (earlier === 0) return null;
  const change = ((recent - earlier) / earlier) * 100;
  const percent = Math.round(Math.abs(change));
  const direction = percent === 0 ? "flat" : change > 0 ? "up" : "down";
  return { direction, percent, recent, earlier };
}

/** How many customers sit in each stage, including the stages nobody is in. */
export function stageCounts(customers: readonly BoardCustomer[]): Record<StageId, number> {
  const counts = {} as Record<StageId, number>;
  for (const s of STAGES) counts[s.id] = 0;
  for (const c of customers) counts[stageOf(c.stage).id] += 1;
  return counts;
}

/** What a deal is worth, from a field people type into by hand. */
export function dealValue(c: BoardCustomer): number {
  const raw = c.stage === "won" && typeof c.wonValue === "number" ? c.wonValue : c.value;
  if (raw === null || raw === undefined || raw === "") return 0;
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[,\s₹]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * What is still in play, kept apart by currency.
 *
 * Open stages only: a won deal is revenue and a lost one is nothing, and
 * counting either as pipeline is how a forecast ends up double the truth.
 * Currencies are never added together — see totalsByCurrency.
 */
export function pipelineValue(customers: readonly BoardCustomer[]): readonly CurrencyTotal[] {
  const open = customers.filter((c) => isOpenStage(c.stage) && dealValue(c) > 0);
  return totalsByCurrency(open, dealValue, (c) => c.currency);
}

export interface BoardFigure {
  key: "total" | "quoted" | "negotiation" | "won" | "lost";
  label: string;
  count: number;
  /** null where the records carry no history to compare — see trendOf. */
  trend: Trend | null;
}

export interface CustomerBoard {
  figures: readonly BoardFigure[];
  pipeline: readonly CurrencyTotal[];
  stages: Record<StageId, number>;
  total: number;
}

/**
 * Everything the header of the customers screen shows.
 *
 * `now` is passed in rather than read from the clock so the figures are a
 * function of their inputs — a dashboard that cannot be tested at a fixed
 * date is a dashboard nobody checks.
 */
export function customerBoard(customers: readonly BoardCustomer[], now: number): CustomerBoard {
  const stages = stageCounts(customers);
  const figures: BoardFigure[] = [
    {
      key: "total",
      label: "Total Customers",
      count: customers.length,
      trend: trendOf(customers.map((c) => c.createdAt), now),
    },
    // Quotation Sent and Negotiation are states, not events: a record does
    // not remember when it entered them, so there is no honest trend to put
    // on these two. They show the count alone.
    { key: "quoted", label: "Active Quotations", count: stages.quoted, trend: null },
    { key: "negotiation", label: "In Negotiation", count: stages.negotiation, trend: null },
    {
      key: "won",
      label: "Won Deals",
      count: stages.won,
      trend: trendOf(customers.map((c) => c.wonAt), now),
    },
    {
      key: "lost",
      label: "Lost Deals",
      count: stages.lost,
      trend: trendOf(customers.map((c) => c.lostAt), now),
    },
  ];
  return { figures, pipeline: pipelineValue(customers), stages, total: customers.length };
}
