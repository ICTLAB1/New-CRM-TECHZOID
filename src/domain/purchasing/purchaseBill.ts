/**
 * The vendor's invoice, against the purchase order it answers.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * "कुछ भी बाय करने के लिए परचेज ऑर्डर प्लेस करना होगा. उस परचेज ऑर्डर के
 * अगेंस्ट जो भी इनवॉइस आएगा वो हमें अपलोड करना है परचेज सेक्शन में, जिससे
 * वो परचेज अपडेट हो जाए प्लस उसकी PDF अपलोड हो जाए, ताकि मेरा अकाउंटेंट उस
 * PDF को डाउनलोड कर सके और इनवॉइस अपने सिस्टम में एंट्री कर सके."
 *
 * Nothing is bought without a purchase order; the bill that arrives
 * against it is uploaded here, with the figures the accountant will key
 * into Tally and the PDF they will file.
 *
 * ── EVERY BILL BELONGS TO AN ORDER ───────────────────────────────────
 *
 * `poId` is required. That is the business rule, and it is also what
 * makes the question "what have we been billed against this order?"
 * answerable at all. The database says the same — see 083.
 *
 * ── THE FIGURES ARE CHECKED, NOT TRUSTED ─────────────────────────────
 *
 * Taxable value plus the tax heads should equal the total. When they do
 * not, this SAYS SO and still lets the bill be filed: vendors do print
 * invoices that do not foot, and a CRM that refuses them leaves the
 * accountant with a bill they cannot record anywhere.
 *
 * ── AND ONLY ONE OF THE TWO SHAPES ───────────────────────────────────
 *
 * A supply is either intra-State (CGST + SGST) or inter-State (IGST).
 * Both on one invoice is a typo every time, and it is the typo that
 * makes a GSTR-2B reconciliation fail months later.
 */

export interface PurchasePayment {
  id: string;
  date: string;
  amount: number;
  method: string;
  reference: string;
}

export type PurchaseBillStatus = "open" | "paid" | "disputed" | "cancelled";

/**
 * One line of the supplier's own invoice.
 *
 * ── OPTIONAL, AND THAT IS NOT A HEDGE ────────────────────────────────
 *
 * A bill filed with no lines is still a bill: the figures are what the
 * accountant keys into Tally, and insisting on lines would mean a real
 * invoice sitting on a desk cannot be recorded until somebody has time
 * to type it out. Lines are what make a LINE-LEVEL match possible, and
 * the match says plainly which bills it could not check.
 *
 * `itemId` points at the purchase order's own line. Absent means the
 * supplier billed something that is not on the order — which is a
 * finding, not an error to swallow.
 */
export interface BillLine {
  id: string;
  /** The purchase order's LineItem id this answers, when it answers one. */
  itemId?: string;
  desc: string;
  qty: number | string;
  /** Per unit, as the supplier printed it, before tax. */
  rate: number | string;
  gst?: number | string;
  hsn?: string;
}

export interface PurchaseBill {
  id: string;
  ownerId: string;
  companyId: string | null;

  /** The purchase order this answers. Never empty on a new bill. */
  poId: string;
  /** Its number, kept so the bill reads correctly if the order goes. */
  poNumber: string;

  vendorId: string | null;
  vendorName: string;
  vendorGstin: string;

  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;

  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  currency: string;

  amountPaid: number;
  status: PurchaseBillStatus;

  payments: PurchasePayment[];
  /** The supplier's own lines, when they were captured. See BillLine. */
  lines?: BillLine[];
  notes: string;
  /** Cess, rounding, place of supply, reverse charge. */
  extra?: Record<string, unknown>;

  createdAt: string;
  updatedAt: string;
}

const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/** Paise, so a comparison is never defeated by floating point. */
const PAISA = 0.005;

export const paidOf = (payments: readonly PurchasePayment[]): number =>
  money(payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));

/** Tax under all heads. */
export const taxOf = (b: Pick<PurchaseBill, "cgst" | "sgst" | "igst">): number =>
  money(money(b.cgst) + money(b.sgst) + money(b.igst));

/** What the figures add up to, as against what the vendor printed. */
export const computedTotal = (b: Pick<PurchaseBill, "taxableValue" | "cgst" | "sgst" | "igst">): number =>
  money(money(b.taxableValue) + taxOf(b));

/** What is still owed to the vendor. Never below nil. */
export const outstandingOf = (b: Pick<PurchaseBill, "total" | "payments">): number =>
  Math.max(0, money(money(b.total) - paidOf(b.payments ?? [])));

/**
 * Settled, part paid, or owed in full — worked out, never stored.
 *
 * A bill marked paid whose payments do not add up is a bill somebody
 * will chase or pay twice, so the status follows the money. A bill
 * DISPUTED or CANCELLED keeps that status: those are decisions a person
 * made, not arithmetic.
 */
export function statusAfterPayments(
  status: PurchaseBillStatus,
  total: number,
  paidNow: number,
): PurchaseBillStatus {
  if (status === "disputed" || status === "cancelled") return status;
  return paidNow >= money(total) - PAISA ? "paid" : "open";
}

/**
 * What stops this bill being filed, or null.
 *
 * Required, because without them the record is of no use to the person
 * it is for: no purchase order, no vendor, no number, no date, no money.
 */
