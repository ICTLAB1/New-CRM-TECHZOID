import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import { DocumentsPanel } from "./DocumentsPanel";
import type { Settlement } from "../../domain/receipts/against";
import { StatementPanel } from "./StatementPanel";
import { AdvancesPanel } from "./AdvancesPanel";
import { paidAgainst } from "../../domain/customers/paidAgainst";
import { billsAgainst } from "../../domain/paymentTracker/against";
import type { OpenableSource } from "../../domain/customers/documents";
import type { LedgerRow } from "../../domain/customers/ledger";
import type { CustomerProfile } from "../../domain/customers/profile";

/**
 * Everything known about one customer, in the part of it being looked at.
 *
 * Sections appear only when they hold something — an empty "Opportunities"
 * heading tells you nothing and costs a scroll. The exception is anything
 * that could not be READ, which is said out loud: a section missing because
 * a query failed looks exactly like a section missing because there is
 * nothing in it, and those are opposite facts.
 *
 * IT USED TO RENDER ALL OF IT AT ONCE, which on a busy account was a page
 * and a half of scrolling to reach the renewals. The sheet above it now
 * puts tabs across the account and asks for one part at a time; the parts
 * themselves are unchanged, and `section="all"` still draws the lot for
 * anywhere that wants it whole.
 */

export type AccountSection =
  | "all" | "none" | "money" | "documents" | "products" | "renewals"
  | "people" | "activity" | "notes";

