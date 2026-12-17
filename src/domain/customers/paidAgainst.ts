import type { Statement } from "./ledger";

/**
 * What has been paid against each invoice, by invoice number.
 *
 * WHY A ROW NEEDS THIS. The customer's paperwork list says an invoice was
 * issued and what it was for. The question actually being asked of it —
 * "have they paid that one?" — was answered two panels further down, in
 * the statement, and only by reading both and matching the numbers up by
 * eye. The statement already knows; this hands the answer back to the row.
 *
 * MATCHED ON THE INVOICE NUMBER, ignoring case and spacing, because that
 * is the number printed on the copy the customer holds and the only thing
 * the two lists have in common. An invoice with no number matches nothing,
 * deliberately: matching on blank would attach every untracked payment to
 * every unnumbered invoice.
 */

export interface PaidState {
  billed: number;
  paid: number;
  outstanding: number;
  currency: string;
  /** Nothing is owed any more — paid in full, or written off. */
  settled: boolean;
  writtenOff: boolean;
}

const key = (no: string): string => String(no ?? "").replace(/\s+/g, "").toUpperCase();

const round = (n: number): number => Math.round(n * 100) / 100;

export function paidAgainst(statement: Statement): Map<string, PaidState> {
  const byNumber = new Map<string, PaidState>();

  for (const row of statement.rows) {
    const k = key(row.invoiceNo);
    if (!k) continue;

    const at = byNumber.get(k) ?? {
      billed: 0, paid: 0, outstanding: 0,
      currency: row.currency, settled: false, writtenOff: false,
    };

    if (row.kind === "invoice") at.billed = round(at.billed + row.change);
    else at.paid = round(at.paid - row.change);
    at.writtenOff = at.writtenOff || row.writtenOff;
    byNumber.set(k, at);
  }

  for (const state of byNumber.values()) {
    state.outstanding = state.writtenOff ? 0 : round(Math.max(0, state.billed - state.paid));
    /* AN INVOICE OF NOTHING IS NOT A SETTLED INVOICE. A row billed at zero
       would otherwise show a confident "Paid" tick against a document
       whose amount was never read. */
    /* WRITTEN OFF IS NOT PAID. Both leave nothing owed, and the row must
       not tell somebody the customer settled an invoice we gave up on. */
    state.settled = state.billed > 0 && state.outstanding === 0 && !state.writtenOff;
  }

  return byNumber;
}

/** The state for one invoice number, or null when nothing tracks it. */
export function paidFor(map: Map<string, PaidState>, invoiceNo: string): PaidState | null {
  return map.get(key(invoiceNo)) ?? null;
}
