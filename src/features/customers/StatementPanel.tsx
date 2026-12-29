import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import type { LedgerRow, Statement } from "../../domain/customers/ledger";
import { retraction } from "../../domain/customers/statementEntry";
import type { OpenableSource } from "../../domain/customers/documents";

/**
 * The statement of account, as the customer would read it.
 *
 * Charges on the left of the money columns, credits on the right, the
 * balance after each row — the layout every accounts department in the
 * country already knows, because the point of this panel is that somebody
 * can read it down the phone against the customer's own ledger.
 *
 * THE BALANCE COLUMN DISAPPEARS when the bills are in more than one
 * currency. `buildStatement` leaves it null rather than adding rupees to
 * dollars, and the honest way to show a number that cannot be computed is
 * not to print a column of blanks but to say why it is missing.
 */
export function StatementPanel({
  statement, onRetract, busyId, onSendInvoice, sendingId, onWhatsAppInvoice, onOpenInvoiceFile, onOpenDocument,
}: {
  statement: Statement;
  /**
   * Take this line off the account.
   *
   * REPORTED: the same money appeared twice — a payment on the invoice
   * and an advance held — and there was no way to remove either. "no
   * delete options showing".
   *
   * WHAT each line's retraction actually does is decided in
   * domain/customers/statementEntry, not here: a receipt voucher is
   * cancelled, a payment and a tracker bill are deleted, and an invoice
   * raised in the CRM is left to the screen that owns it. This panel
   * only asks and reports.
   *
   * Absent for anyone who may not correct the account — and then the
   * column is not drawn at all, rather than drawn full of dead buttons.
   */
  onRetract?: (row: LedgerRow) => void;
  /** The line being retracted right now, if any. */
  busyId?: string;
  /**
   * Send this invoice to the customer again, with the filed PDF attached.
   *
   * ASKED: "use same invoice pdf .. do not change it.. i want it to be
   * attached in email." The invoice is raised in Tally and uploaded
   * here; that file is what goes, and the CRM never draws one of its own
   * in its place.
   *
   * Only invoice lines that have a bill behind them: a line the ledger
   * merely lists, from a CRM document, has no uploaded file to send.
   */
  onSendInvoice?: (row: LedgerRow) => void;
  sendingId?: string;
  /**
   * Send the invoice on WhatsApp, through the Meta-approved template.
   *
   * Beside Email, on the same lines and for the same reason: the invoice
   * is a document the customer needs, and the phone is where an accounts
   * department in this trade actually reads things.
   */
  onWhatsAppInvoice?: (row: LedgerRow) => void;
  /**
   * Open the invoice PDF that was filed against this line.
   *
   * REPORTED: "customer invoice pdf is not showing anywhere". The file
   * was here all along — Email and WhatsApp both attach it — but there
   * was no way to LOOK at it. Somebody checking what a customer was
   * sent had to email it to themselves.
   */
  onOpenInvoiceFile?: (row: LedgerRow) => void;
  /** Open the quotation an invoice line bills. Absent where the panel is
   *  shown somewhere that cannot navigate, and then the number is text. */
  onOpenDocument?: (source: OpenableSource, id: string) => void;
}) {
  const { rows, currency, invoiced, received, outstanding, writtenOff, advanceHeld, dueNow, unmarkedAdvance } = statement;

  if (rows.length === 0) {
    return (
      <div className="stack">
        <div className="pt-section-title">Statement of account</div>
        <p className="muted" style={{ margin: 0 }}>
          No invoice has been raised against this customer yet.
        </p>
      </div>
    );
  }

  const mixed = !currency;

  return (
    <div className="stack">
      <div className="pt-section-title">
        Statement of account
        <span className="muted"> · {rows.length} transaction{rows.length === 1 ? "" : "s"}</span>
      </div>

      {mixed ? (
        <p className="field-msg">
          These invoices are in more than one currency, so they are listed but not added up and
          there is no running balance.
        </p>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Billed {moneyList(invoiced, currency)} · received {moneyList(received, currency)}
          {writtenOff > 0 ? <> · written off {moneyList(writtenOff, currency)}</> : null}
          {" · "}
          <strong className={outstanding > 0 ? "bad" : "good"}>
            {outstanding > 0 ? `${moneyList(outstanding, currency)} outstanding` : "nothing outstanding"}
          </strong>
          {/* SAID SEPARATELY FROM THE BALANCE, never folded into it. Money
              held against no invoice does not settle one, and an invoice
              that looks paid because a deposit is sitting on the account
              is an invoice nobody chases. */}
          {advanceHeld > 0 ? (
            <> · <strong className="accent">{moneyList(advanceHeld, currency)} held in advance</strong></>
          ) : null}
          {/* AND WHAT THE TWO COME TO. Reported: a ₹2,21,250 invoice shown
              as outstanding while we sat on a ₹2,21,250 advance of the
              same customer's. Both figures were true and the line as a
              whole was wrong, because it asked for money we already had.
              The figures above are unchanged; this is the answer to
              "so what do they actually owe me today". */}
          {advanceHeld > 0 && outstanding > 0 ? (
            <> · <strong className={dueNow > 0 ? "bad" : "good"}>
              {dueNow > 0
                ? `${moneyList(dueNow, currency)} to collect after applying it`
                : "nothing to collect — the advance covers it"}
            </strong></>
          ) : null}
        </p>
      )}

      {/* ── A HALF-LANDED ALLOCATION, SAID OUT LOUD ──────────────────
          Applying an advance writes in two places. When the second does
          not land, the invoice reads settled while the receipt still
          reads "still held" — the same money in two states. It was
          reported twice before this line existed, both times from a
          screenshot rather than from the screen saying anything. */}
      {unmarkedAdvance > 0 ? (
        <p className="field-msg">
          <strong>{moneyList(unmarkedAdvance, currency)} does not add up.</strong>{" "}
          That much has been credited to invoices out of advances, but the receipt vouchers
          still show it as held. The allocation was only half written — apply it again, or
          ask an admin to correct the account.
        </p>
      ) : null}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Particulars</th>
              <th className="num">Charged</th>
              <th className="num">Received</th>
              {mixed ? null : <th className="num">Balance</th>}
              {onSendInvoice || onRetract || onWhatsAppInvoice ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Date">{r.on ? fmtDate(r.on) : "—"}</td>
                <td data-label="Particulars">
                  {r.label}
                  {r.writtenOff ? <> <span className="chip neutral">written off</span></> : null}
                  {/* WHAT IT BILLS, under the invoice it bills it on.
                      REPORTED: "Everything must be interconnected." A
                      statement naming the invoice but not the quotation
                      behind it still leaves two lists to join by eye. */}
                  {r.against?.number ? (
                    <div className="muted">
                      against{" "}
                      {onOpenDocument && r.against.id ? (
                        <button
                          type="button"
                          className="row-open"
                          onClick={() => onOpenDocument(r.against!.source, r.against!.id)}
                        >
                          {r.against.number}
                        </button>
                      ) : r.against.number}
                    </div>
                  ) : null}
                </td>
                <td data-label="Charged" className="num">
                  {r.kind === "invoice" ? moneyList(r.change, r.currency) : ""}
                </td>
                <td data-label="Received" className="num">
                  {r.kind === "payment" ? moneyList(-r.change, r.currency) : ""}
                </td>
                {mixed ? null : (
                  <td data-label="Balance" className="num">
                    {r.balance === null ? "" : moneyList(r.balance, currency)}
                  </td>
                )}
                {onSendInvoice || onRetract || onWhatsAppInvoice || onOpenInvoiceFile ? (
                  <td data-label="" className="row-tight">
                    {/* THE FILE ITSELF, FIRST. Reading what was sent is a
                        commoner need than sending it again, and the same
                        rule decides whether it is offered: only a line
                        with a bill behind it has one. */}
                    {onOpenInvoiceFile && r.kind === "invoice" && r.id.startsWith("invoice:") && !r.id.startsWith("invoice:doc:") ? (
                      <button
                        type="button"
                        className="row-open"
                        disabled={busyId === r.id}
                        title={`Open the invoice filed against ${r.label}`}
                        onClick={() => onOpenInvoiceFile(r)}
                      >
                        PDF
                      </button>
                    ) : null}
                    {/* THE FILED PDF, SENT AGAIN. Offered only where there
                        is a bill behind the line to have filed one: a CRM
                        document the ledger merely lists has no uploaded
                        invoice. */}
                    {onSendInvoice && r.kind === "invoice" && r.id.startsWith("invoice:") && !r.id.startsWith("invoice:doc:") ? (
                      <button
                        type="button"
                        className="row-open"
                        disabled={sendingId === r.id}
                        title={`Email ${r.label} to the customer with the invoice attached`}
                        onClick={() => onSendInvoice(r)}
                      >
                        {sendingId === r.id ? "Opening…" : "Email"}
                      </button>
                    ) : null}
                    {/* The same rule as Email: only a line with a bill
                        behind it has an uploaded PDF for Meta to fetch. */}
                    {onWhatsAppInvoice && r.kind === "invoice" && r.id.startsWith("invoice:") && !r.id.startsWith("invoice:doc:") ? (
                      <button
                        type="button"
                        className="row-open"
                        title={`Send ${r.label} on WhatsApp, with the invoice attached`}
                        onClick={() => onWhatsAppInvoice(r)}
                      >
                        WhatsApp
                      </button>
                    ) : null}
                    {onRetract ? (() => {
                      const can = retraction(r, statement);
                      /* A LINE THAT CANNOT BE RETRACTED HERE SAYS WHY,
                         quietly, instead of showing a button that would
                         do nothing — "where do I delete this" is the
                         question that started all of it. */
                      if (!can.can) {
                        return <span className="muted" title={can.why}>—</span>;
                      }
                      return (
                        <button
                          type="button"
                          className="row-open"
                          disabled={busyId === r.id}
                          title={`${can.verb} ${can.what}`}
                          onClick={() => onRetract(r)}
                        >
                          {busyId === r.id ? "Working…" : can.verb}
                        </button>
                      );
                    })() : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
