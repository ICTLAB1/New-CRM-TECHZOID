import type { LineItem } from "../tax/types";

/**
 * Costs that live outside the document.
 *
 * Cost used to sit on the line inside the document's own record, which
 * meant it arrived in the browser of anyone who could read the document —
 * its owner included. It now lives in `line_costs`, which the database
 * serves to Admins and to nobody else (supabase/086_line_costs.sql).
 *
 * So the margin functions beside this file no longer get a cost by
 * reading the line. They get one by having it put back, here, from
 * whatever the database was willing to hand this particular user. For an
 * Admin that is every cost; for everyone else it is an empty list, and
 * the margin comes out `known: false` — which is the honest answer, not a
 * blanked-out one. Nothing had to learn about roles for that to work.
 */

export interface LineCost {
  lineId: string;
  /** Per unit, before tax. */
  unitCost: number;
  /** What the cost was entered in. Not assumed to be the document's. */
  currency: string;
}

/** Keyed by line id, for a quick look-up while rendering. */
export type CostIndex = ReadonlyMap<string, LineCost>;

export function indexCosts(costs: readonly LineCost[]): CostIndex {
  const out = new Map<string, LineCost>();
  for (const c of costs) {
    if (!c?.lineId) continue;
    out.set(c.lineId, c);
  }
  return out;
}

const sameCurrency = (a: unknown, b: unknown): boolean =>
  String(a ?? "").trim().toUpperCase() === String(b ?? "").trim().toUpperCase();

/**
 * The document's lines, with their costs put back on.
 *
 * A COST IN ANOTHER CURRENCY IS DROPPED, not converted. The UAE arm buys
 * in USD and sells in AED; subtracting 800 USD from 4,500 AED as though
 * the units matched reports a margin of 82% on a deal that actually made
 * 9%, and it reports it confidently. There is no exchange rate in this
 * CRM to convert with, and inventing one to keep a number on the screen
 * would make the number worse than its absence: a line whose cost cannot
 * be compared comes back uncosted, and the margin says how many lines it
 * could not account for.
 *
 * Everything else about margin is unchanged — see margin.ts, which still
 * does the arithmetic and still refuses to treat an uncosted line as free.
 */
export function withCosts(
  items: readonly LineItem[],
  costs: CostIndex,
  documentCurrency: string,
): LineItem[] {
  return items.map((item) => {
    const found = costs.get(item.id);
    if (!found) return item;
    if (!sameCurrency(found.currency, documentCurrency)) return item;
    return { ...item, cost: found.unitCost };
  });
}

/**
 * Lines that were costed in a currency this document cannot use.
 *
 * Reported separately so a screen can say "2 lines costed in USD on an AED
 * quotation" rather than leaving an Admin wondering why a line they costed
 * an hour ago is still counted as unknown.
 */
export function mismatchedCurrencies(
  items: readonly LineItem[],
  costs: CostIndex,
  documentCurrency: string,
): string[] {
  const out: string[] = [];
  for (const item of items) {
    const found = costs.get(item.id);
    if (!found) continue;
    if (sameCurrency(found.currency, documentCurrency)) continue;
    if (!out.includes(found.currency)) out.push(found.currency);
  }
  return out;
}