export function billProblem(b: Partial<PurchaseBill>): string | null {
  if (!String(b.poId ?? "").trim()) {
    return "Choose the purchase order this invoice is against. Nothing is bought without one.";
  }
  if (!String(b.vendorName ?? "").trim()) return "Enter the vendor's name.";
  if (!String(b.invoiceNo ?? "").trim()) return "Enter the vendor's invoice number.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.invoiceDate ?? ""))) return "Enter the invoice date.";
  if (money(b.total) <= 0) return "Enter the invoice total.";
  if (money(b.taxableValue) > money(b.total) + PAISA) {
    return "The taxable value is more than the invoice total.";
  }
  if (money(b.cgst) > 0 && money(b.igst) > 0) {
    return "An invoice carries CGST and SGST, or IGST — not both.";
  }
  return null;
}

/**
 * Something worth saying about the figures, or null.
 *
 * A WARNING, NOT A REFUSAL, for anything that is merely unusual: the
 * vendor printed what they printed, and the accountant has to be able to
 * record it either way.
 */
export function billWarning(b: Partial<PurchaseBill>): string | null {
  const stated = money(b.total);
  if (stated <= 0) return null;

  const worked = computedTotal({
    taxableValue: money(b.taxableValue), cgst: money(b.cgst), sgst: money(b.sgst), igst: money(b.igst),
  });
  if (money(b.taxableValue) > 0 && Math.abs(worked - stated) > PAISA) {
    return `Taxable value plus tax comes to ${worked.toFixed(2)}, and the invoice says ${stated.toFixed(2)}. Check the figures before the accountant keys them in.`;
  }

  /* CGST and SGST are two halves of one rate and are equal on every
     ordinary invoice. Unequal is nearly always a transposed digit. */
  if (money(b.cgst) > 0 && money(b.sgst) > 0 && Math.abs(money(b.cgst) - money(b.sgst)) > PAISA) {
    return "CGST and SGST differ. On an intra-State supply they are two halves of one rate.";
  }

  if (money(b.taxableValue) > 0 && taxOf({
    cgst: money(b.cgst), sgst: money(b.sgst), igst: money(b.igst),
  }) === 0) {
    /* Real — exempt and nil-rated supplies exist — and worth a glance,
       because the commonest cause is a tax box left empty. */
    return "No tax on this invoice. Correct for an exempt or nil-rated supply; otherwise a box has been missed.";
  }

  return null;
}

/** "CGST + SGST" or "IGST", for showing what shape the invoice is. */
export function taxShape(b: Pick<PurchaseBill, "cgst" | "sgst" | "igst">): string {
  if (money(b.igst) > 0) return "IGST";
  if (money(b.cgst) > 0 || money(b.sgst) > 0) return "CGST + SGST";
  return "no tax";
}

/* ── what an order has been billed ─────────────────────────────────── */

export interface BilledSummary {
  /** Every bill against this order, in the order given. */
  bills: PurchaseBill[];
  /** What they come to, cancelled ones left out. */
  billed: number;
  /** What is still owed on them. */
  outstanding: number;
  currency: string;
}

/**
 * What one purchase order has been billed so far.
 *
 * A CANCELLED BILL IS NOT BILLED. It is kept so its number stays
 * accounted for, and counting it would overstate what this order has
 * cost.
 */
export function billedOnOrder(poId: string, bills: readonly PurchaseBill[]): BilledSummary {
  const mine = bills.filter((b) => b.poId === poId);
  const live = mine.filter((b) => b.status !== "cancelled");
  return {
    bills: mine,
    billed: money(live.reduce((sum, b) => sum + money(b.total), 0)),
    outstanding: money(live.reduce((sum, b) => sum + outstandingOf(b), 0)),
    currency: live[0]?.currency || mine[0]?.currency || "INR",
  };
}

/**
 * Billed for more than the order was for, or null.
 *
 * SAID, NOT STOPPED. Prices move between order and supply, freight gets
 * added, a part shipment is billed with its own freight. What matters is
 * that nobody pays a 12 lakh bill against a 1.2 lakh order without
 * seeing it.
 */
export function overBilledWarning(
  orderValue: number,
  summary: BilledSummary,
  format: (n: number, currency: string) => string,
): string | null {
  const ordered = money(orderValue);
  if (ordered <= 0) return null;
  /* A little over is ordinary — freight, a rounding difference, a rate
     that moved. Worth saying only when it is a real gap. */
  if (summary.billed <= ordered * 1.05 + PAISA) return null;
  return `Billed ${format(summary.billed, summary.currency)} against an order for ${format(ordered, summary.currency)}.`;
}

/* ── what is owed to whom ──────────────────────────────────────────── */

export interface VendorPayable {
  vendorName: string;
  bills: number;
  outstanding: number;
  currency: string;
  /** The oldest unpaid invoice date, so the worst one is findable. */
  oldest: string;
}

/**
 * What this company owes each vendor.
 *
 * MIXED CURRENCIES ARE NOT ADDED. The same rule the customer statement
 * follows: a total across currencies is a wrong number, and a wrong
 * number in a payables list is one somebody pays from.
 */
export function payablesByVendor(bills: readonly PurchaseBill[]): VendorPayable[] {
  const out = new Map<string, VendorPayable>();
  for (const b of bills) {
    if (b.status === "cancelled") continue;
    const owed = outstandingOf(b);
    if (owed <= 0) continue;
    const key = `${b.vendorName.trim().toLowerCase()}|${b.currency}`;
    const row = out.get(key);
    if (row) {
      row.bills += 1;
      row.outstanding = money(row.outstanding + owed);
      if (b.invoiceDate && (!row.oldest || b.invoiceDate < row.oldest)) row.oldest = b.invoiceDate;
    } else {
      out.set(key, {
        vendorName: b.vendorName.trim(),
        bills: 1,
        outstanding: owed,
        currency: b.currency,
        oldest: b.invoiceDate,
      });
    }
  }
  return [...out.values()].sort((a, b) => b.outstanding - a.outstanding);
}
