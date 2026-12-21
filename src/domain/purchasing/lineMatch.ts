import { computeDocument } from "../tax/compute";
import type { TaxableDocument } from "../tax/types";
import { summarizeReceipts, type ReceivableDocument } from "./receipts";
import type { PurchaseBill } from "./purchaseBill";

/**
 * The three-way match, line by line.
 *
 * ── WHAT THE VALUE MATCH COULD NOT SEE ───────────────────────────────
 *
 * Comparing totals catches a supplier who bills too much. It cannot
 * catch the one who bills the right TOTAL made of the wrong lines:
 * twelve laptops at the quoted price and three docks that were never
 * ordered, adding up to roughly what the order was for. That invoice
 * passes a value match and is wrong in both directions at once.
 *
 * ── IT NEEDS THE SUPPLIER'S LINES, AND SAYS SO WHEN IT HAS NONE ──────
 *
 * Lines are captured when the bill is filed, pre-filled from the order
 * so the accountant corrects rather than types. A bill filed without
 * them is not a failure and is not a pass: it is reported as unchecked,
 * by number, so nobody reads a clean line match as covering an invoice
 * it never saw. Every bill filed before this existed is in that case.
 *
 * ── QUANTITIES ARE CUMULATIVE ACROSS BILLS ───────────────────────────
 *
 * Two part-bills, each for less than was ordered, can together be for
 * more. Checking one bill at a time is how that gets paid — so every
 * live bill on the order is added up per line before anything is
 * judged.
 *
 * ── AND THE RATE IS COMPARED NET ─────────────────────────────────────
 *
 * Against the order's rate after its own discount, because that is the
 * price actually agreed. Comparing the list rate would report every
 * negotiated line as a difference.
 */

const PAISA = 0.005;

/** A rate this much adrift is worth a word. Below it, rounding. */
const RATE_TOLERANCE = 0.01;

const round2 = (n: number): number => Math.round(n * 100) / 100;
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export interface LineFinding {
  kind: "not-ordered" | "over-ordered" | "ahead-of-delivery" | "rate-differs";
  /** The order's line, where there is one. */
  itemId?: string;
  desc: string;
  what: string;
}

export interface LineMatchResult {
  findings: LineFinding[];
  /** Invoice numbers that carry no lines, so could not be checked. */
  unchecked: string[];
  /** True when at least one bill had lines to check. */
  checked: boolean;
}

type Order = TaxableDocument & ReceivableDocument & { id: string };

export function lineMatch(
  order: Order,
  bills: readonly PurchaseBill[],
  format: (n: number, currency: string) => string,
  sellerState = "",
): LineMatchResult {
  const currency = (order as { currency?: string }).currency || "INR";
  const live = bills.filter((b) => b.poId === order.id && b.status !== "cancelled");

  const unchecked = live.filter((b) => !b.lines?.length).map((b) => b.invoiceNo || "(no number)");
  const withLines = live.filter((b) => b.lines?.length);
  if (withLines.length === 0) {
    return { findings: [], unchecked, checked: false };
  }

  const totals = computeDocument(order, sellerState);
  const receipts = summarizeReceipts(order);
  const findings: LineFinding[] = [];

  /* Everything billed, per order line, across every live bill. */
  const billedQty = new Map<string, number>();
  const billedRates = new Map<string, number[]>();

  for (const bill of withLines) {
    for (const line of bill.lines ?? []) {
      const itemId = String(line.itemId ?? "");
      const qty = num(line.qty);
      if (!itemId || !totals.rows.some((r) => r.id === itemId)) {
        /* NOT ON THE ORDER AT ALL. The supplier has added something, or
           the line was matched to the wrong order line when it was
           filed. Either way nobody agreed to buy it. */
        findings.push({
          kind: "not-ordered",
          desc: line.desc || "(no description)",
          what: `${bill.invoiceNo || "A bill"} charges for "${line.desc || "something"}", which is not on this order.`,
        });
        continue;
      }
      billedQty.set(itemId, (billedQty.get(itemId) ?? 0) + qty);
      const rates = billedRates.get(itemId) ?? [];
      if (num(line.rate) > 0) rates.push(num(line.rate));
      billedRates.set(itemId, rates);
    }
  }

  for (const row of totals.rows) {
    const billed = billedQty.get(row.id);
    if (billed === undefined) continue;

    const ordered = num(row.qty);
    const received = receipts.lines.find((l) => l.item.id === row.id)?.received ?? 0;
    const desc = String(row.desc ?? "");

    if (ordered > 0 && billed > ordered + PAISA) {
      findings.push({
        kind: "over-ordered",
        itemId: row.id,
        desc,
        what: `${desc}: billed for ${billed}, ordered ${ordered}.`,
      });
    }

    if (billed > received + PAISA) {
      /* SEPARATE FROM THE ABOVE, and both can be true. Billed within
         the order but ahead of delivery is the commonest of the two and
         the one a part shipment explains; billed beyond the order never
         is. */
      findings.push({
        kind: "ahead-of-delivery",
        itemId: row.id,
        desc,
        what: received > 0
          ? `${desc}: billed for ${billed}, only ${received} booked in.`
          : `${desc}: billed for ${billed}, none booked in yet.`,
      });
    }

    /* The agreed price: the order's rate after its own discount. */
    const agreed = ordered > 0 ? round2(row.taxable / ordered) : 0;
    for (const rate of new Set(billedRates.get(row.id) ?? [])) {
      if (agreed > 0 && Math.abs(rate - agreed) > agreed * RATE_TOLERANCE + PAISA) {
        findings.push({
          kind: "rate-differs",
          itemId: row.id,
          desc,
          what: `${desc}: billed at ${format(round2(rate), currency)}, ordered at ${format(agreed, currency)}.`,
        });
      }
    }
  }

  return { findings, unchecked, checked: true };
}
