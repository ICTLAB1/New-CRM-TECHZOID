import {
  serialProblem, unadjusted, voucherTax, type ReceiptVoucher,
} from "./voucher";

/**
 * The refund voucher: what a customer gets when an advance goes back.
 *
 * ── WHEN ONE IS ISSUED ───────────────────────────────────────────────
 *
 * A receipt voucher was issued for an advance, and then the supply does
 * not happen. Section 31(3)(e) allows a refund voucher where — and the
 * two conditions are both required — NO SUPPLY WAS MADE and NO TAX
 * INVOICE WAS ISSUED against it. Once an invoice has gone out, the money
 * is no longer an unused advance and this is the wrong document: that is
 * a credit note's job, which is a different rule and a different series.
 *
 * ── THE LINK BACK IS THE POINT ───────────────────────────────────────
 *
 * Rule 51(e) requires the "number and date of receipt voucher issued in
 * accordance with the provisions of rule 50". It is the only particular
 * in either rule that points at another document, and it is why a plain
 * "payment returned" email cannot stand in: with no receipt voucher
 * number there is nothing to reference, and the chain from money-in to
 * money-out has a hole in it. So a refund here cannot exist without the
 * receipt it answers.
 *
 * ── WHAT RULE 51 DOES NOT HAVE ───────────────────────────────────────
 *
 * No provisos. The 18%-when-the-rate-is-unknown and the
 * treat-as-inter-State fallbacks belong to Rule 50 and have no
 * counterpart here — which is right, because by now those questions were
 * answered on the receipt voucher. The tax on a refund is the tax that
 * was PAID on the advance, in proportion to what is going back, not a
 * fresh computation.
 */

