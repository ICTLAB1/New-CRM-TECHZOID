import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip, Empty, Field, Textarea } from "../../components/primitives";
import { Modal } from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { fmtCurrency } from "../../domain/currency/format";
import { computeDocument } from "../../domain/tax/compute";
import type { Role } from "../../domain/analytics/scope";
import { mayDecidePoApproval } from "../../domain/purchasing/poApproval";
import {
  approvalErrorMessage, decidePoApproval, notifyPoApproval, poApprovalQueue, readPurchaseOrders,
  type PoApprovalRow,
} from "../../data/poApproval";

/**
 * The purchase orders waiting for a director.
 *
 * WHAT THE ADMIN IS SHOWN IS THE ORDER, NOT THE REQUEST. The request row
 * carries no amount on purpose — an amount submitted by a browser is an
 * amount that browser chose, and "please approve this ₹10,000 order"
 * against an order for ₹10,00,000 is the exact failure this feature
 * exists to prevent. The live purchase order is read here and totalled
 * with the same arithmetic the editor used, so the figure on this screen
 * is the figure on the document.
 *
 * Deciding is refused to everyone but an Admin by the database. The
 * buttons are hidden for a Manager rather than shown and failing,
 * because a button that cannot work is a worse answer than no button.
 */

interface Props {
  company: string;
  role: Role;
  /** Which state the company's documents are issued from, for the tax split. */
  sellerState: string;
}

export function PoApprovalsTable({ company, role, sellerState }: Props) {
  const toast = useToast();
  const canDecide = mayDecidePoApproval(role);

  const [queue, setQueue] = useState<PoApprovalRow[]>([]);
  const [orders, setOrders] = useState<Map<string, Record<string, unknown>>>(new Map());
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [deciding, setDeciding] = useState<{ row: PoApprovalRow; as: "approved" | "rejected" } | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const rows = await poApprovalQueue(company, "pending");
      setQueue(rows);
      setOrders(await readPurchaseOrders(rows.map((r) => r.poId)));
    } catch (e) {
      setError((e as Error)?.message || "The purchase orders could not be read.");
    }
    setBusy(false);
  }, [company]);

  useEffect(() => { void load(); }, [load]);

  /* The figures, from the order itself. An order that has been deleted
     since it was sent shows as nothing rather than as zero, because zero
     is a number somebody might approve. */
  const figures = (row: PoApprovalRow) => {
    const doc = orders.get(row.poId);
    if (!doc) return null;
    const items = Array.isArray(doc["items"]) ? (doc["items"] as unknown[]) : [];
    const totals = computeDocument(
      { ...doc, billState: String(doc["vendorState"] ?? "") } as Parameters<typeof computeDocument>[0],
      sellerState,
    );
    return {
      supplier: String(doc["vendorName"] ?? "") || "—",
      currency: String(doc["currency"] ?? "INR"),
      lines: items.length,
      grand: totals.grand,
    };
  };

  const decide = async () => {
    if (!deciding) return;
    setSaving(true);
    try {
      await decidePoApproval(deciding.row.id, deciding.as, note);
      /* After the decision, never instead of it: a disconnected mailbox
         must not stop an Admin approving an order. */
      const told = await notifyPoApproval(deciding.row.id);
      const quiet = !told.sent && told.reason && told.reason !== "nobody to tell"
        ? ` (nobody could be emailed: ${told.reason})` : "";
      toast(
        (deciding.as === "approved" ? "Approved." : "Rejected, and the reason has gone back.") + quiet,
        quiet ? "warn" : "good",
      );
      setDeciding(null);
      setNote("");
      await load();
    } catch (e) {
      toast(approvalErrorMessage(e), "bad");
    }
    setSaving(false);
  };

  if (error) return <div className="notice notice-bad"><span>{error}</span></div>;

  if (!queue.length && !busy) {
    return (
      <Empty
        title="No purchase orders waiting"
        body="When somebody sends a purchase order for approval it lands here. Nothing can go to a supplier until an Admin approves it."
      />
    );
  }

  const open = deciding ? figures(deciding.row) : null;

  return (
    <>
      <Card padded={false}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Purchase order</th>
                <th>Supplier</th>
                <th className="num">Lines</th>
                <th className="num">Value</th>
                <th>Asked</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {queue.map((row) => {
                const f = figures(row);
                return (
                  <tr key={row.id}>
                    <td data-label="Purchase order">
                      <div className="strong">{row.poNumber || row.poId}</div>
                      <div className="muted">
                        {row.requestedAt ? new Date(row.requestedAt).toLocaleDateString() : ""}
                      </div>
                    </td>
                    <td data-label="Supplier">
                      <div>{f ? f.supplier : <Chip tone="bad">Order no longer exists</Chip>}</div>
                      {row.requestNote ? <div className="muted">{row.requestNote}</div> : null}
                    </td>
                    <td data-label="Lines" className="num">{f ? f.lines : "—"}</td>
                    <td data-label="Value" className="num">
                      {f ? <span className="strong">{fmtCurrency(f.grand, f.currency)}</span> : "—"}
                    </td>
                    <td data-label="Asked"><Chip tone="warn">Waiting</Chip></td>
                    <td className="row-tight">
                      {canDecide && f ? (
                        <>
                          <Button size="sm" tone="primary"
                            onClick={() => { setNote(""); setDeciding({ row, as: "approved" }); }}>
                            Approve
                          </Button>
                          <Button size="sm" tone="danger"
                            onClick={() => { setNote(""); setDeciding({ row, as: "rejected" }); }}>
                            Reject
                          </Button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal
        open={deciding !== null}
        onClose={() => setDeciding(null)}
        title={deciding?.as === "rejected" ? "Reject this purchase order" : "Approve this purchase order"}
        footer={
          <>
            <Button tone="quiet" onClick={() => setDeciding(null)}>Cancel</Button>
            <Button
              tone={deciding?.as === "rejected" ? "danger" : "primary"}
              disabled={saving || (deciding?.as === "rejected" && !note.trim())}
              onClick={decide}
            >
              {deciding?.as === "rejected" ? "Reject" : "Approve"}
            </Button>
          </>
        }
      >
        {open ? (
          <p>
            <span className="strong">{deciding?.row.poNumber}</span> to{" "}
            <span className="strong">{open.supplier}</span>, {open.lines}{" "}
            {open.lines === 1 ? "line" : "lines"},{" "}
            <span className="strong">{fmtCurrency(open.grand, open.currency)}</span>.
          </p>
        ) : null}
        <p className="muted">
          {deciding?.as === "rejected"
            ? "Say why. It goes back to whoever raised it, and it is kept on the record."
            : "Your name, the time and a reference go on the record and are printed on the purchase order. If the order has been changed since it was sent, this will be refused and it will have to be sent again."}
        </p>
        <Field
          label={deciding?.as === "rejected" ? "Why it is rejected" : "Note"}
          hint={deciding?.as === "rejected" ? "Required." : "Optional."}
        >
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </Modal>
    </>
  );
}