export function Customer360Panel({
  profile, unavailable = [], section = "all", onOpenDocument, onOpenBillFile, onCopyDocument, onRefundAdvance, onApplyAdvance,
  onDownloadAdvance, onSendAdvance, sendingAdvanceId, onRetractEntry, retractingId,
  onSendInvoice, sendingInvoiceId, onWhatsAppInvoice, onOpenInvoiceFile, settledBy,
}: {
  profile: CustomerProfile;
  unavailable?: string[];
  section?: AccountSection;
  onOpenDocument?: (source: OpenableSource, id: string) => void;
  /** Open the invoice PDF filed against a payment-tracker bill. */
  onOpenBillFile?: (billId: string, label: string) => void;
  /** Copy one of this customer's documents, as a fresh draft. */
  onCopyDocument?: (source: OpenableSource, id: string) => void;
  onRefundAdvance?: (advanceId: string) => void;
  /** Set an advance against one of this customer's invoices. */
  onApplyAdvance?: (advanceId: string) => void;
  onDownloadAdvance?: (advanceId: string) => void;
  onSendAdvance?: (advanceId: string) => void;
  /** The advance currently being sent, so its button can say so. */
  sendingAdvanceId?: string;
  /** Correct a wrong line on the statement. Absent for anyone who may not. */
  onRetractEntry?: (row: LedgerRow) => void;
  retractingId?: string;
  /** Send an invoice to the customer again, with its filed PDF attached. */
  onSendInvoice?: (row: LedgerRow) => void;
  sendingInvoiceId?: string;
  /** Send an invoice on WhatsApp, through the approved template. */
  onWhatsAppInvoice?: (row: LedgerRow) => void;
  /** Open the invoice PDF filed against a statement line. */
  onOpenInvoiceFile?: (row: LedgerRow) => void;
  /** What has been received against each document, by document id. */
  settledBy?: Map<string, Settlement>;
}) {
  const {
    contacts, documents, activities, licences, renewals, outstanding, statement,
    advances, deals, lost, notes,
  } = profile;
  const seats = licences.reduce((n, l) => n + (Number(l.seats) || 0), 0);
  /* "none" draws nothing at all: the tab showing is one of the sheet's
     own panels, and an empty stack above it is a gap that reads as a
     section that failed to load. */
  const show = (part: AccountSection) => section !== "none" && (section === "all" || section === part);
  const paid = paidAgainst(statement);
  /* WHICH INVOICE BILLED WHICH DOCUMENT, read off the statement rather
     than off the outstanding list: an invoice that has been PAID still
     billed that quotation, and a quotation that stopped saying so the
     moment the money arrived would be worse than one that never said
     it. */
  const billedBy = billsAgainst(
    statement.rows
      .filter((r) => r.kind === "invoice" && !!r.against?.id)
      .map((r) => ({ id: r.id, invoiceNo: r.invoiceNo, against: r.against })),
  );

  return (
    <div className="stack-wide">
      {unavailable.length > 0 ? (
        <p className="field-msg">
          Could not read: {unavailable.join(", ")}. Those sections are missing rather than empty.
        </p>
      ) : null}

      {/* WHAT IS OWED COMES FIRST. It is the one thing on this record that
          changes what you say when they pick up the phone. */}
      {show("money") && outstanding.bills.length > 0 ? (
        <div className="stack">
          <div className="pt-section-title">
            Outstanding
            {outstanding.currency
              ? <span className="muted"> · {moneyList(outstanding.total, outstanding.currency)}</span>
              : <span className="muted"> · more than one currency, not added together</span>}
          </div>
          <ul className="plain-list">
            {outstanding.bills.map((b) => (
              <li key={b.id}>
                <strong>{b.invoiceNo}</strong> · {moneyList(b.balance, b.currency)} · due {fmtDate(b.dueOn)}
                {b.daysOverdue > 0 ? <span className="bad"> · {b.daysOverdue}d overdue</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* The balance says how much; the statement says how it got there,
          which is the next thing asked and the only one that settles an
          argument about it. */}
      {show("money")
        ? (
          <StatementPanel
            statement={statement}
            onRetract={onRetractEntry}
            busyId={retractingId}
            onSendInvoice={onSendInvoice}
            sendingId={sendingInvoiceId}
            onWhatsAppInvoice={onWhatsAppInvoice}
            onOpenInvoiceFile={onOpenInvoiceFile}
            onOpenDocument={onOpenDocument}
          />
        )
        : null}

      {/* What we are holding of theirs, and the voucher each arrived on.
          Beside the statement rather than inside it: the statement says
          what happened, this says what is still ours to account for. */}
      {show("money") && advances.length > 0 ? (
        <AdvancesPanel
          advances={advances}
          onApply={onApplyAdvance ? (a) => onApplyAdvance(a.id) : undefined}
          onRefund={onRefundAdvance ? (a) => onRefundAdvance(a.id) : undefined}
          onDownload={onDownloadAdvance ? (a) => onDownloadAdvance(a.id) : undefined}
          onSend={onSendAdvance ? (a) => onSendAdvance(a.id) : undefined}
          busyId={sendingAdvanceId}
        />
      ) : null}

      {show("documents")
        ? (
          <DocumentsPanel
            documents={documents}
            paid={paid}
            /* Built from the customer's own bills, so a quotation shows
               the invoice that billed it. */
            billedBy={billedBy}
            /* What each proforma has been paid, from the receipts
               taken against it. */
            settledBy={settledBy}
            onOpen={onOpenDocument}
            /* So the invoice row opens the invoice, rather than naming
               one and sending the reader off to find it again. */
            onOpenBill={onOpenBillFile}
            onCopy={onCopyDocument}
          />
        )
        : null}

      {show("people") && contacts.length > 0 ? (
        <div className="stack">
          <div className="pt-section-title">People<span className="muted"> · {contacts.length}</span></div>
          <ul className="plain-list">
            {contacts.map((c) => (
              <li key={c.id}>
                <strong>{c.name}</strong>
                {c.role ? <span className="muted"> — {c.role}</span> : null}
                {/* A SPACE INSIDE A CHIP IS NOT A GAP BETWEEN ELEMENTS:
                    the leading space was being swallowed and the chip read
                    "IT Headprimary". Seen in a screenshot. */}
                {c.isPrimary ? <> <span className="chip accent">primary</span></> : null}
                {c.email || c.phone
                  ? <div className="muted">{[c.email, c.phone].filter(Boolean).join(" · ")}</div>
                  : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {show("products") && licences.length > 0 ? (
        <div className="stack">
          <div className="pt-section-title">
            Products held
            <span className="muted"> · {licences.length} line{licences.length === 1 ? "" : "s"}{seats > 0 ? `, ${seats} seats` : ""}</span>
          </div>
          <ul className="plain-list">
            {licences.map((l) => (
              <li key={l.id}>
                <strong>{l.product}</strong>
                {l.vendor ? <span className="muted"> — {l.vendor}</span> : null}
                {l.seats ? <> · {l.seats} seats</> : null}
                {l.expiryDate ? <span className="muted"> · to {fmtDate(l.expiryDate)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {show("renewals") && renewals.length > 0 ? (
        <div className="stack">
          <div className="pt-section-title">Renewals<span className="muted"> · soonest first</span></div>
          <ul className="plain-list">
            {renewals.map((r) => (
              <li key={`r:${r.id}`}>
                {fmtDate(r.expiryDate ?? "")} — <strong>{r.product}</strong>
                {r.renewalStage ? <span className="muted"> · {r.renewalStage}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {show("documents") && deals.length > 0 ? (
        <div className="stack">
          <div className="pt-section-title">Opportunities<span className="muted"> · {deals.length}</span></div>
          <ul className="plain-list">
            {deals.map((d) => (
              <li key={d.id}>
                <strong>{d.title || "(untitled)"}</strong> · {d.stage}
                {Number(d.value) > 0 ? <> · {moneyList(d.value, d.currency)}</> : null}
                {d.expectedClose ? <span className="muted"> · expected {fmtDate(d.expectedClose)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {show("activity") && lost ? (
        <div className="stack">
          <div className="pt-section-title">Why this was lost</div>
          <p style={{ margin: 0 }}>
            {lost.reason || "No reason recorded"}
            {lost.competitor ? <> — to <strong>{lost.competitor}</strong></> : null}
          </p>
          {lost.notes ? <p className="muted" style={{ margin: 0 }}>{lost.notes}</p> : null}
        </div>
      ) : null}

      {show("activity") && activities.length > 0 ? (
        <div className="stack">
          <div className="pt-section-title">Calls, emails and meetings<span className="muted"> · {activities.length}</span></div>
          <ul className="plain-list">
            {activities.slice(0, 20).map((a) => (
              <li key={a.id}>
                <span className="muted">{fmtDate(a.at)}</span> · {a.kind}
                {a.summary ? <> — {a.summary}</> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {show("notes") && notes.length > 0 ? (
        <div className="stack">
          <div className="pt-section-title">Notes<span className="muted"> · {notes.length}</span></div>
          <ul className="plain-list">
            {notes.slice(0, 10).map((n) => (
              <li key={n.id}>
                <span className="muted">{fmtDate(new Date(Number(n.ts ?? 0)).toISOString().slice(0, 10))}</span>
                {" — "}{n.text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
