import { computeDocument } from "../tax/compute";
import type { TaxableDocument } from "../tax/types";
import { summarizeReceipts, type ReceivableDocument } from "./receipts";
import { billedOnOrder, type PurchaseBill } from "./purchaseBill";

/**
 * The three-way match: ordered, received, billed.
 *
 * ── WHAT IT IS FOR ───────────────────────────────────────────────────
 *
 * Nothing is bought without a purchase order, the goods are booked in
 * when they arrive, and the supplier's invoice is filed against the
 * order. Three records of the same transaction, each made by a
 * different person on a different day — and until now nothing compared
 * them. A supplier billing for twenty when fifteen arrived, or billing
 * before anything shipped, showed up only if somebody happened to read
 * all three side by side before paying.
 *
 * ── IT IS A VALUE MATCH, NOT A LINE MATCH, AND THAT IS A LIMIT ───────
 *
 * A filed vendor invoice carries the figures the accountant keys into
 * Tally — taxable value, the tax heads, the total — and no lines. So
 * this matches money against money: what the order was for, what has
 * actually been delivered of it, and what has been billed. It cannot
 * say "they billed the wrong rate on line 3", and it does not pretend
 * to. Line-level matching would mean capturing the supplier's lines
 * when the bill is filed, which is a different and larger job.
 *
 * ── IT SAYS, IT DOES NOT STOP ────────────────────────────────────────
 *
 * Every one of these differences has an innocent explanation that
 * happens weekly: freight added at dispatch, a part shipment billed in
 * full, a price that moved between order and supply, a delivery booked
 * in a day late. Blocking the bill would mean the accountant cannot
 * record a real invoice that is sitting on their desk, which is worse
 * than the thing being prevented. The job here is that nobody PAYS
 * without having seen it.
 *
 * ── TAX IS LEFT OUT OF THE COMPARISON ────────────────────────────────
 *
 * Both sides are compared on taxable value. The GST on a purchase comes
 * back, and the order and the invoice can honestly carry different tax
 * — an inter-State supply billed where an intra-State one was expected
 * changes the heads without changing what the goods cost.
 */

/** Below this, a difference is rounding and not worth a word. */
const PAISA = 0.005;

/**
 * How far over is ordinary.
 *
 * Freight is the usual reason, and it is genuinely not on the order.
 * Five per cent of a real order is a few thousand rupees, which is
 * about what freight comes to; a supplier who has billed half again
 * has not added freight.
 */
const TOLERANCE = 0.05;

const round2 = (n: number): number => Math.round(n * 100) / 100;

export type MatchVerdict = "matched" | "check" | "nothing-yet";

export interface MatchFinding {
  /** "over-billed", "billed-ahead", "over-delivered", "wrong-supplier". */
  kind: string;
  /** One sentence for the person about to pay it. */
  what: string;
}

export interface MatchResult {
  /** Taxable value of the order as placed. */
  ordered: number;
  /** Taxable value of what has actually turned up, pro rata by line. */
  received: number;
  /** What the supplier has billed, cancelled bills left out. */
  billed: number;
  currency: string;
  /** How much of the order has arrived, 0–100. */
  receivedPct: number;
  findings: MatchFinding[];
  verdict: MatchVerdict;
}

type Order = TaxableDocument & ReceivableDocument & {
  id: string;
  currency?: string;
  vendorName?: string;
  vendorGstin?: string;
};

/**
 * What has actually been delivered, in money.
 *
 * Each line's taxable value scaled by the fraction of it that arrived —
 * so the figure uses the document's own arithmetic, document-wide
 * discount apportioned and all, rather than a second multiplication
 * that could disagree with the order's printed total.
 *
 * CAPPED AT WHAT WAS ORDERED, per line. An over-delivery is reported in
 * its own right; letting it inflate the received value would quietly
 * licence an over-billing to match it.
 */
function receivedValue(order: Order, sellerState: string): number {
  const totals = computeDocument(order, sellerState);
  const summary = summarizeReceipts(order);
  let value = 0;
  for (const row of totals.rows) {
    const line = summary.lines.find((l) => l.item.id === row.id);
    if (!line || line.ordered <= 0) continue;
    const share = Math.min(1, line.received / line.ordered);
    value += row.taxable * share;
  }
  return round2(value);
}

export function threeWayMatch(
  order: Order,
  bills: readonly PurchaseBill[],
  format: (n: number, currency: string) => string,
  sellerState = "",
): MatchResult {
  const totals = computeDocument(order, sellerState);
  const ordered = round2(totals.taxable);
  const received = receivedValue(order, sellerState);
  const summary = summarizeReceipts(order);

  const mine = billedOnOrder(order.id, bills);
  const live = mine.bills.filter((b) => b.status !== "cancelled");
  /* TAXABLE VALUE, not the bill total: the total carries tax, and the
     order's taxable value does not. Comparing the two would report
     every single invoice as 18% over. */
  const billed = round2(live.reduce((sum, b) => sum + (Number(b.taxableValue) || 0), 0));

  const currency = order.currency || mine.currency || "INR";
  const findings: MatchFinding[] = [];

  if (billed > PAISA) {
    if (!summary.hasReceipts) {
      /* The one worth stopping at. Paying for goods nobody has seen is
         how a supplier is paid twice, or paid for a shipment that never
         left. */
      findings.push({
        kind: "billed-ahead",
        what: `${format(billed, currency)} billed, and nothing has been booked in against this order yet.`,
      });
    } else if (billed > received * (1 + TOLERANCE) + PAISA) {
      findings.push({
        kind: "billed-ahead",
        what: `${format(billed, currency)} billed against ${format(received, currency)} actually received. Freight would explain a little of it, not all.`,
      });
    }

    if (ordered > 0 && billed > ordered * (1 + TOLERANCE) + PAISA) {
      findings.push({
        kind: "over-billed",
        what: `${format(billed, currency)} billed against an order for ${format(ordered, currency)}.`,
      });
    }
  }

  if (summary.status === "over") {
    findings.push({
      kind: "over-delivered",
      what: "More has been delivered than was ordered. Worth agreeing with the supplier before it is billed.",
    });
  }

  /* THE SUPPLIER ON THE BILL IS THE SUPPLIER ON THE ORDER. A bill filed
     against the wrong order is the ordinary cause, and it puts one
     supplier's money against another's account. Compared on GSTIN where
     both carry one, because names are typed differently every time. */
  const orderGstin = String(order.vendorGstin ?? "").replace(/\s/g, "").toUpperCase();
  for (const bill of live) {
    const billGstin = String(bill.vendorGstin ?? "").replace(/\s/g, "").toUpperCase();
    if (orderGstin && billGstin && orderGstin !== billGstin) {
      findings.push({
        kind: "wrong-supplier",
        what: `${bill.invoiceNo || "A bill"} is from a different GSTIN than the order was placed on.`,
      });
    }
  }

  const verdict: MatchVerdict = findings.length > 0
    ? "check"
    : billed > PAISA && summary.hasReceipts
      ? "matched"
      : "nothing-yet";

  return {
    ordered,
    received,
    billed,
    currency,
    receivedPct: summary.pct,
    findings,
    verdict,
  };
}