export interface RefundVoucher {
  id: string;
  ownerId: string;
  companyId: string | null;
  customerId: string | null;
  customerName: string;
  /** This document's own serial, from its own series. */
  number: string;
  refundedOn: string;
  /** Rule 51(e): the receipt voucher this answers. Both are required. */
  againstNumber: string;
  againstDate: string;
  /** The id of that voucher, so the two rows can be joined. */
  againstId: string;
  /** Rule 51(g): the amount of refund made. May be part of the advance. */
  amount: number;
  currency: string;
  /** Rule 51(f): what the refund is in respect of. */
  description: string;
  method: string;
  reference: string;
  /** Why it went back. Ours, not the rule's — but the question everybody
   *  asks of a refund six months later. */
  reason: string;
  reverseCharge: boolean;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

const round = (n: number): number => Math.round(n * 100) / 100;
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * How much of an advance can still be given back.
 *
 * NOT THE WHOLE RECEIPT. Anything already set against an invoice has been
 * used, and anything already refunded has gone. What is left is what can
 * go back, and offering more than that on a form is how a refund voucher
 * ends up claiming to return money the customer has already had.
 */
export function refundable(v: Pick<ReceiptVoucher, "amount" | "adjusted" | "state">): number {
  return unadjusted(v);
}

export function blankRefund(
  ownerId: string,
  companyId: string | null,
  against: ReceiptVoucher,
): RefundVoucher {
  const now = Date.now();
  return {
    id: `rf-${now}-${Math.random().toString(36).slice(2, 8)}`,
    ownerId,
    companyId,
    customerId: against.customerId,
    customerName: against.customerName,
    number: "",
    refundedOn: new Date().toISOString().slice(0, 10),
    againstNumber: against.number,
    againstDate: against.receivedOn,
    againstId: against.id,
    /* Defaults to everything still unused, which is the ordinary case:
       the deal fell through and all of it goes back. */
    amount: refundable(against),
    currency: against.currency,
    description: against.description,
    method: "",
    reference: "",
    reason: "",
    reverseCharge: against.reverseCharge,
    notes: "",
    createdAt: now,
    updatedAt: now,
  };
}

export interface RefundTax {
  /** The part of the refund that is the supply's value. */
  taxable: number;
  rate: number | null;
  cgst: number;
  sgst: number;
  igst: number;
  /** Rule 51(i): the tax PAID on the advance, so far as it is going back. */
  tax: number;
  total: number;
  intra: boolean;
  notes: string[];
}

/**
 * The tax on a refund: what was paid, in proportion.
 *
 * NOT RECOMPUTED FROM THE RATE. The receipt voucher settled the rate, the
 * split and the inclusive-or-exclusive question when the money came in;
 * a refund of half the advance returns half of what was actually paid on
 * it. Recomputing would quietly correct an earlier voucher, and the two
 * documents would then disagree about the same money — which is exactly
 * what an assessment looks for.
 */
export function refundTax(refund: Pick<RefundVoucher, "amount">, against: ReceiptVoucher): RefundTax {
  const paid = voucherTax(against);
  const whole = num(against.amount);
  const going = Math.min(num(refund.amount), whole);

  /* A receipt of nothing cannot be apportioned; nothing is going back
     either, so the share is nil rather than a division by zero. */
  const share = whole > 0 ? going / whole : 0;

  const tax = round(paid.tax * share);
  const cgst = paid.intra ? round(paid.cgst * share) : 0;
  const sgst = paid.intra ? round(tax - cgst) : 0;

  return {
    taxable: round(paid.taxable * share),
    rate: paid.rate,
    cgst,
    sgst,
    igst: paid.intra ? 0 : tax,
    tax,
    total: round(paid.total * share),
    intra: paid.intra,
    notes: share > 0 && share < 1
      ? [`This is a part refund of receipt voucher ${against.number}; the tax shown is the`
         + " corresponding part of the tax paid on that advance."]
      : [],
  };
}

/**
 * What stops a refund voucher being issued, or "" when nothing does.
 *
 * THE TWO STATUTORY CONDITIONS ARE CHECKED FIRST, because they are the
 * ones that make this the wrong document rather than an incomplete one.
 * An advance that has been set against an invoice has been supplied
 * against; the money is no longer an unused advance and a refund voucher
 * would be claiming otherwise.
 */
export function refundProblem(r: RefundVoucher, against: ReceiptVoucher): string {
  if (against.state === "cancelled") {
    return `Receipt voucher ${against.number} was cancelled, so there is no advance to refund.`;
  }
  if (against.state === "refunded" || refundable(against) <= 0) {
    return `Nothing is left on receipt voucher ${against.number} to refund.`;
  }
  if (num(against.adjusted) > 0) {
    /* Section 31(3)(e) allows this only where no tax invoice has been
       issued. Part of it has been invoiced, so the rest is a commercial
       decision somebody has to take knowingly, not a form default. */
    return `Part of receipt voucher ${against.number} has already been set against an invoice.`
      + " A refund voucher may only be issued where no invoice has been raised against the advance.";
  }

  const serial = serialProblem(r.number);
  if (serial) return serial;
  if (!r.againstNumber || !r.againstDate) {
    return "A refund voucher has to name the receipt voucher it refunds, and its date.";
  }
  if (!(num(r.amount) > 0)) return "A refund voucher needs the amount being refunded.";
  if (num(r.amount) > refundable(against) + 0.005) {
    return `Only ${refundable(against)} is left on receipt voucher ${against.number}.`;
  }
  if (!String(r.refundedOn ?? "").trim()) return "A refund voucher needs the date the money went back.";
  if (!String(r.description ?? "").trim()) {
    return "Say what the refund is in respect of — a refund voucher has to describe the supply.";
  }
  return "";
}

/** What the receipt voucher becomes once this refund is issued. */
export function stateAfterRefund(
  against: ReceiptVoucher,
  refundTotal: number,
): ReceiptVoucher["state"] {
  const left = round(num(against.amount) - num(against.adjusted) - num(refundTotal));
  /* Part refunded is still a live advance: some of it is still ours to
     set against an invoice later. */
  return left > 0.005 ? "issued" : "refunded";
}

/* ── setting an advance against an invoice ───────────────────────────── */

export interface AdvanceApplication {
  /** A payment entry to add to the bill. */
  payment: { id: string; amount: number; date: string; method: string; reference: string };
  /** What the receipt voucher's `adjusted` becomes. */
  adjusted: number;
  /** What the receipt voucher's state becomes. */
  state: ReceiptVoucher["state"];
}

/**
 * Applying an advance to an invoice.
 *
 * ── IT IS A PAYMENT, NOT A DISCOUNT ──────────────────────────────────
 *
 * The invoice shows the FULL taxable value and the FULL tax on the
 * supply. Netting the advance off the taxable value would understate the
 * supply itself, which is wrong on the document and wrong in the return.
 * What the advance reduces is the AMOUNT PAYABLE — so it is recorded as
 * money already received against the bill, exactly as a NEFT would be,
 * and it carries the receipt voucher's number as its reference so the
 * two documents can be tied together by anyone reading either.
 *
 * NEVER MORE THAN IS THERE, and never more than is owed: an advance
 * larger than the invoice leaves the remainder on the account for the
 * next one, rather than overpaying this one.
 */
export function applyAdvance(opts: {
  against: ReceiptVoucher;
  /** What is still owed on the bill, before this. */
  owed: number;
  /** The day the invoice is dated, which is when the advance is used. */
  on: string;
}): AdvanceApplication | null {
  const available = refundable(opts.against);
  const used = Math.min(round(available), round(num(opts.owed)));
  if (!(used > 0)) return null;

  const adjusted = round(num(opts.against.adjusted) + used);
  const left = round(num(opts.against.amount) - adjusted - num(opts.against.refunded));

  return {
    payment: {
      id: `adv-${opts.against.id}-${Date.now()}`,
      amount: used,
      date: opts.on,
      method: "Advance adjusted",
      reference: opts.against.number,
    },
    adjusted,
    /* Fully used up is "adjusted"; part used is still a live advance
       with money on it for the next invoice. */
    state: left > 0.005 ? "issued" : "adjusted",
  };
}
