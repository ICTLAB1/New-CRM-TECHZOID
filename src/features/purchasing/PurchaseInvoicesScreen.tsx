import { useEffect, useMemo, useState } from "react";
import { Confirm } from "../../components/Modal";
import { DELETE_IS_ADMIN_ONLY, mayDelete } from "../../domain/permissions/mayDelete";
import { IndianRupee } from "lucide-react";

import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Empty, Field, Input, Select } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import { attachmentUrl, listAttachments } from "../../data/attachments";
import {
  cancelPurchaseBill, deletePurchaseBill, listPurchaseBills, payPurchaseBill, purchaseBillsAvailable,
} from "../../data/purchaseBills";
import {
  outstandingOf, payablesByVendor, taxShape, type PurchaseBill,
} from "../../domain/purchasing/purchaseBill";
import { ChooseOrderDialog, type OrderChoice } from "./ChooseOrderDialog";
import { PurchaseBillDialog } from "./PurchaseBillDialog";
import { MatchChip, MatchNotice, matchFor, type MatchableOrder } from "./MatchNotice";
import { POPUP_BLOCKED, openPendingTab } from "../../app/openTab";

/**
 * Every vendor invoice, in one place, against the order it answers.
 *
 * ── ASKED FOR ────────────────────────────────────────────────────────
 *
 * "तो सारे इनवॉइसेस एक ही जगह पे होने चाहिए एज पर द परचेज ऑर्डर."
 *
 * The accountant's screen. What was bought, under which purchase order,
 * what it came to, what is still owed, and the file to download and key
 * into Tally. Before this the bills lived in whoever's mailbox they
 * arrived in.
 *
 * ── WHAT IS OWED IS WORKED OUT, NOT TYPED ────────────────────────────
 *
 * Every figure on this screen comes from the stored payments, through
 * the same functions the rest of the CRM uses. A payables total somebody
 * can type is a payables total that disagrees with the bank.
 */

type Filter = "unpaid" | "all" | "disputed";

