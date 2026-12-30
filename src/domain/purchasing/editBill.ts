import type { PurchaseBill } from "./purchaseBill";

/**
 * Changing a vendor invoice that is already filed.
 *
 * ASKED FOR: "not able to open invoice as there is no clicking option
 * to open or edit it". Opening was fixed; this is the editing half.
 *
 * ── WHY THIS IS NOT SIMPLY "LET THEM TYPE" ──────────────────────────
 *
 * A filed bill is not a draft. Money may have gone out against it, the
 * accountant has already been sent a copy, and the three-way match and
 * the settled-order list both read its figures. So an edit has to be
 * allowed where it is a CORRECTION — a figure keyed wrongly, a date a
 * digit out, a missing GSTIN — and refused where it would make the
 * record say something the payments contradict.
 *
 * The rules below are the whole of that judgement, in one place, so the
 * dialog and anything else that edits a bill cannot disagree about it.
 */

export interface Verdict {
  ok: boolean;
  /** Why not, in words for the person who is about to be stopped. */
  why: string;
}

const OK: Verdict = { ok: true, why: "" };

/**
 * May this bill be edited at all?
 *
 * CANCELLED IS TERMINAL. A cancelled bill is a statement that this
 * invoice should not have been filed — editing one would quietly
 * resurrect a record the books have already accounted for. File the
 * correct invoice as a new bill instead; the cancelled one stays as the
 * explanation for the gap.
 */
export function mayEditBill(bill: PurchaseBill | null | undefined): Verdict {
  if (!bill) return { ok: false, why: "There is no invoice to edit." };
  if (bill.status === "cancelled") {
    return {
      ok: false,
      why: "This invoice is cancelled. File the correct one as a new invoice — "
        + "the cancelled one stays on the record to explain the gap.",
    };
  }
  return OK;
}

/**
 * Is this particular change allowed?
 *
 * Checked against what the bill WAS, not only against what it is about
 * to become, because the objections are all about what has already
 * happened to it.
 */
export function editProblem(before: PurchaseBill, after: PurchaseBill): string {
  const paid = Number(before.amountPaid ?? 0);

  /* A TOTAL BELOW WHAT HAS ALREADY BEEN PAID is not a correction, it is
     two mistakes: either the payment was wrong or the new figure is.
     Refusing says which question to ask rather than silently leaving a
     bill that reads as over-paid. */
  if (paid > 0 && Number(after.total ?? 0) < paid - 0.5) {
    return `₹${paid.toLocaleString("en-IN")} has already been paid against this invoice. `
      + "A total below that cannot be right — correct the payment first, or cancel this "
      + "invoice and file the correct one.";
  }

  /* THE ORDER IT ANSWERS IS NOT A FIELD. The settled-order list and the
     three-way match both key off it, so re-pointing a bill at a
     different order would silently change which orders look invoiced.
     A bill filed against the wrong order is cancelled and re-filed. */
  if (String(after.poId ?? "") !== String(before.poId ?? "")) {
    return "An invoice cannot be moved to a different purchase order. "
      + "Cancel it and file it against the right one.";
  }

  /* THE VENDOR IS NOT A FIELD EITHER, for the same reason: the bill
     belongs to the order, and the order names the vendor. Correcting a
     misspelling is fine; swapping the company is not. */
  if (differentCompany(before.vendorName, after.vendorName)) {
    return `This invoice is filed against ${before.vendorName}. `
      + "Cancel it and file it under the right supplier rather than renaming this one.";
  }

  return "";
}

/**
 * What an edit should warn about without refusing.
 *
 * These are all "are you sure", not "you cannot": an accountant
 * correcting a bill that has been paid, or whose figures the accountant
 * has already been sent, is doing something ordinary — but they should
 * know the record has already been acted on.
 */
export function editWarnings(before: PurchaseBill, after: PurchaseBill): string[] {
  const out: string[] = [];
  const paid = Number(before.amountPaid ?? 0);

  if (paid > 0 && Number(after.total ?? 0) !== Number(before.total ?? 0)) {
    out.push(
      `₹${paid.toLocaleString("en-IN")} has already been paid against this invoice. `
      + "Changing the total changes what is still owed.",
    );
  }

  if (String(after.invoiceNo ?? "").trim() !== String(before.invoiceNo ?? "").trim()) {
    out.push(
      `The accountant was sent this as ${before.invoiceNo}. `
      + "Tell them the number has changed — the copy they filed still carries the old one.",
    );
  }

  if ((before.payments ?? []).length > 0) {
    out.push(
      `${(before.payments ?? []).length} payment(s) are recorded against this invoice and are not changed here.`,
    );
  }

  return out;
}

/**
 * Whether two vendor names are different COMPANIES rather than the same
 * one spelled differently.
 *
 * Correcting "Microgenesis Cadsoft Ltd." to "Microgenesis Cadsoft
 * Limited" must not be refused; changing it to "Redington" must be.
 */
function differentCompany(before: string | undefined, after: string | undefined): boolean {
  const a = core(before);
  const b = core(after);
  /* A name cleared or filled in is not a swap — there is nothing to
     compare it against. */
  if (!a || !b) return false;
  return a !== b;
}

const SUFFIXES = /\b(pvt|private|ltd|limited|llp|inc|corp|corporation|co|company|technologies|technology|solutions|india)\b/g;

const core = (v: string | undefined) =>
  String(v ?? "").toLowerCase().replace(SUFFIXES, "").replace(/[^a-z0-9]/g, "");
