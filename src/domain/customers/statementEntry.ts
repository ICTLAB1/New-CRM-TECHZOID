import type { LedgerRow, Statement } from "./ledger";

/**
 * Taking a line off a statement of account.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * REPORTED, against a statement showing the same ₹2,21,250 twice — once
 * as a payment on the invoice and once as an advance held: "no delete
 * options showing". The money had been entered twice, the statement said
 * so correctly, and there was no way at all to take the wrong one off.
 *
 * ── A WRONG LINE IS NOT ALL ONE THING ────────────────────────────────
 *
 * The four kinds of line on a statement come from three different places,
 * and the right way to retract one differs by kind. This module decides
 * which, from the row alone, so the panel, the confirmation wording and
 * the thing that actually writes to the database cannot disagree.
 *
 * A RECEIPT VOUCHER IS CANCELLED, NEVER DELETED. It is a tax document
 * with a serial on it, and the serial has to stay spent — the database
 * says the same thing, in the comment on `receipt_vouchers`. A cancelled
 * voucher drops out of the statement (buildStatement skips it) while the
 * number it used stays accounted for. That is also the honest answer for
 * the fault above: the receipt was real, it was simply recorded twice.
 *
 * A PAYMENT AND A TRACKER BILL ARE ORDINARY RECORDS and a mistyped one is
 * deleted.
 *
 * AN INVOICE RAISED IN THE CRM IS NOT TOUCHED FROM HERE. It is a document
 * with its own screen, its own numbering and its own cancel; deleting the
 * ledger's copy of it would leave the invoice in existence and missing
 * from the customer's account. The row says where to go instead, rather
 * than offering a button that does nothing.
 *
 * ── WHERE THE IDS COME FROM ──────────────────────────────────────────
 *
 * `buildStatement` builds every row id as "<kind>:<source>", and a bill
 * that came from a CRM document carries a "doc:" id. Nothing else knows
 * that shape, so it is read here once rather than in the panel.
 */

/** What retracting this line would do, when it can be done at all. */
export type EntryAction =
  | { do: "cancel-voucher"; voucherId: string }
  | { do: "delete-payment"; billId: string; paymentId: string }
  | { do: "delete-bill"; billId: string };

export type EntryRetraction =
  | { can: true; action: EntryAction; verb: string; what: string; warning?: string }
  /** Why not, in words a person can act on. */
  | { can: false; why: string };

/** The id buildStatement gave this row, split at the first colon. */
function parts(id: string): { kind: string; rest: string } {
  const at = id.indexOf(":");
  return at < 0 ? { kind: id, rest: "" } : { kind: id.slice(0, at), rest: id.slice(at + 1) };
}

/** A bill id of "doc:<id>" is a CRM invoice the ledger merely lists. */
const isDocument = (billId: string): boolean => billId.startsWith("doc:");

export function retraction(row: LedgerRow, statement?: Statement): EntryRetraction {
  const { kind, rest } = parts(row.id);

  if (kind === "advance") {
    if (!rest) return { can: false, why: "This advance has no record behind it." };
    /* AN ADVANCE ALREADY SET AGAINST AN INVOICE is holding up a payment
       row somewhere else on this statement. Cancelling it would leave
       that invoice looking paid by money the account no longer has. */
    const spent = statement?.rows.some((r) => r.kind === "refund" && r.id === `refund:${rest}`);
    if (spent) {
      return {
        can: false,
        why: "This advance has been refunded. The refund voucher is the record of that — cancel the receipt and the refund would refer to nothing.",
      };
    }
    return {
      can: true,
      action: { do: "cancel-voucher", voucherId: rest },
      verb: "Cancel",
      what: row.label,
      warning: "The receipt voucher is cancelled, not deleted: its serial stays spent, as a tax document's must, and it comes off this statement.",
    };
  }

  if (kind === "refund") {
    return {
      can: false,
      why: "A refund voucher is a tax document. Money that went back cannot be unsaid here.",
    };
  }

  if (kind === "payment") {
    /* "payment:<billId>:<paymentId>" — and the bill id may itself hold a
       colon, as "doc:<id>" does, so the PAYMENT id is taken from the end. */
    const cut = rest.lastIndexOf(":");
    const billId = cut < 0 ? rest : rest.slice(0, cut);
    const paymentId = cut < 0 ? "" : rest.slice(cut + 1);
    if (isDocument(billId)) {
      return {
        can: false,
        why: "This invoice is marked paid in the CRM, and that is where the credit comes from. Change the invoice's status on the Invoices screen.",
      };
    }
    if (!paymentId) return { can: false, why: "This payment has no record behind it." };
    return {
      can: true,
      action: { do: "delete-payment", billId, paymentId },
      verb: "Remove",
      what: row.label,
      warning: "The invoice goes back to being owed by this amount.",
    };
  }

  if (kind === "invoice") {
    if (isDocument(rest)) {
      return {
        can: false,
        why: "This invoice was raised in the CRM. Delete or cancel it on the Invoices screen, where it has its number.",
      };
    }
    if (!rest) return { can: false, why: "This invoice has no record behind it." };
    return {
      can: true,
      action: { do: "delete-bill", billId: rest },
      verb: "Delete",
      what: row.label,
      /* SAID OUT LOUD, because it is the one that surprises people: the
         payments hang off the bill, and deleting it takes them too. */
      warning: "Any payments recorded against this invoice go with it.",
    };
  }

  return { can: false, why: "This line cannot be retracted here." };
}