export function PurchaseInvoicesScreen({ companyId, currentUser, settings, purchaseOrders = [], onOpenOrders }: {
  companyId: string | null;
  currentUser: { id: string; name: string; role?: string };
  /** Only read for the accountant's address, which the filing dialog
      sends the invoice on to. */
  settings?: Record<string, unknown>;
  /* ── FILING A BILL FROM HERE ──────────────────────────────────────
     The rule is unchanged: a vendor invoice answers a purchase order,
     and there is still no path that files one answering nothing. What
     changed is the ROUTE. This screen used to say "they are uploaded
     from the purchase order they answer" and then give nobody a way to
     reach one — correct, and a dead end. Reported: "no option to
     upload invoices".

     So the orders come in, the picker asks which one, and the same
     dialog the Purchase orders screen opens does the filing. */
  purchaseOrders?: readonly (OrderChoice & MatchableOrder)[];
  /** Takes them to Purchase orders, when there is none to bill against. */
  onOpenOrders?: () => void;
}) {
  const toast = useToast();
  const [bills, setBills] = useState<PurchaseBill[] | null>(null);
  const [problem, setProblem] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("unpaid");
  const [reloads, setReloads] = useState(0);
  const [paying, setPaying] = useState<PurchaseBill | null>(null);
  /* Asked for separately, and never assumed: an outright delete is
     confirmed by name, because there is nothing to undo it with. */
  const [deleting, setDeleting] = useState<PurchaseBill | null>(null);
  /* The filed bill being corrected. The order it answers comes from
     the bill itself, so an invoice can be opened straight from this
     list without going back through "which purchase order is this". */
  const [editing, setEditing] = useState<PurchaseBill | null>(null);
  /* Two steps, deliberately: which order, then the bill against it. */
  const [choosing, setChoosing] = useState(false);
  const [billing, setBilling] = useState<OrderChoice | null>(null);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let live = true;
    setProblem("");
    if (!purchaseBillsAvailable()) {
      setBills([]);
      setProblem("Vendor invoices need a deployed workspace — there is nowhere to keep the files here.");
      return;
    }
    void listPurchaseBills(companyId)
      .then((rows) => { if (live) setBills(rows); })
      .catch((err) => {
        if (!live) return;
        setBills([]);
        setProblem(err instanceof Error ? err.message : String(err));
      });
    return () => { live = false; };
  }, [companyId, reloads]);

  const shown = useMemo(() => {
    const all = bills ?? [];
    const text = query.trim().toLowerCase();
    return all
      .filter((b) => (filter === "all" ? true
        : filter === "disputed" ? b.status === "disputed"
        : b.status === "open"))
      .filter((b) => !text || [b.invoiceNo, b.vendorName, b.poNumber, b.vendorGstin]
        .some((v) => v.toLowerCase().includes(text)));
  }, [bills, query, filter]);

  /* WHAT IS OWED TO WHOM, from the same bills the table shows — never a
     second count that could disagree with it. */
  const payables = useMemo(() => payablesByVendor(bills ?? []), [bills]);

  /** Open the vendor's own file. Signed and short-lived, so it is fetched
   *  on demand rather than held as a link in the page. */
  const openFile = async (bill: PurchaseBill) => {
    /* Claimed on the click, before the two round trips below: see
       openTab.ts. The old call sat after both and was refused. */
    const tab = openPendingTab();
    setBusy(bill.id);
    try {
      const files = await listAttachments("purchase_bill", bill.id);
      const invoice = files.find((f) => f.kind === "Vendor invoice") ?? files[0];
      if (!invoice) {
        tab.close();
        toast(`No file is attached to ${bill.invoiceNo} yet.`, "warn");
        return;
      }
      const url = await attachmentUrl(invoice);
      if (!tab.opened) { toast(POPUP_BLOCKED, "warn"); return; }
      tab.go(url);
    } catch (err) {
      tab.close();
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setBusy("");
    }
  };

  const total = (pick: (b: PurchaseBill) => number) => {
    const currencies = new Set(shown.filter((b) => b.status !== "cancelled").map((b) => b.currency));
    if (currencies.size > 1) return "more than one currency";
    const only = [...currencies][0] ?? "INR";
    return moneyList(
      shown.filter((b) => b.status !== "cancelled").reduce((sum, b) => sum + pick(b), 0),
      only,
    );
  };

  return (
    <main className="page">
      <PageHead
        title="Vendor invoices"
        sub="Every bill received, against the purchase order it answers. The file is what your accountant downloads."
      />

      {problem ? <div className="notice notice-bad"><span>{problem}</span></div> : null}

      {payables.length > 0 ? (
        <Card title="Owed to vendors">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Vendor</th>
                  <th>Bills</th>
                  <th>Oldest</th>
                  <th className="num">Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {payables.map((v) => (
                  <tr key={`${v.vendorName}:${v.currency}`}>
                    <td data-label="Vendor"><strong>{v.vendorName}</strong></td>
                    <td data-label="Bills">{v.bills}</td>
                    <td data-label="Oldest">{v.oldest ? fmtDate(v.oldest) : "—"}</td>
                    <td data-label="Outstanding" className="num">
                      {moneyList(v.outstanding, v.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <Card
        title="Invoices received"
        actions={
          <span className="row-tight">
            {bills && bills.length > 0 ? <Chip tone="neutral">{shown.length} shown</Chip> : null}
            <Button tone="primary" size="sm" onClick={() => setChoosing(true)}>
              File an invoice
            </Button>
          </span>
        }
      >
        <div className="grid grid-2">
          <Field label="Search">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Invoice number, vendor, PO number, GSTIN"
            />
          </Field>
          <Field label="Show">
            <Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
              <option value="unpaid">Still to pay</option>
              <option value="disputed">Disputed</option>
              <option value="all">Everything</option>
            </Select>
          </Field>
        </div>

        {bills === null ? (
          <p className="muted">Reading the invoices…</p>
        ) : shown.length === 0 ? (
          <Empty
            title="Nothing here"
            body={(bills.length === 0)
              ? "No vendor invoice has been filed yet. Every one is filed against the purchase order it answers."
              : "No invoice matches that."}
            action={bills.length === 0
              ? <Button tone="primary" onClick={() => setChoosing(true)}>File an invoice</Button>
              : undefined}
          />
        ) : (
          <>
            <p className="muted">
              {total((b) => b.total)} billed · <strong>{total(outstandingOf)} still to pay</strong>
            </p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Vendor</th>
                    <th>Against</th>
                    <th>Date</th>
                    <th className="num">Total</th>
                    <th className="num">Outstanding</th>
                    <th>Status</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((b) => (
                    <tr key={b.id}>
                      <td data-label="Invoice" className="mono">
                        {/* REPORTED: "not able to open invoice as there is no
                            clicking option to open or edit it." The only way
                            in was a button labelled "File", off at the end of
                            the row — which reads as a noun and sat where
                            nobody looks. The invoice number is what somebody
                            actually goes to click. */}
                        <button
                          type="button"
                          className="row-open"
                          disabled={busy === b.id}
                          title={`Open the file attached to ${b.invoiceNo}`}
                          onClick={() => void openFile(b)}
                        >
                          {b.invoiceNo}
                        </button>
                        <div className="muted">{taxShape(b)}</div>
                      </td>
                      <td data-label="Vendor">
                        {b.vendorName}
                        {b.vendorGstin ? <div className="muted mono">{b.vendorGstin}</div> : null}
                      </td>
                      {/* THE ORDER IT ANSWERS. The whole point: no bill
                          here exists without one. */}
                      <td data-label="Against" className="mono">{b.poNumber || "—"}</td>
                      <td data-label="Date">{fmtDate(b.invoiceDate)}</td>
                      <td data-label="Total" className="num">{moneyList(b.total, b.currency)}</td>
                      <td data-label="Outstanding" className="num">
                        {b.status === "cancelled" ? "—" : moneyList(outstandingOf(b), b.currency)}
                      </td>
                      <td data-label="Status">
                        {/* ORDERED, RECEIVED, BILLED. On the row so a
                            list can be scanned without opening
                            anything; in full on the payment dialog,
                            where money actually leaves. */}
                        <MatchChip match={matchFor(purchaseOrders.find((o) => o.id === b.poId), bills ?? [])} />{" "}
                        <span className={`chip ${b.status === "paid" ? "good"
                          : b.status === "disputed" ? "bad"
                          : b.status === "cancelled" ? "neutral" : "accent"}`}>
                          {b.status}
                        </span>
                      </td>
                      <td data-label="" className="row-tight">
                        <button
                          type="button"
                          className="row-open"
                          disabled={busy === b.id}
                          title={`Open the file attached to ${b.invoiceNo}`}
                          onClick={() => void openFile(b)}
                        >
                          {busy === b.id ? "Opening…" : "Open"}
                        </button>
                        {b.status === "open" || b.status === "disputed" ? (
                          <button
                            type="button"
                            className="row-open"
                            title={`Record a payment against ${b.invoiceNo}`}
                            onClick={() => setPaying(b)}
                          >
                            Pay
                          </button>
                        ) : null}
                        {/* CORRECTING WHAT WAS FILED. Cancelled bills are
                            left out: a cancelled invoice is a statement
                            that it should not have been filed, and
                            editing one would resurrect a record the
                            books have accounted for. */}
                        {b.status !== "cancelled" ? (
                          <button
                            type="button"
                            className="row-open"
                            title={`Correct the figures on ${b.invoiceNo}`}
                            onClick={() => setEditing(b)}
                          >
                            Edit
                          </button>
                        ) : null}
                        {/* DELETE IS ADMIN-ONLY and deliberately last.
                            Cancel is the ordinary way to undo a bill —
                            it keeps the number and the trail — so this
                            is for the row that should never have
                            existed. Hidden rather than disabled for
                            everyone else: a button that refuses reads
                            as a fault in the CRM. The database refuses
                            it too, whatever the browser shows. */}
                        {mayDelete(currentUser) ? (
                          <button
                            type="button"
                            className="row-open danger"
                            disabled={busy === b.id}
                            title={`Delete ${b.invoiceNo} outright. Cancel instead to keep it on the record.`}
                            onClick={() => setDeleting(b)}
                          >
                            Delete
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {/* NAMED, not "are you sure". The invoice number and the
          vendor are what tell two rows apart in a list of forty, and
          this is the one action with nothing to undo it. */}
      <Confirm
        open={!!deleting}
        title="Delete this vendor invoice?"
        body={<>
          <strong>{deleting?.invoiceNo || "This invoice"}</strong>
          {deleting?.vendorName ? <> from {deleting.vendorName}</> : null} will be
          removed completely, along with its payment history. There is no undo.
          <br /><br />
          To keep it on the record instead, close this and cancel the invoice —
          that keeps its number and its trail, which is what an auditor expects.
        </>}
        confirmLabel="Delete for good"
        tone="danger"
        onConfirm={() => {
          const bill = deleting;
          setDeleting(null);
          if (!bill) return;
          void (async () => {
            setBusy(bill.id);
            try {
              await deletePurchaseBill(bill);
              /* Re-read rather than splice the row out: a delete the
                 database refused would otherwise vanish from the screen
                 and come back on the next load. */
              setReloads((n) => n + 1);
            } catch (e) {
              setProblem(e instanceof Error ? e.message : DELETE_IS_ADMIN_ONLY);
            } finally {
              setBusy("");
            }
          })();
        }}
        onCancel={() => setDeleting(null)}
      />

      <ChooseOrderDialog
        open={choosing}
        orders={purchaseOrders}
        bills={bills ?? []}
        onNewOrder={onOpenOrders ? () => { setChoosing(false); onOpenOrders(); } : undefined}
        onPick={(order) => { setChoosing(false); setBilling(order); }}
        onClose={() => setChoosing(false)}
      />

      {/* THE SAME DIALOG THE PURCHASE ORDERS SCREEN OPENS, with the order
          chosen a moment ago. One filing path, so the figures, the
          duplicate check and the attached file behave identically
          whichever screen somebody started from. */}
      {billing ? (
        <PurchaseBillDialog
          open
          order={{
            id: billing.id,
            number: String(billing.number ?? ""),
            vendorName: String(billing.vendorName ?? ""),
            vendorGstin: String(billing.vendorGstin ?? ""),
            currency: billing.currency,
          }}
          currentUser={{ id: currentUser.id, name: currentUser.name }}
          companyId={companyId}
          settings={settings}
          onClose={() => { setBilling(null); setReloads((n) => n + 1); }}
        />
      ) : null}

      {/* THE SAME DIALOG AS FILING, given the bill to correct. One form,
          so the duplicate check, the tax-shape warning and the reader
          behave identically whether an invoice is being filed or fixed. */}
      {editing ? (
        <PurchaseBillDialog
          open
          bill={editing}
          order={{
            id: editing.poId,
            number: editing.poNumber,
            vendorName: editing.vendorName,
            vendorGstin: editing.vendorGstin,
            currency: editing.currency,
          }}
          currentUser={{ id: currentUser.id, name: currentUser.name }}
          companyId={companyId}
          settings={settings}
          onClose={() => { setEditing(null); setReloads((n) => n + 1); }}
        />
      ) : null}

      {paying ? (
        <RecordPayment
          bill={paying}
          match={matchFor(purchaseOrders.find((o) => o.id === paying.poId), bills ?? [])}
          onClose={() => setPaying(null)}
          onDone={() => { setPaying(null); setReloads((n) => n + 1); }}
          onCancelBill={async (bill) => {
            try {
              await cancelPurchaseBill(bill);
              toast(`${bill.invoiceNo} cancelled. It stays on the record.`, "good");
              setPaying(null);
              setReloads((n) => n + 1);
            } catch (err) {
              toast(err instanceof Error ? err.message : String(err), "bad");
            }
          }}
          currentUser={currentUser}
        />
      ) : null}
    </main>
  );
}

/* ── paying one ────────────────────────────────────────────────────── */

function RecordPayment({ bill, match, onClose, onDone, onCancelBill, currentUser }: {
  bill: PurchaseBill;
  /** The three records compared, or null when the order has gone. */
  match: ReturnType<typeof matchFor>;
  onClose: () => void;
  onDone: () => void;
  onCancelBill: (bill: PurchaseBill) => void;
  currentUser: { id: string; name: string };
}) {
  const toast = useToast();
  const owed = outstandingOf(bill);
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState("Bank Transfer / NEFT / RTGS");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  const paid = (() => {
    const typed = Number(amount.trim());
    /* Blank means all of it: the common case is paying the bill, and
       retyping a figure already on screen is how the two come to
       disagree. */
    return amount.trim() ? (Number.isFinite(typed) ? Math.round(typed * 100) / 100 : 0) : owed;
  })();

  const save = async () => {
    if (paid <= 0) { toast("Enter what was paid.", "bad"); return; }
    if (paid > owed + 0.005) { toast("That is more than is outstanding on this bill.", "bad"); return; }
    setSaving(true);
    try {
      await payPurchaseBill(bill, {
        id: `pp${Date.now().toString(36)}`,
        date: on,
        amount: paid,
        method: method.trim(),
        reference: reference.trim(),
      });
      toast(`${moneyList(paid, bill.currency)} recorded against ${bill.invoiceNo}.`, "good");
      onDone();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="notice" style={{ marginTop: 14 }}>
      <div className="stack" style={{ width: "100%" }}>
        <strong>
          <IndianRupee size={14} /> Paying {bill.vendorName} · {bill.invoiceNo}
        </strong>
        <p className="muted" style={{ margin: 0 }}>
          {moneyList(owed, bill.currency)} outstanding, against {bill.poNumber || "no order"}.
          Recorded by {currentUser.name}.
        </p>
        {/* BEFORE THE AMOUNT BOX, DELIBERATELY. Somebody who has
            already typed the figure and reached for Record it is not
            going to read a warning underneath it. */}
        <MatchNotice match={match} />

        <div className="grid grid-2">
          <Field label="Amount" hint={amount.trim() ? undefined : `Blank pays all of it — ${moneyList(owed, bill.currency)}`}>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
              placeholder={String(owed)} />
          </Field>
          <Field label="Paid on">
            <Input type="date" value={on} onChange={(e) => setOn(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-2">
          <Field label="How">
            <Input value={method} onChange={(e) => setMethod(e.target.value)} />
          </Field>
          <Field label="Reference" hint="UTR, cheque number — optional.">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </div>
        <div className="row-tight">
          <Button tone="primary" loading={saving} onClick={() => void save()}>Record it</Button>
          <Button tone="quiet" onClick={onClose} disabled={saving}>Not now</Button>
          {/* CANCELLED, NOT DELETED. A bill entered in error stays on the
              record with its number accounted for. */}
          <Button tone="quiet" disabled={saving} onClick={() => onCancelBill(bill)}>
            Cancel this bill
          </Button>
        </div>
      </div>
    </div>
  );
}
