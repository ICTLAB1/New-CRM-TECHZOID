import { getDb, hasBackend } from "./backend";
import { blankVoucher, type ReceiptVoucher, type SupplyKind, type VoucherState } from "../domain/receipts/voucher";
import { stateAfterRefund, type RefundVoucher } from "../domain/receipts/refund";

/**
 * Receipt vouchers, stored.
 *
 * THE SERIAL IS THE DATABASE'S TO REFUSE. There is a unique index on
 * (company_id, number) — see supabase/081 — so two people recording an
 * advance in the same minute cannot both take the same number. The
 * browser suggests the next one; the database is what makes it true, and
 * a duplicate comes back as an error rather than a second voucher.
 *
 * NOTHING IS DELETED FROM HERE. A voucher raised in error is cancelled,
 * which keeps its serial spent — a gap in a consecutive series is the
 * thing an auditor asks about.
 */

const str = (v: unknown): string => String(v ?? "");
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

interface Row {
  id: string;
  owner_id: string;
  company_id: string | null;
  customer_id: string | null;
  customer_name: string;
  number: string;
  received_on: string;
  amount: number;
  currency: string;
  state: string;
  adjusted: number;
  data: Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string;
}

/** Exported for the round-trip test: the link lives in a jsonb
 *  blob, which is exactly where a field goes missing unnoticed. */
export function toVoucher(r: Record<string, unknown>): ReceiptVoucher {
  const row = r as unknown as Row;
  const d = (row.data ?? {}) as Record<string, unknown>;
  return {
    id: str(row.id),
    ownerId: str(row.owner_id),
    companyId: row.company_id ?? null,
    customerId: row.customer_id ?? null,
    customerName: str(row.customer_name),
    number: str(row.number),
    receivedOn: str(row.received_on).slice(0, 10),
    amount: num(row.amount),
    currency: str(row.currency) || "INR",
    state: (str(row.state) || "issued") as VoucherState,
    adjusted: num(row.adjusted),
    refunded: num(d.refunded),
    refundNumber: str(d.refundNumber),
    refundedOn: str(d.refundedOn),
    method: str(d.method),
    reference: str(d.reference),
    description: str(d.description),
    /* Read back only when it has both halves: a link with no id points
       at nothing, and one with no number cannot be printed. */
    against: d.against && typeof d.against === "object"
      && str((d.against as Record<string, unknown>).id)
      ? {
        kind: str((d.against as Record<string, unknown>).kind) === "invoice" ? "invoice" : "proforma",
        id: str((d.against as Record<string, unknown>).id),
        number: str((d.against as Record<string, unknown>).number),
        date: str((d.against as Record<string, unknown>).date).slice(0, 10),
      }
      : null,
    supply: (str(d.supply) || "unknown") as SupplyKind,
    /* null means "not determinable", which is a real answer and not the
       same as nought. Number(null) is 0, so the absent case is ruled out
       before the value is looked at. */
    taxRate: d.taxRate === null || d.taxRate === undefined ? null : num(d.taxRate),
    placeOfSupply: str(d.placeOfSupply),
    sellerState: str(d.sellerState),
    reverseCharge: d.reverseCharge === true,
    amountIsInclusive: d.amountIsInclusive !== false,
    notes: str(d.notes),
    createdAt: Date.parse(str(row.created_at)) || Date.now(),
    updatedAt: Date.parse(str(row.updated_at)) || Date.now(),
  };
}

export function toRow(v: ReceiptVoucher): Record<string, unknown> {
  return {
    id: v.id,
    owner_id: v.ownerId,
    company_id: v.companyId,
    customer_id: v.customerId,
    customer_name: v.customerName,
    number: v.number,
    received_on: v.receivedOn,
    amount: v.amount,
    currency: v.currency,
    state: v.state,
    adjusted: v.adjusted,
    data: {
      method: v.method,
      reference: v.reference,
      description: v.description,
      supply: v.supply,
      taxRate: v.taxRate,
      placeOfSupply: v.placeOfSupply,
      sellerState: v.sellerState,
      reverseCharge: v.reverseCharge,
      amountIsInclusive: v.amountIsInclusive,
      /* Null rather than absent when nothing is linked, so "never
         linked" and "linked to nothing" cannot be told apart later and
         read as different things. */
      against: v.against ?? null,
      refunded: v.refunded ?? 0,
      refundNumber: v.refundNumber ?? "",
      refundedOn: v.refundedOn ?? "",
      notes: v.notes,
    },
    updated_at: new Date().toISOString(),
  };
}

