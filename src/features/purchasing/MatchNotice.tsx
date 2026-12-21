import { Chip } from "../../components/primitives";
import { moneyList } from "../../domain/currency/format";
import { threeWayMatch, type MatchResult } from "../../domain/purchasing/threeWayMatch";
import type { PurchaseBill } from "../../domain/purchasing/purchaseBill";

/**
 * Ordered, received, billed — shown where somebody is about to pay.
 *
 * ── WHERE IT GOES, AND WHY THERE ─────────────────────────────────────
 *
 * On the row, as a chip, so a list of bills can be scanned without
 * opening anything — and in full on the payment dialog, because that is
 * the moment money actually leaves. A check that lives on a report
 * nobody opens is not a check.
 *
 * ── IT NEVER BLOCKS ──────────────────────────────────────────────────
 *
 * Every difference it can report has an innocent explanation that
 * happens weekly, and refusing the payment would mean the accountant
 * cannot record a real invoice sitting on their desk. It is written to
 * be read in two seconds and argued with.
 */

/** The order, as far as matching is concerned. */
export interface MatchableOrder {
  id: string;
  number?: string;
  currency?: string;
  taxType?: string;
  vendorGstin?: string;
  items?: unknown[];
  receipts?: unknown[] | null;
}

export function matchFor(
  order: MatchableOrder | undefined,
  bills: readonly PurchaseBill[],
  sellerState = "",
): MatchResult | null {
  /* NO ORDER, NO MATCH, AND NO GUESS. A bill whose order has been
     deleted cannot be checked against anything, and inventing a verdict
     from two of the three records would be worse than saying nothing. */
  if (!order || !Array.isArray(order.items) || order.items.length === 0) return null;
  return threeWayMatch(order as never, bills, moneyList, sellerState);
}

/** The one-word verdict, for a row. */
export function MatchChip({ match }: { match: MatchResult | null }) {
  if (!match || match.verdict === "nothing-yet") return null;
  if (match.verdict === "matched") return <Chip tone="good">matched</Chip>;
  return <Chip tone="bad">{match.findings.length === 1 ? "1 to check" : `${match.findings.length} to check`}</Chip>;
}

/** The three figures and what does not line up, in full. */
export function MatchNotice({ match }: { match: MatchResult | null }) {
  if (!match) return null;

  return (
    <div className="stack">
      <span className="eyebrow">Ordered, received, billed</span>
      <div className="row-tight wrap">
        <span className="muted">Ordered {moneyList(match.ordered, match.currency)}</span>
        <span className="muted">· Received {moneyList(match.received, match.currency)} ({match.receivedPct}%)</span>
        <span className="muted">· Billed {moneyList(match.billed, match.currency)}</span>
      </div>

      {match.findings.length === 0 ? (
        match.verdict === "matched"
          ? <p className="field-msg">These three agree, allowing for freight.</p>
          : <p className="field-msg">Nothing has been billed against this order yet.</p>
      ) : (
        match.findings.map((f) => (
          <div key={f.kind + f.what} className="notice notice-bad"><span>{f.what}</span></div>
        ))
      )}

      {/* SAID OUT LOUD, because a check somebody trusts further than it
          goes is worse than no check. The bill carries the accountant's
          figures and no lines, so this compares money with money. */}
      <p className="field-hint">
        Compared on value, not line by line — a filed vendor invoice carries the figures for the
        purchase entry, not the supplier's own lines.
      </p>
    </div>
  );
}
