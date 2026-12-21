import { Chip } from "../../components/primitives";
import { moneyList } from "../../domain/currency/format";
import { threeWayMatch, type MatchResult } from "../../domain/purchasing/threeWayMatch";
import { lineMatch, type LineMatchResult } from "../../domain/purchasing/lineMatch";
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

export interface FullMatch extends MatchResult {
  /** Line by line, where the supplier's lines were captured. */
  lines: LineMatchResult;
}

export function matchFor(
  order: MatchableOrder | undefined,
  bills: readonly PurchaseBill[],
  sellerState = "",
): FullMatch | null {
  /* NO ORDER, NO MATCH, AND NO GUESS. A bill whose order has been
     deleted cannot be checked against anything, and inventing a verdict
     from two of the three records would be worse than saying nothing. */
  if (!order || !Array.isArray(order.items) || order.items.length === 0) return null;
  return {
    ...threeWayMatch(order as never, bills, moneyList, sellerState),
    lines: lineMatch(order as never, bills, moneyList, sellerState),
  };
}

/** The one-word verdict, for a row. */
export function MatchChip({ match }: { match: FullMatch | null }) {
  if (!match || match.verdict === "nothing-yet") return null;
  const count = match.findings.length + match.lines.findings.length;
  if (count === 0) {
    /* MATCHED IS NOT CLAIMED OVER AN UNCHECKED BILL. The figures agree,
       and a bill with no lines was never looked at line by line — so
       the chip says what was actually done. */
    return match.lines.unchecked.length > 0
      ? <Chip tone="neutral">figures agree</Chip>
      : <Chip tone="good">matched</Chip>;
  }
  return <Chip tone="bad">{count === 1 ? "1 to check" : `${count} to check`}</Chip>;
}

/** The three figures and what does not line up, in full. */
export function MatchNotice({ match }: { match: FullMatch | null }) {
  if (!match) return null;
  const all = [...match.findings, ...match.lines.findings];

  return (
    <div className="stack">
      <span className="eyebrow">Ordered, received, billed</span>
      <div className="row-tight wrap">
        <span className="muted">Ordered {moneyList(match.ordered, match.currency)}</span>
        <span className="muted">· Received {moneyList(match.received, match.currency)} ({match.receivedPct}%)</span>
        <span className="muted">· Billed {moneyList(match.billed, match.currency)}</span>
      </div>

      {all.length === 0 ? (
        match.verdict === "matched"
          ? (
            /* GOOD NEWS IS NOT PRINTED IN THE ERROR COLOUR. field-msg
               is red by definition — it is what a failed field says —
               and a match that passed read as a match that failed. */
            <div className="notice notice-good">
              <span>
                {match.lines.checked
                  ? "These agree, line by line and in total, allowing for freight."
                  : "The figures agree, allowing for freight."}
              </span>
            </div>
          )
          : <p className="field-hint">Nothing has been billed against this order yet.</p>
      ) : (
        all.map((f) => (
          <div key={f.kind + f.what} className="notice notice-bad"><span>{f.what}</span></div>
        ))
      )}

      {/* WHAT IT DID NOT LOOK AT, by number. A clean result that
          silently covered a bill nobody captured lines for would be
          worse than no check. Every bill filed before lines existed is
          in this list. */}
      {match.lines.unchecked.length > 0 ? (
        <p className="field-hint">
          Checked on value only, not line by line: {match.lines.unchecked.join(", ")} — no lines were
          captured when {match.lines.unchecked.length === 1 ? "it was" : "they were"} filed.
        </p>
      ) : null}
    </div>
  );
}