/** The demo workspace's own, so a preview can show the feature working. */
let demo: ReceiptVoucher[] | null = null;

export function vouchersAvailable(): boolean {
  return hasBackend();
}

export async function listVouchers(customerId: string): Promise<ReceiptVoucher[]> {
  if (!customerId) return [];
  if (!hasBackend()) return (demo ?? []).filter((v) => v.customerId === customerId).map((v) => ({ ...v }));
  const { data, error } = await getDb()
    .from("receipt_vouchers").select("*")
    .eq("customer_id", customerId)
    .eq("kind", "receipt")
    .order("received_on", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toVoucher);
}

/**
 * Receipts for a whole list of customers, for a screen that shows many
 * customers' documents at once.
 *
 * ONE READ FOR THE SCREEN, NOT ONE PER DOCUMENT. The proformas list
 * can hold a few hundred rows across as many customers; asking per
 * document would be a few hundred round trips to decide a line of
 * text. Chunked at 200 ids because a URL has a length and an `in`
 * clause is spelled out in it — the same rule payment_reminders
 * follows.
 *
 * Returns nothing for an empty list rather than everything. What
 * actually guarantees that is the loop bound, which runs no query at
 * all for no ids; the early return below only saves the work of
 * getting there. Both are kept, because the hazard they avoid — an
 * `in` clause with no ids becoming no clause at all, and so a
 * whole-table read — is worth being obvious about.
 */
export async function vouchersForCustomers(ids: readonly string[]): Promise<ReceiptVoucher[]> {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length === 0) return [];
  if (!hasBackend()) {
    return (demo ?? [])
      .filter((v) => v.customerId && wanted.includes(v.customerId))
      .map((v) => ({ ...v }));
  }

  const out: ReceiptVoucher[] = [];
  for (let i = 0; i < wanted.length; i += 200) {
    const { data, error } = await getDb()
      .from("receipt_vouchers").select("*")
      .in("customer_id", wanted.slice(i, i + 200))
      .eq("kind", "receipt")
      .order("received_on", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as Record<string, unknown>[]).map(toVoucher));
  }
  return out;
}

/**
 * The serials already spent this financial year, so the next one can be
 * suggested.
 *
 * SUGGESTED, NOT ALLOCATED. The number is only really taken when the row
 * lands, and the unique index is what decides that. Reading the highest
 * and adding one is a convenience for whoever is typing; it is not a
 * counter and it does not pretend to be.
 */
export async function spentSerials(companyId: string | null, prefix: string): Promise<string[]> {
  if (!hasBackend()) return (demo ?? []).map((v) => v.number);
  let q = getDb().from("receipt_vouchers").select("number").ilike("number", `${prefix}%`).limit(2000);
  if (companyId) q = q.eq("company_id", companyId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => str(r.number));
}

export async function saveVoucher(v: ReceiptVoucher): Promise<ReceiptVoucher> {
  const next = { ...v, updatedAt: Date.now() };
  if (!hasBackend()) {
    demo ??= [];
    const i = demo.findIndex((x) => x.id === next.id);
    if (i >= 0) demo[i] = next; else demo.push(next);
    return next;
  }
  const { data, error } = await getDb().from("receipt_vouchers").upsert(toRow(next)).select("*");
  if (error) {
    /* The one error worth translating: the unique index did its job. */
    if (/duplicate key|unique/i.test(error.message)) {
      throw new Error(`Receipt voucher ${next.number} already exists. Use the next number in the series.`);
    }
    throw new Error(error.message);
  }
  const row = (data as Record<string, unknown>[] | null)?.[0];
  return row ? toVoucher(row) : next;
}

/**
 * Mark how much of an advance has been set against invoices.
 *
 * ── TWO COLUMNS, NOT THE WHOLE ROW ───────────────────────────────────
 *
 * This went through saveVoucher, which upserts every column from a copy
 * of the voucher read minutes earlier. That is the wrong tool twice
 * over: it rewrites fields nobody meant to touch, so a change somebody
 * else made meanwhile is silently reverted, and it depends on that copy
 * carrying every column the table wants — a quietly missing one is a
 * write that does nothing and reports nothing.
 *
 * REPORTED: an invoice credited by an advance while the advance still
 * read "₹2,21,250 still held", which is what a write that did not land
 * looks like. This touches `adjusted` and `state` and nothing else.
 *
 * It also REPORTS WHETHER IT LANDED. A policy that refuses the update
 * returns no error and no rows, and an allocation nobody was told
 * failed is worse than one that was refused loudly.
 */
