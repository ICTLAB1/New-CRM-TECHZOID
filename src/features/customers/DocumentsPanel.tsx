import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import { paidFor, type PaidState } from "../../domain/customers/paidAgainst";
import { settlementLabel, type Settlement } from "../../domain/receipts/against";
import type { documentsForCustomer, OpenableSource } from "../../domain/customers/documents";

type Row = ReturnType<typeof documentsForCustomer>[number];

const TONE: Record<string, string> = {
  Accepted: "good", Paid: "good", Issued: "good",
  Sent: "accent", Draft: "neutral", Cancelled: "neutral",
  Expired: "bad", Rejected: "bad",
};

/**
 * Everything this customer has been sent, on the customer.
 *
 * Quotations, proformas and invoices are three tables because they are three
 * different things, and three screens because of it. Answering "what have we
 * sent this company, and what came of it" meant opening each one and
 * filtering it by name — which is a question asked constantly and a layout
 * that answered it nowhere.
 *
 * Amounts are worked out from the lines on each document, not read from a
 * figure stored on the row, so this cannot drift from the document itself.
 *
 * A ROW OPENS ITS DOCUMENT. Every line here names a record that lives on
 * another screen, and reading it meant going to that screen and finding it
 * again by number. Where the caller can navigate, the row is a button;
 * where it cannot, the row is not dressed as one, because a row that looks
 * clickable and is not is worse than a row that never offered.
 *
 * AND AN INVOICE SAYS WHETHER IT WAS PAID. That is the question actually
 * asked of an invoice, and the answer sat two panels below in the
 * statement, to be matched up by eye.
 */
