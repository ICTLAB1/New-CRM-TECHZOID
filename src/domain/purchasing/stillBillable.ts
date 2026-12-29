/**
 * Which purchase orders are still worth offering to file an invoice
 * against.
 *
 * ── WHY A SETTLED ORDER KEPT COMING BACK ─────────────────────────────
 *
 * REPORTED: "once a PO is settled with invoice it must not show in the
 * list to file an invoice."
 *
 * The picker filtered on the order's STATUS — cancelled, draft — which
 * says whether an order was ever billable, not whether it still is.
 * Nothing looked at the invoices already filed against it, so an order
 * that had been fully invoiced sat in the list for ever, beside the ones
 * actually waiting, and the only way to tell them apart was to remember.
 *
 * ── WHEN THE ORDER'S VALUE IS NOT KNOWN ──────────────────────────────
 *
 * In practice many orders here carry no total at all — the picker shows
 * "—" in the Value column — so "billed as much as it is worth" cannot be
 * the whole rule or it would never fire for them.
 *
 * So there are two rules, and which applies depends on what is known:
 *
 *   · value known  → billed to the value, or past it, is done.
 *   · value unknown → any invoice filed against it counts as done,
 *     because there is nothing to compare against and an order with an
 *     invoice on it is what somebody means by settled.
 *
 * The second is a judgement, and it can be wrong: an order billed in
 * two parts, with no value recorded, disappears after the first. That is
 * why NOTHING DISAPPEARS SILENTLY — `hidden` counts what was taken out,
 * so the picker can say so and offer them, rather than leaving somebody
 * to wonder where an order went.
 */

export interface BillableOrder {
  id: string;
  grand?: number;
  status?: string;
}

export interface FiledBill {
  poId: string;
  total?: number;
}

/** Orders nobody should be billing against, whatever has been filed.
 *  A cancelled order is not a commitment, and a draft was never sent. */
export const BILLABLE_OUT = new Set(["cancelled", "canceled", "draft", "void", "rejected"]);

/** Within a rupee: a scanned total reads round-off differently. */
const COVERED = (billed: number, value: number) => billed >= value - 1;

export interface BillableSplit<T> {
  /** Still waiting for an invoice. */
  open: T[];
  /** Fully invoiced already — kept, so they can be offered deliberately. */
  done: T[];
}

export function splitBillable<T extends BillableOrder>(
  orders: readonly T[],
  bills: readonly FiledBill[],
): BillableSplit<T> {
  const billedOn = new Map<string, number>();
  for (const b of bills) {
    const key = String(b.poId ?? "");
    if (!key) continue;
    billedOn.set(key, (billedOn.get(key) ?? 0) + (Number(b.total) || 0));
  }
  /* COUNTED SEPARATELY FROM THE SUM. A bill filed with no total on it
     still means this order has been invoiced, and adding zero would
     leave it looking untouched. */
  const countOn = new Map<string, number>();
  for (const b of bills) {
    const key = String(b.poId ?? "");
    if (!key) continue;
    countOn.set(key, (countOn.get(key) ?? 0) + 1);
  }

  const open: T[] = [];
  const done: T[] = [];

  for (const o of orders) {
    if (BILLABLE_OUT.has(String(o.status ?? "").toLowerCase())) continue;

    const count = countOn.get(o.id) ?? 0;
    if (count === 0) { open.push(o); continue; }

    const value = Number(o.grand) || 0;
    const billed = billedOn.get(o.id) ?? 0;
    /* Value known: settled when it has been billed to that value.
       Value unknown: an invoice on it is as much as we can know. */
    if (value > 0 ? COVERED(billed, value) : true) done.push(o);
    else open.push(o);
  }

  return { open, done };
}
