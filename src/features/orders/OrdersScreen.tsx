import { useMemo, useState } from "react";
import { Presence } from "../../components/Presence";
import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Empty, Input, Meter, Tabs } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { Modal } from "../../components/Modal";
import { CostPanel } from "../quotations/CostPanel";
import { AttachmentsPanel } from "../attachments/AttachmentsPanel";
import { ORDER_STAGES, orderStageOf, type OrderStageId } from "../../domain/orders/stages";
import { DEFAULT_PREFIX, buildDocNumber, fyLabel } from "../../domain/numbering/docNumber";
import { nextDocNumber } from "../../data/docNumber";
import { OBJ_TYPE } from "../../domain/documents/objType";
import { orderFulfilment, type Challan } from "../../domain/orders/fulfilment";
import { newChallan, suggestedStage, type DeliveryChallan, type SalesOrder } from "../../domain/orders/create";
import { computeDocument } from "../../domain/tax/compute";
import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import { SendWhatsAppDialog } from "../whatsapp/SendWhatsAppDialog";
import { WHATSAPP_FOR, notifyWhatsApp } from "../../data/whatsapp";

export interface OrdersScreenProps {
  /** Show one order on arrival (from the header search). */
  focusNumber?: string;
  orders: SalesOrder[];
  challans: DeliveryChallan[];
  settings: Record<string, unknown>;
  /** Who is looking — a file they attach is uploaded as them. */
  currentUser: { id: string; name: string; role?: string };
  onChange: (orders: SalesOrder[], challans: DeliveryChallan[], settings: Record<string, unknown>) => void;
  /** Catches this browser up with a counter the database has just advanced.
   *  Local only — it writes nothing back. */
  onSettingsNote?: (settings: Record<string, unknown>) => void;
  /** Which company's WhatsApp account an approved message goes out on. */
  companyId?: string | null;
}