export async function markAdjusted(
  id: string,
  adjusted: number,
  state: ReceiptVoucher["state"],
): Promise<void> {
  if (!id) throw new Error("No receipt voucher to mark.");
  if (!hasBackend()) {
    demo = (demo ?? []).map((v) => (v.id === id ? { ...v, adjusted, state } : v));
    return;
  }
  const { data, error } = await getDb()
    .from("receipt_vouchers")
    .update({ adjusted, state, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error) throw new Error(error.message);
  if (!((data as unknown[] | null) ?? []).length) {
    throw new Error("The receipt voucher could not be updated — you may not have permission.");
  }
}

/**
 * Cancel a receipt voucher.
 *
 * A VOUCHER IS NEVER DELETED. It is a tax document with a serial on it,
 * and the serial has to stay spent — the comment on the table says the
 * same, and the delete policy there is privileged-only for the same
 * reason. Cancelling takes it off the statement (buildStatement skips a
 * cancelled advance) while the number it used stays accounted for.
 *
 * The usual reason is the one that was reported: the same money entered
 * twice, once as a payment and once as an advance.
 */
export async function cancelVoucher(id: string): Promise<void> {
  if (!id) throw new Error("No receipt voucher to cancel.");
  if (!hasBackend()) {
    demo = (demo ?? []).map((v) => (v.id === id ? { ...v, state: "cancelled" } : v));
    return;
  }
  const { error } = await getDb()
    .from("receipt_vouchers")
    .update({ state: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/* ── refunds ─────────────────────────────────────────────────────────── */

function refundToRow(r: RefundVoucher): Record<string, unknown> {
  return {
    id: r.id,
    owner_id: r.ownerId,
    company_id: r.companyId,
    customer_id: r.customerId,
    customer_name: r.customerName,
    number: r.number,
    kind: "refund",
    against_id: r.againstId,
    received_on: r.refundedOn,
    amount: r.amount,
    currency: r.currency,
    state: "issued",
    adjusted: 0,
    data: {
      /* RULE 51(e) LIVES ON THE REFUND'S OWN ROW. The reference is the
         number and the date, not a foreign key: a refund voucher has to
         stay a complete document whatever becomes of the row it was
         raised from. */
      againstNumber: r.againstNumber,
      againstDate: r.againstDate,
      description: r.description,
      method: r.method,
      reference: r.reference,
      reason: r.reason,
      reverseCharge: r.reverseCharge,
      notes: r.notes,
    },
    updated_at: new Date().toISOString(),
  };
}

/**
 * Issue a refund voucher, and mark what is left of the receipt.
 *
 * TWO WRITES, AND THE VOUCHER GOES FIRST. If the second fails, the
 * customer's document exists and the receipt says more is outstanding
 * than really is — which is visible on the statement and fixable. The
 * other order would mark an advance refunded with no voucher behind it,
 * and nothing on screen would ever say so.
 */
export async function issueRefund(
  refund: RefundVoucher,
  against: ReceiptVoucher,
): Promise<{ refund: RefundVoucher; receipt: ReceiptVoucher }> {
  const alreadyBack = Math.round((Number(against.refunded) || 0) * 100) / 100;
  const nextReceipt: ReceiptVoucher = {
    ...against,
    refunded: Math.round((alreadyBack + Number(refund.amount || 0)) * 100) / 100,
    refundNumber: refund.number,
    refundedOn: refund.refundedOn,
    state: stateAfterRefund(against, alreadyBack + Number(refund.amount || 0)),
  };

  if (!hasBackend()) {
    demo ??= [];
    demo.push({ ...blankVoucher(refund.ownerId, refund.companyId), ...nextReceipt, id: refund.id });
    const i = demo.findIndex((x) => x.id === against.id);
    if (i >= 0) demo[i] = nextReceipt;
    return { refund, receipt: nextReceipt };
  }

  const { error } = await getDb().from("receipt_vouchers").upsert(refundToRow(refund));
  if (error) {
    if (/duplicate key|unique/i.test(error.message)) {
      throw new Error(`Refund voucher ${refund.number} already exists. Use the next number in the series.`);
    }
    throw new Error(error.message);
  }

  const saved = await saveVoucher(nextReceipt);
  return { refund, receipt: saved };
}

export { blankVoucher };
