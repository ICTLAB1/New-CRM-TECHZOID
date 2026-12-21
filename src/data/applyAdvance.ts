import { applyAdvance as planApplication, refundable } from "../domain/receipts/refund";
import { statusAfterPayments } from "../domain/paymentTracker/schedule";
import { getBill, saveBill, type PaymentBill } from "./paymentTracker";
import { markAdjusted } from "./receiptVouchers";
import type { ReceiptVoucher } from "../domain/receipts/voucher";

/**
 * Setting an advance against an invoice — the one way it is done.
 *
 * ── WHY THIS IS A MODULE AND NOT A SECOND COPY ───────────────────────
 *
 * This was only possible from inside the Payment Tracker's bill editor:
 * find the bill, open it, tick "payment already received", choose the
 * advance. From the customer's own account panel — the one screen that
 * shows the advance and the invoice side by side — there was no way to
 * join them at all. Reported: a ₹2,21,250 invoice shown as outstanding
 * on an account holding exactly ₹2,21,250 of that customer's money.
 *
 * Adding a second button that repeated the editor's steps would be two
 * ways of doing one thing, which is how two screens end up disagreeing
 * about money — exactly the bug that was just reported. So the steps
 * live here and both screens call this.
 *
 * ── THE ORDER MATTERS ────────────────────────────────────────────────
 *
 * The bill is saved first and the voucher marked second. If the second
 * write fails, the customer is credited and the advance still looks
 * available — visible on the account and fixable. The other way round
 * loses the money: an advance marked used against a bill that never
 * recorded it.
 */

export interface Applied {
  bill: PaymentBill;
  voucher: ReceiptVoucher;
  /** What was actually used, which may be less than was available. */
  used: number;
  /** Set when the credit landed but the voucher could not be marked. */
  warning?: string;
}

/**
 * The least a bill has to say about itself for these two to judge it.
 *
 * Structural rather than PaymentBill, so the customer's account panel
 * can ask the same questions of the rows it already has without
 * re-reading every bill in full just to grey out a radio button.
 */
export interface BillLike {
  amount?: number | string;
  currency?: string;
  status?: string;
  payments?: { amount?: number | string }[];
}

/** Why this advance cannot go against this bill, or "" when it can. */
export function whyNot(advance: ReceiptVoucher, bill: BillLike): string {
  if (refundable(advance) <= 0) return "There is nothing left on this advance.";
  if (advance.state === "cancelled") return "This advance was cancelled.";
  /* A bill given up on is not chased, and crediting it would quietly
     turn a write-off back into revenue. */
  if (bill.status === "written_off") return "That invoice was written off.";
  /* ₹100 of a dollar advance is not ₹100. Converting needs a rate and a
     decision about WHICH rate, and getting it wrong produces a figure
     that looks authoritative and is not — the same reason nothing else
     in this CRM adds two currencies. */
  const a = String(advance.currency || "INR").toUpperCase();
  const b = String(bill.currency || "INR").toUpperCase();
  if (a !== b) return `The advance is in ${a} and the invoice is in ${b}.`;
  if (owedOn(bill) <= 0) return "That invoice is already settled.";
  return "";
}

/** What is still owed on a bill, from the payments actually on it. */
export function owedOn(bill: BillLike): number {
  const paid = (bill.payments ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  return Math.max(0, Math.round(((Number(bill.amount) || 0) - paid) * 100) / 100);
}

export async function applyAdvanceToBill(
  advance: ReceiptVoucher,
  billId: string,
): Promise<Applied> {
  /* READ THE BILL AGAIN HERE, rather than trusting what the screen was
     showing. A colleague may have recorded a payment on it while this
     dialog sat open, and applying the advance against a stale balance
     is how a bill ends up overpaid. */
  const bill = await getBill(billId);
  if (!bill) throw new Error("That invoice no longer exists.");

  const refusal = whyNot(advance, bill);
  if (refusal) throw new Error(refusal);

  const plan = planApplication({ against: advance, owed: owedOn(bill), on: bill.invoiceDate });
  if (!plan) throw new Error("There is nothing to apply.");

  const withPayment: PaymentBill = {
    ...bill,
    payments: [...(bill.payments ?? []), plan.payment],
  };
  const next: PaymentBill = {
    ...withPayment,
    status: statusAfterPayments(
      withPayment.status,
      withPayment.amount,
      (withPayment.payments ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
    ),
  };

  const saved = await saveBill(next);

  const marked: ReceiptVoucher = { ...advance, adjusted: plan.adjusted, state: plan.state };
  try {
    await markAdjusted(advance.id, plan.adjusted, plan.state);
    return { bill: saved, voucher: marked, used: plan.payment.amount };
  } catch {
    return {
      bill: saved,
      voucher: marked,
      used: plan.payment.amount,
      warning: "The invoice was credited, but the advance could not be marked used. Check the account.",
    };
  }
}