export function OrdersScreen({ orders, challans, settings, currentUser, onChange, onSettingsNote, focusNumber, companyId }: OrdersScreenProps) {
  const toast = useToast();
  const [stage, setStage] = useState<string>(focusNumber ? "all" : "open");
  const [query, setQuery] = useState(focusNumber ?? "");
  const [files, setFiles] = useState<SalesOrder | null>(null);
  /* WHAT THIS ORDER MADE. Admin only, and the button is not drawn for
     anyone else — a disabled one would say there is a figure here being
     kept from you, which is louder than not mentioning it. */
  const [profitOf, setProfitOf] = useState<SalesOrder | null>(null);
  const isAdmin = currentUser.role === "Admin";
  /* The order a WhatsApp message is being sent about. Held rather than a
     flag, because the dialog reads the order it was opened on. */
  const [waOrder, setWaOrder] = useState<SalesOrder | null>(null);
  const sellerState = ((settings["company"] as { state?: string })?.state) ?? "Delhi";

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((o) => {
      if (stage === "open" && !orderStageOf(o.stage).open) return false;
      if (stage !== "open" && stage !== "all" && o.stage !== stage) return false;
      if (!q) return true;
      return [o.number, o.billName, o.poNumber].some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [orders, stage, query]);

  const setStageOf = (order: SalesOrder, next: OrderStageId) => {
    onChange(orders.map((o) => (o.id === order.id ? { ...o, stage: next, updatedAt: Date.now() } : o)), challans, settings);
    toast(`${order.number} moved to ${orderStageOf(next).label}.`, "good");

    /* DELIVERED IS THE MOMENT THE CUSTOMER CARES ABOUT, so it is the one
       that writes to them — if they have agreed and the company has switched
       that message on, which it has not until somebody does.

       Not awaited and never able to fail: the stage change is already saved
       above, and `notifyWhatsApp` does not throw. The server refuses a second
       copy of the same message about the same order on the same day, so
       moving an order out of Delivered and back does not message them
       twice. */
    if (next === "delivered" && companyId) {
      void notifyWhatsApp({
        companyId,
        template: "order_delivered",
        recordType: "order",
        recordId: order.id,
        customerId: order.customerId || undefined,
        trigger: "order marked delivered",
      });
    }
  };

  const raiseChallan = async (order: SalesOrder) => {
    const dc = newChallan(order, challans as Challan[], settings as { dispatchPrefix?: string; dispatchSeq?: number });
    if (!dc.items.length) {
      toast("Everything on this order has already been dispatched.", "warn");
      return;
    }
    /* The dispatch counter is advanced by the database, for the same reason
       every other document counter is: `settings` is writable only by an
       admin or a manager, so the browser's bump was silently rejected for
       everybody else and two challans came out with one number. */
    const now = new Date();
    const seq = await nextDocNumber(OBJ_TYPE.delivery, fyLabel(now), "dispatch", Number(settings["dispatchSeq"]) || 1);
    const numbered = { ...dc, number: buildDocNumber(String(settings["dispatchPrefix"] ?? DEFAULT_PREFIX.dispatch), seq, now) };
    onChange(orders, [numbered, ...challans], settings);
    onSettingsNote?.({ ...settings, dispatchSeq: seq + 1 });
    toast(`Challan ${numbered.number} raised for ${numbered.items.length} pending line${numbered.items.length === 1 ? "" : "s"}.`, "good");
  };

  return (
    <main className="page">
      <PageHead
        title="Sales orders"
        sub={`${orders.filter((o) => orderStageOf(o.stage).open).length} still open.`}
      />

      <Card padded={false}>
        <div style={{ padding: "0 var(--gap-wide)" }}>
          <Tabs
            active={stage}
            onChange={setStage}
            tabs={[
              { id: "open", label: "Open", count: orders.filter((o) => orderStageOf(o.stage).open).length },
              { id: "all", label: "All", count: orders.length },
              ...ORDER_STAGES.map((s) => ({
                id: s.id, label: s.label, count: orders.filter((o) => o.stage === s.id).length,
              })),
            ]}
          />
        </div>

        <div className="row wrap" style={{ padding: "var(--gap) var(--gap-wide)" }}>
          <Input style={{ maxWidth: 280 }} placeholder="Search order, customer, PO…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <span className="grow" />
          <span className="field-hint">{shown.length} shown</span>
        </div>

        {shown.length === 0 ? (
          <Empty title="No orders here" body="A sales order is raised when a proforma is marked Paid." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 4 }} />
                  <th>Order</th>
                  <th>Customer</th>
                  <th>PO</th>
                  <th>Date</th>
                  <th>Stage</th>
                  <th style={{ minWidth: 130 }}>Dispatched</th>
                  <th className="num">Value</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((o) => {
                  const f = orderFulfilment(o, challans as Challan[]);
                  const totals = computeDocument(o, sellerState);
                  const stageInfo = orderStageOf(o.stage);
                  const suggest = suggestedStage(o.stage, f.pct);
                  return (
                    <tr key={o.id} className={suggest ? "needs-warn" : undefined}>
                      <td className="edge-cell" />
                      <td data-head className="mono strong">{o.number}</td>
                      <td data-label="Customer" className="strong">{o.billName}</td>
                      <td data-label="PO" className="muted">{o.poNumber || "—"}</td>
                      <td data-label="Date" className="muted">{fmtDate(o.date)}</td>
                      <td data-label="Stage"><Chip tone={stageInfo.tone}>{stageInfo.label}</Chip></td>
                      <td data-label="Dispatched" data-block>
                        <Meter pct={f.pct} tone={f.pct === 100 ? "good" : undefined} />
                        <div className="field-hint">{f.dispatched} of {f.ordered} units</div>
                      </td>
                      <td data-label="Value" className="num strong">{moneyList(totals.grand, o.currency)}</td>
                      <td data-actions>
                        <span className="row-tight">
                          {suggest ? (
                            <Button size="sm" tone="default" onClick={() => setStageOf(o, suggest)}>
                              Move to {orderStageOf(suggest).label}
                            </Button>
                          ) : null}
                          {f.remaining > 0 && stageInfo.open ? (
                            <Button size="sm" tone="quiet" onClick={() => raiseChallan(o)}>New challan</Button>
                          ) : null}
                          {/* The customer's own PO, the signed delivery note,
                              the site photo — the paperwork an order collects
                              that is not a document this CRM produced. */}
                          <Button size="sm" tone="quiet" onClick={() => setFiles(o)}>Files</Button>
                          {/* Tells the customer it has been delivered, or
                              that their licence keys have gone out, in the
                              approved wording. Shows it first; sends only on
                              confirming. Needs their permission, which the
                              dialog says plainly when it is missing. */}
                          <Button size="sm" tone="quiet" onClick={() => setWaOrder(o)}>WhatsApp</Button>
                          {/* The order is where the money was actually
                              made: the quotation was an offer and the
                              proforma a request, but this one shipped.
                              Costs reach it on their own — they follow the
                              deal from the quotation (087) — so for most
                              orders this opens on a finished figure with
                              nothing to type. */}
                          {isAdmin ? (
                            <Button size="sm" tone="quiet" onClick={() => setProfitOf(o)}>Profit</Button>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="field-hint" style={{ marginTop: "var(--gap-wide)" }}>
        Stage changes are suggested from what has actually shipped, never applied on their own —
        an order can be fully dispatched and still not delivered.
      </p>

      {waOrder ? (
        <SendWhatsAppDialog
          open
          onClose={() => setWaOrder(null)}
          companyId={companyId ?? null}
          templates={WHATSAPP_FOR["order"] ?? []}
          recordType="order"
          recordId={waOrder.id}
          customerId={waOrder.customerId || undefined}
        />
      ) : null}

      <Presence value={profitOf}>
        {(order, open) => (
          <Modal
            open={open}
            side
            title={`Cost and profit — ${order.number}`}
            description={order.billName || "This order"}
            onClose={() => setProfitOf(null)}
          >
            <CostPanel
              docType="order"
              docId={order.id}
              items={order.items}
              currency={order.currency}
              role={currentUser.role}
            />
          </Modal>
        )}
      </Presence>

      <Presence value={files}>
        {(order, open) => (
          <Modal
            open={open}
            side
            title={`Files — ${order.number}`}
            description={`${order.billName || "This order"}${order.poNumber ? ` · their PO ${order.poNumber}` : ""}`}
            onClose={() => setFiles(null)}
          >
            <AttachmentsPanel
              framed={false}
              recordType="order"
              recordId={order.id}
              ownerId={order.ownerId}
              currentUser={currentUser}
            />
          </Modal>
        )}
      </Presence>
    </main>
  );
}