export function DocumentsPanel({
  documents, paid, billedBy, settledBy, onOpen, onOpenBill, onCopy, title = "Quotations, proformas and invoices",
}: {
  documents: Row[];
  /** What has been paid against each invoice number — see paidAgainst. */
  paid?: Map<string, PaidState>;
  /**
   * The invoices raised against each document, by document id.
   *
   * THE OTHER END OF THE THREAD. An invoice says which quotation it
   * bills; without this the quotation would not say it had been billed,
   * and "did we ever invoice that quote?" would still mean reading two
   * lists side by side. See domain/paymentTracker/against.
   */
  billedBy?: Map<string, { id: string; invoiceNo: string }[]>;
  /**
   * What has been received against each document, by document id.
   *
   * ASKED FOR, after the receipt was given something to be against: the
   * proforma that asked for the money should say it arrived. Without it
   * the receipt knew which proforma it paid, and the proforma did not.
   */
  settledBy?: Map<string, Settlement>;
  onOpen?: (source: OpenableSource, id: string) => void;
  /**
   * Open the invoice PDF filed against a payment-tracker bill.
   *
   * REPORTED: "now showing invoice but not able to click it to download
   * or show preview." A row naming an invoice should open the invoice.
   * There is no document screen behind a bill, but there IS a file
   * filed against it, and that is what somebody clicking the number
   * wants to see.
   */
  onOpenBill?: (billId: string, label: string) => void;
  /**
   * Copy one, for the same customer.
   *
   * ASKED FOR: several quotations for one customer — option A, option B,
   * option C — without retyping the lines each time. Duplicating already
   * existed on the Quotations screen; what it was missing was a way in
   * from the customer, which is where somebody is standing when they
   * decide to quote the same company a second way.
   *
   * IT DOES NOT COPY ANYTHING ITSELF. The copy is made by the screen
   * that owns that document type, because that is where the number comes
   * out of the series on the server — a second implementation here would
   * be a second place for two documents to be given the same number.
   */
  onCopy?: (source: OpenableSource, id: string) => void;
  title?: string;
}) {
  if (documents.length === 0) {
    return (
      <div className="stack">
        <div className="pt-section-title">{title}</div>
        <p className="muted" style={{ margin: 0 }}>Nothing has been raised for this customer yet.</p>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="pt-section-title">
        {title}
        <span className="muted"> · {documents.length}</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Number</th>
              <th>What</th>
              <th>Date</th>
              <th>Status</th>
              <th className="num">Value</th>
              {onCopy ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {documents.map((d) => {
              const state = d.source === "invoice" && paid ? paidFor(paid, d.number) : null;
              /* A bill has no document screen behind it — see
                 OpenableSource. The row is listed but not dressed as a
                 button, which is this panel's existing rule for a row
                 that cannot be followed. */
              const goes = d.source === "bill" ? null : (d.source as OpenableSource);
              /* A document goes to its screen; a bill opens the invoice
                 filed against it. Both are "follow this row", which is
                 what the number looks like it promises. */
              const openRow = goes
                ? (onOpen ? () => onOpen(goes, d.id) : undefined)
                : (onOpenBill ? () => onOpenBill(d.id, d.number) : undefined);
              return (
                <tr
                  key={`${d.source}:${d.id}`}
                  className={openRow ? "row-opens" : undefined}
                  onClick={openRow}
                >
                  <td data-label="Number" className="mono">
                    {/* THE NUMBER IS THE CONTROL, not the row. A <tr
                        onClick> gives a mouse an enormous target and a
                        keyboard nothing at all — see the rule in
                        app/accessibility.test.ts. The row keeps its click
                        as a convenience for whoever has a trackpad. */}
                    {openRow
                      ? (
                        <button type="button" className="row-open" onClick={(e) => { e.stopPropagation(); openRow(); }}>
                          {d.number}
                        </button>
                      )
                      : d.number}
                  </td>
                  <td data-label="What">
                    {d.kind}
                    {(() => {
                      const bills = billedBy?.get(d.id) ?? [];
                      if (bills.length === 0) return null;
                      return (
                        <div className="muted">
                          invoiced by {bills.map((b) => b.invoiceNo || "(no number)").join(", ")}
                        </div>
                      );
                    })()}
                  </td>
                  <td data-label="Date">{fmtDate(d.date)}</td>
                  <td data-label="Status">
                    <span className={`chip ${TONE[d.status ?? ""] ?? "neutral"}`}>{d.status}</span>
                    {/* Only on an invoice, and only when a bill actually
                        tracks it. Silence here means "not tracked", which
                        is a different fact from "not paid" — and saying
                        the second when we only know the first is how a
                        customer gets chased for money they have paid. */}
                    {/* ── WHAT HAS BEEN RECEIVED AGAINST IT ──────────
                        Shown only where the payment tracker says
                        nothing, which in practice means a proforma. An
                        invoice the tracker follows is left to the
                        tracker alone: two lines quoting different
                        figures for the same document would be worse
                        than the one that was missing. */}
                    {!state && settledBy?.get(d.id) ? (() => {
                      const s = settledBy.get(d.id)!;
                      const said = settlementLabel(s, moneyList);
                      if (!said) return null;
                      return (
                        <div className={`doc-paid ${s.settled ? "good" : s.over ? "bad" : ""}`}>
                          {said}
                        </div>
                      );
                    })() : null}
                    {state ? (
                      <div className={`doc-paid ${state.settled ? "good" : state.writtenOff ? "muted" : "bad"}`}>
                        {state.writtenOff
                          ? "written off"
                          : state.settled
                            ? "paid in full"
                            : `${moneyList(state.outstanding, state.currency)} outstanding`}
                      </div>
                    ) : null}
                  </td>
                  {/* Never summed. A customer quoted in rupees and dollars has
                      two totals, and one number across both is meaningless. */}
                  <td data-label="Value" className="num strong">{moneyList(d.amount, d.currency)}</td>
                  {onCopy ? (
                    <td data-label="Copy">
                      {/* Nothing to copy on a bill: the copy is made by
                          the screen that owns the document type, and no
                          such screen owns a payment-tracker row. An
                          empty cell rather than a dead button, so the
                          column still lines up. */}
                      {!goes ? null : (
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        /* The row's own click opens the document; this one
                           must not do both. */
                        onClick={(e) => { e.stopPropagation(); if (goes) onCopy(goes, d.id); }}
                      >
                        Copy
                      </button>
                      )}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
