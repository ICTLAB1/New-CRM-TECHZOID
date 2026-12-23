import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import type { ProfileAdvance } from "../../domain/customers/profile";

/**
 * The advances on this customer, and what is left of each.
 *
 * WHY THEY GET THEIR OWN LIST rather than only appearing on the
 * statement. The statement says what happened; this says what is still
 * HELD — money of theirs we are sitting on, which is the thing somebody
 * needs to find before raising an invoice, and the thing a refund is
 * raised against. On the statement those rows are scattered among the
 * invoices in date order, which is right for a statement and useless for
 * "what have we got of theirs".
 */

const TONE: Record<string, string> = {
  issued: "accent", adjusted: "good", refunded: "neutral", cancelled: "neutral",
};

/** What is left of one, taking off anything set against an invoice or
 *  already sent back. */
function left(a: ProfileAdvance): number {
  if (a.state === "cancelled" || a.state === "refunded") return 0;
  return Math.max(0, Math.round(
    ((a.amount ?? 0) - (a.adjusted ?? 0) - (a.refunded ?? 0)) * 100) / 100);
}

export function AdvancesPanel({ advances, onRefund, onApply, onDownload, onSend, busyId }: {
  advances: readonly ProfileAdvance[];
  /** Set it against one of this customer's invoices. Absent where
   *  nobody may, and not offered on an advance with nothing left. */
  onApply?: (advance: ProfileAdvance) => void;
  /** Raise a refund voucher against one. Absent where nobody may. */
  onRefund?: (advance: ProfileAdvance) => void;
  /** Save the receipt voucher's PDF. Works with nothing connected, which
   *  is why it is offered beside the send and not behind it. */
  onDownload?: (advance: ProfileAdvance) => void;
  /** Send it to the customer again — or for the first time, when the
   *  send at issue failed for want of a mailbox. */
  onSend?: (advance: ProfileAdvance) => void;
  /** The one being worked on, so its buttons can say so. */
  busyId?: string;
}) {
  if (advances.length === 0) {
    return (
      <div className="stack">
        <div className="pt-section-title">Advances received</div>
        <p className="muted" style={{ margin: 0 }}>
          No advance has been taken from this customer.
        </p>
      </div>
    );
  }

  const held = advances.reduce((sum, a) => sum + left(a), 0);
  const currency = advances[0]?.currency || "INR";
  const oneCurrency = new Set(advances.map((a) => a.currency || "INR")).size === 1;

  return (
    <div className="stack">
      <div className="pt-section-title">
        Advances received
        <span className="muted"> · {advances.length}</span>
        {held > 0 && oneCurrency
          ? <span className="muted"> · {moneyList(held, currency)} still held</span>
          : null}
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Receipt voucher</th>
              <th>Received</th>
              <th>How</th>
              <th className="num">Amount</th>
              <th className="num">Left</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {advances.map((a) => {
              const over = left(a) <= 0;
              return (
                <tr key={a.id}>
                  <td data-label="Receipt voucher" className="mono">
                    {a.number}
                    {a.state && a.state !== "issued" ? (
                      <div><span className={`chip ${TONE[a.state] ?? "neutral"}`}>{a.state}</span></div>
                    ) : null}
                    {/* The refund voucher that answered it, where one did:
                        the two documents belong together on the page as
                        they do in the customer's file. */}
                    {a.refundNumber ? (
                      <div className="muted doc-paid">refunded on {a.refundNumber}</div>
                    ) : null}
                    {/* WHAT THIS MONEY PAID FOR. Asked for: a receipt
                        should be against a proforma or an invoice. The
                        number is printed from the receipt's own copy,
                        not looked up — a receipt stays readable whatever
                        becomes of the document it names. */}
                    {a.against?.number ? (
                      <div className="muted">
                        against {a.against.kind === "invoice" ? "invoice" : "proforma"} {a.against.number}
                      </div>
                    ) : null}
                  </td>
                  <td data-label="Received">{fmtDate(a.receivedOn)}</td>
                  <td data-label="How">
                    {a.method || "—"}
                    {a.reference ? <div className="muted doc-paid">{a.reference}</div> : null}
                  </td>
                  <td data-label="Amount" className="num">{moneyList(a.amount, a.currency)}</td>
                  <td data-label="Left" className="num strong">
                    {over ? "—" : moneyList(left(a), a.currency)}
                  </td>
                  <td className="num">
                    <div className="row-tight" style={{ justifyContent: "flex-end" }}>
                      {/* THE DOCUMENT, WHATEVER ELSE IS BROKEN. A voucher
                          whose send failed had no way at all to reach the
                          customer; this one needs no mailbox, no provider
                          and no network. */}
                      {onDownload ? (
                        <button type="button" className="row-open" onClick={() => onDownload(a)}>
                          Download
                        </button>
                      ) : null}
                      {onSend ? (
                        <button
                          type="button"
                          className="row-open"
                          disabled={busyId === a.id}
                          onClick={() => onSend(a)}
                        >
                          {busyId === a.id ? "Sending…" : "Send again"}
                        </button>
                      ) : null}
                      {/* Offered only where there is something to give back.
                          A button that explains itself by failing is worse
                          than one that is not there. */}
                      {/* THE RESOLUTION, FIRST. An advance that is still
                          held and an invoice that is still owed is the
                          case this account panel exists to show, and
                          until now it was the one thing it could not
                          act on. It sits before Refund because applying
                          it is the ordinary ending and a refund is the
                          exception. */}
                      {onApply && !over ? (
                        <button
                          type="button"
                          className="row-open"
                          disabled={busyId === a.id}
                          onClick={() => onApply(a)}
                        >
                          {busyId === a.id ? "Applying…" : "Apply to an invoice"}
                        </button>
                      ) : null}
                      {onRefund && !over ? (
                        <button type="button" className="row-open" onClick={() => onRefund(a)}>
                          Refund
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
