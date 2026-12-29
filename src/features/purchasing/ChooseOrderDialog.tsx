import { useMemo, useState } from "react";
import { splitBillable } from "../../domain/purchasing/stillBillable";
import { Button, Empty, Field, Input } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";

/**
 * Which purchase order is this invoice against?
 *
 * ── WHY A PICKER AND NOT AN UPLOAD BUTTON ────────────────────────────
 *
 * The rule the business asked for is that nothing is bought without a
 * purchase order, and every vendor invoice answers one:
 *
 *   "कुछ भी बाय करने के लिए परचेज ऑर्डर प्लेस करना होगा. उस परचेज ऑर्डर के
 *    अगेंस्ट जो भी इनवॉइस आएगा वो हमें अपलोड करना है परचेज सेक्शन में"
 *
 * So the Vendor invoices screen deliberately has no "add a bill" button:
 * a bill answering nothing is exactly what the rule forbids, and a
 * screen that offers one teaches people to file them that way.
 *
 * WHAT IT DID HAVE WAS A DEAD END. The empty state said bills are
 * uploaded from the purchase order they answer and then gave nobody a
 * way to reach one — correct, and useless. This picker keeps the rule
 * and removes the dead end: choose the order first, then file the bill
 * against it. The PO is still what the bill hangs off; it is only the
 * ROUTE that is new.
 */

export interface OrderChoice {
  id: string;
  number?: string;
  vendorName?: string;
  vendorGstin?: string;
  currency?: string;
  date?: string;
  grand?: number;
  status?: string;
}

export function ChooseOrderDialog({
  open, orders, bills = [], onPick, onClose, onNewOrder,
}: {
  open: boolean;
  orders: readonly OrderChoice[];
  /** Every invoice already filed, so a settled order can drop out. */
  bills?: readonly { poId: string; total?: number }[];
  onPick: (order: OrderChoice) => void;
  onClose: () => void;
  /** Takes them to the Purchase orders screen to raise one. */
  onNewOrder?: () => void;
}) {
  const [query, setQuery] = useState("");
  /* REPORTED: "once a PO is settled with invoice it must not show in
     the list to file an invoice." It used to filter on STATUS alone,
     which says whether an order was ever billable, not whether it still
     is — so a fully invoiced order sat here for ever beside the ones
     actually waiting. See domain/purchasing/stillBillable. */
  const [showSettled, setShowSettled] = useState(false);

  const { open: waiting, done: settled } = useMemo(
    () => splitBillable(orders, bills),
    [orders, bills],
  );
  const billable = showSettled ? [...waiting, ...settled] : waiting;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = !q
      ? billable
      : billable.filter((o) =>
        [o.number, o.vendorName, o.vendorGstin].some((v) => String(v ?? "").toLowerCase().includes(q)));
    /* Newest first: the order a bill is arriving against is nearly always
       a recent one, and a picker of two hundred in database order is a
       picker nobody uses. */
    return [...matches].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  }, [billable, query]);

  return (
    <Modal
      open={open}
      title="Which purchase order is this invoice against?"
      onClose={onClose}
      footer={<Button tone="default" onClick={onClose}>Cancel</Button>}
    >
      <p className="field-hint" style={{ marginTop: 0 }}>
        Every vendor invoice is filed against the order it answers, so the figures and the
        file hang off something that was actually ordered.
      </p>

      {/* NOTHING DISAPPEARS SILENTLY. Treating "has an invoice" as
          settled is a judgement, and an order billed in two parts with
          no value recorded would drop off after the first — so the ones
          taken out are counted, and can be put back. */}
      {settled.length > 0 ? (
        <p className="field-hint">
          {settled.length === 1
            ? "One order is already fully invoiced and is not shown."
            : `${settled.length} orders are already fully invoiced and are not shown.`}{" "}
          <button type="button" className="linkish" onClick={() => setShowSettled((v) => !v)}>
            {showSettled ? "Hide them" : "Show them anyway"}
          </button>
        </p>
      ) : null}

      {billable.length === 0 ? (
        <Empty
          title="No purchase order to bill against"
          body="Nothing has been ordered yet — or every order is a draft or cancelled. A vendor invoice always answers an order, so that comes first."
          action={onNewOrder ? <Button tone="primary" onClick={onNewOrder}>Go to purchase orders</Button> : undefined}
        />
      ) : (
        <>
          <Field label="Search">
            <Input
              autoFocus
              placeholder="Order number, vendor, GSTIN"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </Field>

          {shown.length === 0 ? (
            <Empty title="Nothing matches" body={`No purchase order matches “${query}”.`} />
          ) : (
            <div className="table-wrap" style={{ maxHeight: 360 }}>
              <table className="table">
                <thead>
                  <tr><th>Order</th><th>Vendor</th><th>Date</th><th className="num">Value</th><th /></tr>
                </thead>
                <tbody>
                  {shown.map((o) => (
                    <tr key={o.id}>
                      <td data-head className="strong">
                        <button type="button" className="row-open" onClick={() => onPick(o)}>
                          {o.number || "(no number)"}
                        </button>
                      </td>
                      <td data-label="Vendor">{o.vendorName || "—"}</td>
                      <td data-label="Date" className="muted">{fmtDate(o.date)}</td>
                      <td data-label="Value" className="num">
                        {Number(o.grand) > 0 ? moneyList(o.grand, o.currency) : "—"}
                      </td>
                      <td data-actions>
                        <Button size="sm" tone="quiet" onClick={() => onPick(o)}>File a bill</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
