import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import type { Statement } from "../../domain/customers/ledger";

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
export function StatementPanel({ statement }: { statement: Statement }) {
  const { rows, currency, invoiced, received, outstanding, writtenOff, advanceHeld } = statement;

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
        </p>
      )}

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Particulars</th>
              <th className="num">Charged</th>
              <th className="num">Received</th>
              {mixed ? null : <th className="num">Balance</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Date">{r.on ? fmtDate(r.on) : "—"}</td>
                <td data-label="Particulars">
                  {r.label}
                  {r.writtenOff ? <> <span className="chip neutral">written off</span></> : null}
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
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
