/**
 * What a receipt was taken against, and what that leaves owing.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * "in receipts, it should be against some PI or quotation settled with
 * the payment updated"
 *
 * Money arrived against something. Until now a receipt voucher stood on
 * its own: the statement showed an advance, the proforma that asked for
 * it went on saying Sent, and only a person holding both could tell
 * they were the same transaction. So the proforma was chased, or it was
 * not chased and nobody could say why.
 *
 * ── A PROFORMA OR AN INVOICE, NOT A QUOTATION ────────────────────────
 *
 * A proforma is a request for payment and an invoice is a demand for
 * one; both are documents a customer pays against, and both already
 * carry somewhere to record that they were paid. A quotation is an
 * offer. Nobody settles an offer — it is accepted, and what follows is
 * one of the other two.
 *
 * ── PART PAYMENT IS THE ORDINARY CASE ────────────────────────────────
 *
 * Fifty thousand against a two lakh proforma is how most of this works:
 * an advance now, the rest on delivery. So a receipt LINKS and the
 * document reports what is still due; it is settled only once the
 * receipts cover it. Refusing a part payment would leave exactly the
 * money this was built to track sitting unlinked again.
 *
 * ── CANCELLED AND REFUNDED MONEY DOES NOT PAY FOR ANYTHING ───────────
 *
 * A cancelled voucher never happened and a refunded one went back. Both
 * are kept — the serial has to stay accounted for — and neither counts
 * towards what a document has been paid. Counting them would report a
 * proforma as settled by money the customer no longer has here.
 */

const PAISA = 0.005;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export type SettleableKind = "proforma" | "invoice";

/**
 * Can money arrive against a document of this type?
 *
 * ONE DEFINITION, because three screens ask it and a fourth decides
 * whether to query the server on the answer. A quotation is an offer
 * and nobody settles an offer; on a purchase order the money goes the
 * other way. Getting this wrong in one place either hides a payment or
 * costs a query per row for a line that can never render.
 */
export function canBePaid(docType: string): boolean {
  return docType === "proforma" || docType === "invoice";
}

/** The document a receipt can be taken against. */
export interface SettleableDoc {
  kind: SettleableKind;
  id: string;
  number: string;
  date: string;
  /** What the document asks for, in its own currency. */
  total: number;
  currency: string;
}

/** What one receipt says it was against. Stored on the voucher. */
export interface ReceiptAgainst {
  kind: SettleableKind;
  id: string;
  /** Kept beside the id: a receipt stays a complete document even if the
   *  proforma it names is later deleted. */
  number: string;
  date: string;
}

/** As much of a voucher as settling needs. */
export interface SettlingReceipt {
  id: string;
  number: string;
  amount: number;
  currency: string;
  receivedOn: string;
  state: string;
  refunded?: number;
  against?: ReceiptAgainst | null;
}

export interface Settlement {
  /** Receipts taken against this document, newest first. */
  receipts: SettlingReceipt[];
  /** What they come to, refunds taken off. */
  paid: number;
  /** What the document still asks for. Never below nil. */
  left: number;
  settled: boolean;
  /** True when more has been received than the document asked for. */
  over: boolean;
  currency: string;
}

/** The money a receipt actually brought in, refunds taken off. */
export function receiptValue(r: SettlingReceipt): number {
  /* A CANCELLED VOUCHER NEVER HAPPENED. It is kept so its serial stays
     accounted for, and it pays for nothing. */
  if (String(r.state) === "cancelled") return 0;
  const amount = Number(r.amount);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const back = Number(r.refunded);
  return round2(Math.max(0, amount - (Number.isFinite(back) && back > 0 ? back : 0)));
}

/** Is this receipt against that document? */
export const isAgainst = (r: SettlingReceipt, doc: Pick<SettleableDoc, "id">): boolean =>
  !!r.against && String(r.against.id) === String(doc.id);

export function settlementOf(doc: SettleableDoc, receipts: readonly SettlingReceipt[]): Settlement {
  const mine = receipts
    .filter((r) => isAgainst(r, doc))
    .slice()
    .sort((a, b) => String(b.receivedOn ?? "").localeCompare(String(a.receivedOn ?? "")));

  const paid = round2(mine.reduce((sum, r) => sum + receiptValue(r), 0));
  const total = Number(doc.total);
  const asked = Number.isFinite(total) && total > 0 ? round2(total) : 0;

  return {
    receipts: mine,
    paid,
    left: round2(Math.max(0, asked - paid)),
    /* A DOCUMENT FOR NOTHING IS NOT SETTLED BY NOTHING. Without this a
       proforma whose total could not be read would report itself paid
       the moment the screen loaded. */
    settled: asked > 0 && paid + PAISA >= asked,
    over: asked > 0 && paid > asked + PAISA,
    currency: String(doc.currency || mine[0]?.currency || "INR"),
  };
}

/**
 * What to say about a document on screen, in one line.
 *
 * Written here rather than in the panel so the statement, the document
 * list and the receipt itself cannot word the same fact three ways.
 */
export function settlementLabel(
  s: Settlement,
  format: (n: number, currency: string) => string,
): string {
  if (s.receipts.length === 0) return "";
  if (s.over) return `${format(s.paid, s.currency)} received — more than this asks for`;
  if (s.settled) return `Settled — ${format(s.paid, s.currency)} received`;
  return `${format(s.paid, s.currency)} received, ${format(s.left, s.currency)} still due`;
}

/**
 * Which documents a receipt may be taken against, in the order a person
 * would look for them.
 *
 * ALREADY-SETTLED DOCUMENTS ARE LEFT OUT, not shown and refused: a list
 * of twenty proformas of which two can be chosen is a list somebody has
 * to read twice. A document somebody has deliberately cancelled is not
 * offered either.
 */
export function settleable(
  docs: readonly (SettleableDoc & { status?: string })[],
  receipts: readonly SettlingReceipt[],
): SettleableDoc[] {
  return docs
    .filter((d) => {
      const status = String(d.status ?? "").toLowerCase();
      if (status === "cancelled" || status === "draft") return false;
      return !settlementOf(d, receipts).settled;
    })
    .slice()
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
}
