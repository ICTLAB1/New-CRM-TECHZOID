import { getDb, hasBackend } from "./backend";
import {
  paidOf, statusAfterPayments,
  type BillLine, type PurchaseBill, type PurchasePayment, type PurchaseBillStatus,
} from "../domain/purchasing/purchaseBill";

/**
 * The vendor's invoices, stored.
 *
 * ONE INVOICE PER VENDOR, ONCE. There is a unique index on the company,
 * the vendor's name and the invoice number — see supabase/083 — because
 * entering the same bill twice is how a company pays it twice. The
 * duplicate comes back as a readable error rather than a second row.
 *
 * NOTHING IS DELETED FROM HERE by an ordinary user. A bill entered in
 * error is CANCELLED, which keeps it on the record; the database's
 * delete policy is privileged-only for the same reason.
 *
 * `amountPaid` IS WRITTEN FROM THE PAYMENTS, never from a caller. Two
 * places that can disagree about what has been paid is one place too
 * many — the list of payment events is the truth, and the column exists
 * only so a payables total does not have to unpack JSON for every row.
 */

const str = (v: unknown): string => String(v ?? "");
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const day = (v: unknown): string => str(v).slice(0, 10);

interface Row {
  id: string;
  owner_id: string;
  company_id: string | null;
  po_id: string | null;
  po_number: string;
  vendor_id: string | null;
  vendor_name: string;
  vendor_gstin: string;
  invoice_no: string;
  invoice_date: string;
  due_date: string | null;
  taxable_value: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  currency: string;
  amount_paid: number;
  status: string;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

const STATUSES = new Set<PurchaseBillStatus>(["open", "paid", "disputed", "cancelled"]);

function toBill(r: Record<string, unknown>): PurchaseBill {
  const row = r as unknown as Row;
  const data = (row.data ?? {}) as Record<string, unknown>;
  /* The named fields come off; everything else is carried through
     untouched, so a save here never drops what another writer put
     there. The receivable side learned this the hard way. */
  const { payments, notes, lines, ...extra } = data as {
    payments?: PurchasePayment[]; notes?: string; lines?: BillLine[];
  } & Record<string, unknown>;

  const status = str(row.status) as PurchaseBillStatus;
  return {
    id: str(row.id),
    ownerId: str(row.owner_id),
    companyId: row.company_id ? str(row.company_id) : null,
    poId: row.po_id ? str(row.po_id) : "",
    poNumber: str(row.po_number),
    vendorId: row.vendor_id ? str(row.vendor_id) : null,
    vendorName: str(row.vendor_name),
    vendorGstin: str(row.vendor_gstin),
    invoiceNo: str(row.invoice_no),
    invoiceDate: day(row.invoice_date),
    dueDate: row.due_date ? day(row.due_date) : "",
    taxableValue: num(row.taxable_value),
    cgst: num(row.cgst),
    sgst: num(row.sgst),
    igst: num(row.igst),
    total: num(row.total),
    currency: str(row.currency) || "INR",
    amountPaid: num(row.amount_paid),
    status: STATUSES.has(status) ? status : "open",
    payments: Array.isArray(payments) ? payments : [],
    /* Absent on every bill filed before lines were captured, and on any
       filed without them since. The match reads that as "cannot check
       this one", never as "nothing was billed". */
    lines: Array.isArray(lines) ? lines : undefined,
    notes: str(notes),
    extra,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function toRow(b: PurchaseBill): Record<string, unknown> {
  const paid = paidOf(b.payments ?? []);
  return {
    id: b.id,
    owner_id: b.ownerId,
    ...(b.companyId ? { company_id: b.companyId } : {}),
    /* EMPTY BECOMES NULL, not the string "". The column is a foreign key
       and "" is not an id. */
    po_id: b.poId.trim() || null,
    po_number: b.poNumber.trim(),
    vendor_id: b.vendorId || null,
    vendor_name: b.vendorName.trim(),
    vendor_gstin: b.vendorGstin.trim().toUpperCase(),
    invoice_no: b.invoiceNo.trim(),
    invoice_date: b.invoiceDate,
    due_date: b.dueDate || null,
    taxable_value: b.taxableValue,
    cgst: b.cgst,
    sgst: b.sgst,
    igst: b.igst,
    total: b.total,
    currency: b.currency,
    amount_paid: paid,
    status: statusAfterPayments(b.status, b.total, paid),
    /* The unknown keys FIRST, so the fields this file owns always win. */
    data: {
      ...(b.extra ?? {}),
      payments: b.payments,
      notes: b.notes,
      /* Only when there are some: writing `lines: undefined` would put a
         null in the blob and make "never captured" indistinguishable
         from "captured as empty". */
      ...(b.lines?.length ? { lines: b.lines } : {}),
    },
    updated_at: new Date().toISOString(),
  };
}

/** The storage contract, exported so it can be tested without a database. */
export const billFromRow = (r: Record<string, unknown>): PurchaseBill => toBill(r);
export const billToRow = (b: PurchaseBill): Record<string, unknown> => toRow(b);

/** The demo workspace's own, so a preview shows the feature working. */
let demo: PurchaseBill[] | null = null;

export const purchaseBillsAvailable = (): boolean => hasBackend();

export function blankPurchaseBill(opts: {
  ownerId: string;
  companyId: string | null;
  poId: string;
  poNumber: string;
  vendorName?: string;
  vendorGstin?: string;
  currency?: string;
  today?: string;
}): PurchaseBill {
  return {
    id: `pb-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`,
    ownerId: opts.ownerId,
    companyId: opts.companyId,
    poId: opts.poId,
    poNumber: opts.poNumber,
    vendorId: null,
    vendorName: opts.vendorName ?? "",
    vendorGstin: opts.vendorGstin ?? "",
    invoiceNo: "",
    invoiceDate: opts.today ?? new Date().toISOString().slice(0, 10),
    dueDate: "",
    taxableValue: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    total: 0,
    currency: opts.currency ?? "INR",
    amountPaid: 0,
    status: "open",
    payments: [],
    notes: "",
    extra: {},
    createdAt: "",
    updatedAt: "",
  };
}

/** Every vendor invoice in the company, newest first. */
export async function listPurchaseBills(companyId: string | null): Promise<PurchaseBill[]> {
  if (!hasBackend()) return (demo ?? []).map((b) => ({ ...b }));
  let q = getDb().from("purchase_bills").select("*")
    .order("invoice_date", { ascending: false })
    .limit(2000);
  if (companyId) q = q.eq("company_id", companyId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toBill);
}

/** The bills against one purchase order. */
export async function billsForOrder(poId: string): Promise<PurchaseBill[]> {
  if (!poId) return [];
  if (!hasBackend()) return (demo ?? []).filter((b) => b.poId === poId).map((b) => ({ ...b }));
  const { data, error } = await getDb().from("purchase_bills").select("*")
    .eq("po_id", poId)
    .order("invoice_date", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(toBill);
}

export async function savePurchaseBill(bill: PurchaseBill): Promise<PurchaseBill> {
  const paid = paidOf(bill.payments ?? []);
  const next: PurchaseBill = {
    ...bill,
    amountPaid: paid,
    status: statusAfterPayments(bill.status, bill.total, paid),
    updatedAt: new Date().toISOString(),
  };

  if (!hasBackend()) {
    demo ??= [];
    const i = demo.findIndex((b) => b.id === next.id);
    if (i >= 0) demo[i] = next; else demo.push(next);
    return next;
  }

  const { data, error } = await getDb().from("purchase_bills").upsert(toRow(next)).select("*");
  if (error) {
    /* The one error worth translating: the unique index did its job, and
       a bill entered twice is a bill paid twice. */
    if (/duplicate key|unique/i.test(error.message)) {
      throw new Error(
        `${next.vendorName} invoice ${next.invoiceNo} is already on file. Open the existing one rather than entering it again.`,
      );
    }
    throw new Error(error.message);
  }
  const row = (data as Record<string, unknown>[] | null)?.[0];
  return row ? toBill(row) : next;
}

/** Record money paid out against one bill. */
export async function payPurchaseBill(bill: PurchaseBill, payment: PurchasePayment): Promise<PurchaseBill> {
  return savePurchaseBill({ ...bill, payments: [...(bill.payments ?? []), payment] });
}

/**
 * Cancel one.
 *
 * NOT A DELETE. A bill entered in error stays on the record with its
 * number accounted for — the database's delete is privileged-only for
 * the same reason.
 */
export async function cancelPurchaseBill(bill: PurchaseBill): Promise<PurchaseBill> {
  return savePurchaseBill({ ...bill, status: "cancelled" });
}

/**
 * Delete one outright, leaving nothing behind.
 *
 * ASKED FOR: "No delete options anywhere either", then "admin only can
 * delete". Until now there was no delete call on this table at all —
 * the row-level policy allowed one, but nothing in the CRM could ask
 * for it, so a bill filed against the wrong order could only be
 * cancelled and left sitting in the list.
 *
 * CANCEL REMAINS THE ORDINARY ROUTE, and the screen says so. This is
 * for the row that should never have existed: a test entry, or a
 * duplicate filed twice. After it there is nothing left to explain the
 * gap, which is exactly why 085_admin_only_deletes narrows it to an
 * Admin.
 *
 * THE DATABASE IS THE GUARD, not this function. Row-level security
 * refuses a delete from anyone else whatever the browser believes, so
 * the role is not re-checked here — a second check in the client would
 * read as the real one and invite somebody to relax it.
 */
export async function deletePurchaseBill(bill: PurchaseBill): Promise<void> {
  if (!bill?.id) return;
  if (!hasBackend()) {
    /* The demo list is the whole store when there is no backend. */
    const at = (demo ?? []).findIndex((b) => b.id === bill.id);
    if (at >= 0) (demo ?? []).splice(at, 1);
    return;
  }
  const { error } = await getDb().from("purchase_bills").delete().eq("id", bill.id);
  /* RLS reports a refusal as zero rows rather than an error, so a
     caller that wants certainty re-reads the list. What must not happen
     is a silent success message over a failed delete. */
  if (error) throw new Error(error.message);
}
