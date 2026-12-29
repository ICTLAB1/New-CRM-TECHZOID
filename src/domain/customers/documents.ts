import { computeDocument } from "../tax/compute";
import { effectiveStatus, type SalesDocument } from "../documents/create";
import type { RecordDocument } from "./record";

/**
 * Everything raised for one customer, in one list.
 *
 * Quotations, proformas and tax invoices live in three separate tables
 * because they are three different things with three different lifecycles.
 * That is right for the database and wrong for the person looking at a
 * customer, who wants to know what this company has been sent and what came
 * of it — and was previously having to open three screens and filter each
 * one by name to find out.
 *
 * PURCHASE ORDERS ARE NOT HERE. They face a supplier, not a customer;
 * putting them on a customer's record would show money owed BY us as part of
 * what this company has been quoted.
 *
 * Newest first, because the question is nearly always "what is the latest".
 */

export const DOC_KIND = {
  quotation: "Quotation",
  proforma: "Proforma invoice",
  invoice: "Tax invoice",
  /**
   * AN INVOICE RAISED IN THE PAYMENT TRACKER, which is where nearly all
   * of them are actually raised. It calls itself the same thing to a
   * person — the distinction is which table it sleeps in, and that is
   * our problem, not the reader's.
   */
  bill: "Tax invoice",
} as const;

export type DocSource = keyof typeof DOC_KIND;

/**
 * The sources a row can be OPENED or COPIED from.
 *
 * A bill is not one. It lives in the payment tracker, not in the
 * documents tables, so there is no document screen to send somebody to
 * and nothing for the copy-as-a-fresh-draft path to copy. It is listed
 * so the invoice can be SEEN — which is what was actually missing — and
 * its PDF, email and WhatsApp buttons are on the statement just below.
 *
 * Narrowing this rather than widening the handlers means a bill cannot
 * be handed to a navigator that has nowhere to put it: the compiler
 * refuses it instead of the screen going blank at the customer.
 */
export type OpenableSource = Exclude<DocSource, "bill">;

/**
 * An invoice that lives in the payment tracker rather than in the
 * documents tables.
 *
 * ── WHY THIS LIST WAS LYING ──────────────────────────────────────────
 *
 * This panel calls itself "Quotations, proformas and invoices" and its
 * own notes say an invoice should say whether it was paid. It was built
 * from three SalesDocument tables — and almost every real invoice is a
 * `payment_bills` row, raised in the payment tracker or uploaded against
 * a customer, which is a different table none of those three reads.
 *
 * So a customer with an invoice showed INVOICED 1 on the header tile,
 * which counts bills, and nothing whatsoever in the list underneath,
 * which did not. The tile and the list were answering the same question
 * from different tables and disagreeing in public.
 *
 * Reported repeatedly as the invoice "not showing" and "not uploading",
 * because from the outside those are indistinguishable from a file that
 * never arrived.
 *
 * Structural rather than importing ProfileBill, which would make
 * profile.ts and this module import each other.
 */
export interface BilledInvoice {
  id: string;
  invoiceNo: string;
  invoiceDate?: string;
  amount?: number;
  currency?: string;
  /** open | paid | written_off */
  status?: string;
  /** What is left to pay. */
  balance: number;
}

/** A document, as the customer's record shows it. */
function toRecord(doc: SalesDocument, kind: string, sellerState: string): RecordDocument {
  const totals = computeDocument(doc, sellerState);
  return {
    id: doc.id,
    number: doc.number || "(no number yet)",
    kind,
    date: doc.date ?? "",
    /* The status a person would say out loud: a quotation past its validity
       is Expired even while the stored field still says Sent. */
    status: effectiveStatus(doc),
    amount: String(totals.grand ?? 0),
    by: doc.ownerId,
  };
}

/**
 * @param customerId whose record is open
 * @param sources the workspace's three document tables
 * @param sellerState our own state, for working out each document's total
 */
/** One row of a customer's document history. */
export type DocumentRow = RecordDocument & { currency?: string; source: DocSource };

export function documentsForCustomer(
  customerId: string,
  sources: { quotations?: SalesDocument[]; proformas?: SalesDocument[]; invoices?: SalesDocument[] },
  sellerState = "Delhi",
  bills: readonly BilledInvoice[] = [],
): DocumentRow[] {
  if (!customerId) return [];

  const gather = (list: SalesDocument[] | undefined, source: DocSource) =>
    (list ?? [])
      .filter((d) => d.customerId === customerId)
      .map((d) => ({ ...toRecord(d, DOC_KIND[source], sellerState), currency: d.currency, source }));

  const docs = [
    ...gather(sources.quotations, "quotation"),
    ...gather(sources.proformas, "proforma"),
    ...gather(sources.invoices, "invoice"),
  ];

  /* ONE INVOICE, ONE ROW. A tax invoice raised as a document and then
     also tracked as a bill carries the same number on both; showing it
     twice would make the customer look doubly invoiced. The document
     wins, because it is the one that can be opened and reprinted. */
  const already = new Set(
    docs.filter((d) => d.source === "invoice")
      .map((d) => d.number.trim().toLowerCase())
      .filter(Boolean),
  );

  const billed: DocumentRow[] = bills
    .filter((b) => !already.has(String(b.invoiceNo ?? "").trim().toLowerCase()))
    .map((b) => ({
      id: b.id,
      number: b.invoiceNo || "(no number yet)",
      kind: DOC_KIND.bill,
      date: String(b.invoiceDate ?? "").slice(0, 10),
      /* The status a person would say out loud, same as the documents
         get. Settled is the strongest thing an invoice can say, so it is
         said rather than left to be worked out from a balance column
         this table does not have. */
      status: b.balance <= 0
        ? "Paid"
        : b.status === "written_off" ? "Written off" : "Issued",
      amount: String(b.amount ?? 0),
      currency: b.currency,
      source: "bill" as const,
    }));

  return [...docs, ...billed]
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

/** A row that has a document screen behind it. */
export type OpenableRow = DocumentRow & { source: OpenableSource };

/**
 * The rows that name a real document, for the pickers that file things
 * against one.
 *
 * A plain `.filter` does not narrow the type, so every caller would
 * otherwise cast — and a cast is exactly how a bill would end up being
 * offered as something to invoice against.
 */
export const openableDocuments = (rows: readonly DocumentRow[]): OpenableRow[] =>
  rows.filter((d): d is OpenableRow => d.source !== "bill");
