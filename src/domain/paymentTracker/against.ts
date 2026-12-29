import type { OpenableSource } from "../customers/documents";

/**
 * Which document an invoice was raised against.
 *
 * ── REPORTED ─────────────────────────────────────────────────────────
 *
 * "There are no options to upload invoice against some order or some
 * quotation. Just showing upload invoice. Invoice must be against a
 * quotation. So check it and wire it properly. Everything must be
 * interconnected."
 *
 * Uploading from a customer's account filed a bill that knew the
 * customer and nothing else. The quotation that won the work and the
 * invoice that billed it sat in the same CRM with no thread between
 * them, so nobody could answer "did we ever invoice that quote?" or
 * "what did this invoice bill?" without reading both lists by eye.
 *
 * ── WHY A LINK AND NOT A NOTE ────────────────────────────────────────
 *
 * There was already a note reading "Won from TZ/QT/...". A sentence is
 * not a connection: it cannot be clicked, it cannot be counted, and it
 * cannot tell you that a quotation has been billed twice. This is the
 * document's id, kept beside its number so the link survives even if the
 * document is later deleted — the invoice still says what it billed.
 *
 * ── AND WHY IT IS NOT FORCED ─────────────────────────────────────────
 *
 * Most invoices here answer a quotation, and the picker makes that the
 * easy path. Some genuinely do not: a renewal billed straight from
 * Tally, a walk-in. Refusing to file those would leave money owed with
 * nothing chasing it, which is the failure the Payment Tracker exists to
 * prevent. So "raised outside the CRM" is an answer a person gives
 * deliberately, not a blank they leave behind.
 */

/** The document an invoice bills, as the bill records it. */
export interface AgainstLink {
  /* A bill is billed AGAINST a quotation or a proforma — never against
     another bill, which is why this is the openable set and not every
     DocSource. It is also what makes the link followable: there is a
     document screen at the other end of each of these. */
  source: OpenableSource;
  /** The document's id, so the link can be followed. */
  id: string;
  /** Its number, so the bill still reads correctly if the document goes. */
  number: string;
}

/** A document the picker can offer. The shape the customer's record uses. */
export interface OfferedDocument {
  id: string;
  number: string;
  kind: string;
  /* Openable only: an invoice is raised against a quotation or a
     proforma, and offering a bill here would let one bill be billed
     against another. */
  source: OpenableSource;
  date: string;
  /* A record's amount is a string, and an older one may carry none at
     all. Taken as it comes rather than made required: a document with no
     total is still a document worth billing against. */
  amount?: string | number;
  currency?: string;
  /* Absent on an older record. Unknown is treated as billable: refusing
     to offer a document because its status was not recorded would hide
     real work. */
  status?: string;
}

/** What a bill carries, for the rules below. Nothing else is needed. */
export interface BillLike {
  id: string;
  invoiceNo: string;
  against?: AgainstLink | null;
}

/**
 * A draft that was never sent, and a cancelled or lost document, are not
 * things to bill. Offering them invites a bill against a quotation the
 * customer never saw.
 */
const NOT_BILLABLE = new Set(["draft", "cancelled", "canceled", "lost", "expired"]);

/**
 * The documents worth offering, newest first.
 *
 * A TAX INVOICE RAISED IN THE CRM IS NOT ONE. An uploaded invoice is the
 * document; billing it against another invoice would be saying this
 * invoice invoices that invoice.
 */
export function billableDocuments(docs: readonly OfferedDocument[]): OfferedDocument[] {
  return docs.filter((d) =>
    d.source !== "invoice"
    && !!d.id
    && !NOT_BILLABLE.has(String(d.status ?? "").toLowerCase().trim()));
}

/** Every bill already raised against each document, by document id. */
export function billsAgainst(bills: readonly BillLike[]): Map<string, BillLike[]> {
  const out = new Map<string, BillLike[]>();
  for (const bill of bills) {
    const id = bill.against?.id;
    if (!id) continue;
    const list = out.get(id);
    if (list) list.push(bill);
    else out.set(id, [bill]);
  }
  return out;
}

/**
 * The invoices already raised against this document, excluding the bill
 * being edited — re-saving a bill must not warn about itself.
 */
export function alreadyBilled(
  docId: string,
  bills: readonly BillLike[],
  exceptBillId = "",
): BillLike[] {
  if (!docId) return [];
  return bills.filter((b) => b.against?.id === docId && b.id !== exceptBillId);
}

/**
 * A warning, or null.
 *
 * NOT A REFUSAL. A quotation genuinely can be billed twice — part
 * shipment, a revised order, an annual licence billed in two halves —
 * and a CRM that forbids it would be wrong more often than the person.
 * It says so plainly and lets them decide.
 */
export function alreadyBilledWarning(
  docId: string,
  bills: readonly BillLike[],
  exceptBillId = "",
): string | null {
  const had = alreadyBilled(docId, bills, exceptBillId);
  if (had.length === 0) return null;
  const numbers = had.map((b) => b.invoiceNo || "(no number)").join(", ");
  return had.length === 1
    ? `This document has already been invoiced by ${numbers}. File this one too only if it is a separate bill.`
    : `This document has already been invoiced ${had.length} times (${numbers}).`;
}

const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/**
 * The document this invoice most likely bills.
 *
 * SUGGESTED, NEVER CHOSEN. It fills the box so the common case is one
 * glance and no typing; the person still confirms it, because an invoice
 * attached to the wrong quotation is worse than one attached to none.
 *
 * In order of how much the match is worth:
 *   1. the number printed on the invoice names it — the customer's PO or
 *      our own reference, which is as close to certain as this gets
 *   2. exactly one unbilled document, and its total matches the invoice
 *   3. exactly one unbilled document at all
 */
export function suggestAgainst(opts: {
  documents: readonly OfferedDocument[];
  bills: readonly BillLike[];
  /** Anything printed on the invoice that might name a document. */
  reference?: string;
  amount?: number;
}): OfferedDocument | null {
  const offered = billableDocuments(opts.documents);
  if (offered.length === 0) return null;

  const key = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  const reference = key(String(opts.reference ?? ""));
  if (reference) {
    const named = offered.filter((d) => d.number && reference.includes(key(d.number)));
    if (named.length === 1) return named[0] ?? null;
  }

  const unbilled = offered.filter((d) => alreadyBilled(d.id, opts.bills).length === 0);
  if (unbilled.length === 0) return null;

  const amount = money(opts.amount);
  if (amount > 0) {
    const sameMoney = unbilled.filter((d) => Math.abs(money(d.amount) - amount) < 0.005);
    if (sameMoney.length === 1) return sameMoney[0] ?? null;
  }

  return unbilled.length === 1 ? (unbilled[0] ?? null) : null;
}

/** "Quotation TZ/QT/2627/0117", for a label on a bill or a statement. */
export function againstLabel(link: AgainstLink | null | undefined): string {
  if (!link?.number) return "";
  const kind = link.source === "proforma" ? "Proforma" : link.source === "invoice" ? "Invoice" : "Quotation";
  return `${kind} ${link.number}`;
}

/** The link a document becomes when it is picked. */
export function linkTo(doc: OfferedDocument): AgainstLink {
  return { source: doc.source, id: doc.id, number: doc.number };
}
