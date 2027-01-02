import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Confirm, Modal } from "../../components/Modal";
import { UploadInvoiceFlow } from "../paymentTracker/UploadInvoiceFlow";
import { SendInvoiceDialog } from "./SendInvoiceDialog";
import { SendInvoiceWhatsAppDialog } from "./SendInvoiceWhatsAppDialog";
import type { PaymentBill } from "../../data/paymentTracker";
import type { IntegrationsApi } from "../../integrations/api";
import { AttachmentsPanel } from "../attachments/AttachmentsPanel";
import { BillFilesPanel } from "./BillFilesPanel";
import { HistoryPanel } from "./HistoryPanel";
import { NotesPanel } from "./NotesPanel";
import { VerifyPanel } from "./VerifyPanel";
import { PortalPanel } from "./PortalPanel";
import { CustomerLoginPanel } from "./CustomerLoginPanel";
import { TenantPanel } from "./TenantPanel";
import { Customer360Panel, type AccountSection } from "./Customer360Panel";
import {
  AccountAct, AccountActions, AccountIdentity, AccountTabs, AccountTiles,
  type AccountTile,
} from "./CustomerAccountPanel";
import { RaiseTicketDialog } from "./RaiseTicketDialog";
import { stageLabel, stageTone, tallyValue } from "../../domain/customers/accountWords";
import { fmtDate } from "../../domain/dates";
import { dueForRenewal, type Subscription } from "../../domain/subscriptions/expiry";
import { blankSubscription } from "../../domain/subscriptions/save";
import { SubscriptionModal } from "../subscriptions/RenewalsScreen";
import { loadTickets } from "../../data/tickets";
import { inProgressCount, openCount } from "../../domain/support/ticket";
import { composeInvoiceMessage, fileAsBase64, invoiceEmailBodies } from "./invoiceMessage";
import { RecordAdvanceDialog } from "./RecordAdvanceDialog";
import { applyAdvanceToBill } from "../../data/applyAdvance";
import { ApplyAdvanceDialog } from "./ApplyAdvanceDialog";
import { RefundAdvanceDialog } from "./RefundAdvanceDialog";
import { downloadVoucher, receiptLetter, sendVoucher } from "./voucherDelivery";
import { voucherModel } from "../../domain/receipts/voucherModel";
import { fmtCurrencyPdf } from "../../domain/currency/format";
import { cancelVoucher, listVouchers } from "../../data/receiptVouchers";
import { settleable, settlementOf, type Settlement } from "../../domain/receipts/against";
import { deleteBill, getBill, removePayment } from "../../data/paymentTracker";
import { filedInvoiceFor, filedInvoices } from "../../data/filedInvoice";
import { attachmentUrl } from "../../data/attachments";
import { useInvoiceSender } from "./useInvoiceSender";
import { retraction } from "../../domain/customers/statementEntry";
import type { LedgerRow } from "../../domain/customers/ledger";
import type { ReceiptVoucher } from "../../domain/receipts/voucher";
import { sendInvoiceToCustomer } from "../../data/invoiceSend";
import { autoSendDecision, planInvoiceDelivery } from "../../domain/customers/invoiceDelivery";
import { useToast } from "../../components/Toast";
import { accountSummary } from "../../domain/customers/accountSummary";
import { openableDocuments } from "../../domain/customers/documents";
import type { OpenableSource } from "../../domain/customers/documents";
import { CustomerWhatsApp } from "../whatsapp/CustomerWhatsApp";
import type { CustomerProfile } from "../../domain/customers/profile";
import { addNote } from "../../domain/customers/notes";
import { askBeforeSave, useConfirmedAction } from "../../components/useConfirmedAction";
import { Button, Card, Chip, Field, Input, Select, Textarea } from "../../components/primitives";
import { MoreFields } from "../../components/MoreFields";
import { applyCountry, applyGstin, customerLabel, type Customer } from "../../domain/customers/customer";
import { agoLabel, lastRequest, type FeedbackRequest } from "../../domain/feedback/history";
import { billingChosen } from "../../domain/customers/formGroups";
import { checkDuplicate, duplicateCheckAvailable, type DuplicateHit } from "../../data/duplicateCheck";
import { gstinMessage, validateGSTIN } from "../../domain/gstin/validate";
import { taxIdLabel, taxIdProblem, usesGenericTaxId } from "../../domain/geo/taxId";
import { COUNTRIES } from "../../domain/geo/countries";
import { STATE_NAMES } from "../../domain/geo/states";
import { SEGMENTS, SOURCES, STAGES, applyStage, countsAsWon, type StageId } from "../../domain/pipeline/stages";
import { grandTotalOf, mismatchNote, wonFigure, type ReconcileSource } from "../../domain/pipeline/reconcile";
import { moneyList } from "../../domain/currency/format";
import { currencyOptions, getCurrency } from "../../domain/currency/currencies";
import { TAX_TYPES } from "../../domain/tax/types";
import { OrderStatusDialog } from "./OrderStatusDialog";
import { sendOrderStatus } from "../../data/orderStatusSend";
import { recordActivationKeys } from "../../data/orderActivations";
import { loadRedemptionSteps, saveRedemptionSteps, vendorsWithSteps } from "../../data/redemptionSteps";
import { buildEmailHtml } from "../../domain/integrations/emailTemplate";
import { orderStatusBody } from "../../domain/orders/orderStatus";
import { emailCompanyFrom } from "../../domain/integrations/emailIdentity";
import { senderNumber } from "../../domain/outreach/profileMail";
import { POPUP_BLOCKED, openPendingTab } from "../../app/openTab";

/**
 * The tabs across the account, and which part of the record each shows.
 *
 * ONE COLUMN HELD ALL OF IT: statement, paperwork, products, renewals,
 * activity, WhatsApp, notes, portal links, Microsoft tenants and files,
 * stacked. On a customer of any age that is a page and a half of
 * scrolling to reach the renewals.
 *
 * Overview is deliberately the money — the balance and the statement —
 * because that is what changes what you say when they pick up the phone.
 */
type TabId = "overview" | "documents" | "products" | "renewals" | "activity" | "people" | "files" | "notes" | "setup";

const SECTION_FOR: Record<TabId, AccountSection> = {
  overview: "money",
  documents: "documents",
  products: "products",
  renewals: "renewals",
  activity: "activity",
  people: "people",
  notes: "notes",
  /* These two tabs are the sheet's own panels; the 360 panel has nothing
     to add to them. */
  files: "none",
  setup: "none",
};

function tabsFor(profile: CustomerProfile): { id: TabId; label: string; count?: number }[] {
  return [
    { id: "overview", label: "Overview" },
    { id: "documents", label: "Quotes & invoices", count: profile.documents.length },
    { id: "products", label: "Products", count: profile.licences.length },
    { id: "renewals", label: "Renewals", count: profile.renewals.length },
    /* NO COUNT. It used to show profile.activities.length, which is the
       number of rows in a table NOTHING WRITES — so every customer, however
       much had happened to them, was labelled "Activity 0". The history is
       now worked out from the records themselves and has no single number
       behind it worth printing. */
    { id: "activity", label: "History" },
    { id: "people", label: "Contacts", count: profile.contacts.length },
    { id: "files", label: "Documents" },
    { id: "notes", label: "Notes", count: profile.notes.length },
    { id: "setup", label: "Portal & tenants" },
  ];
}

/** Live feedback on the GSTIN field. Stays quiet while someone is still
 *  typing — an error under a half-entered field is just noise. */
function GstinStatus({ gstin }: { gstin: string }) {
  const result = validateGSTIN(gstin);
  if (result.valid) {
    return <div className="field-hint" style={{ color: "var(--good)" }}>{gstinMessage(result)}</div>;
  }
  if (result.reason === "empty" || result.reason === "incomplete") {
    return <div className="field-hint">{gstin ? `${result.clean.length} of 15 characters` : "Optional — leave blank if unregistered."}</div>;
  }
  return <div className="field-msg">{gstinMessage(result)}</div>;
}

export interface CustomerSheetProps {
  /**
   * Save a subscription raised from this account.
   *
   * OPTIONAL, and the action hides without it rather than appearing and
   * then failing. The record goes into the same list the renewals screen
   * reads, through the same rule — one store, not a copy kept beside it.
   */
  onSaveSubscription?: (sub: Subscription) => void;
  /** Everything known about this customer, assembled in
   *  domain/customers/profile. Absent for a record never saved. */
  profile?: CustomerProfile;
  /** Sections that could not be read, so the panel says so rather than
   *  showing them empty. */
  unavailable?: string[];
  /** False while the sheet is animating away. */
  open?: boolean;
  customer: Customer;
  /** True for a record that has never been saved. Its id exists in this
   *  browser and nowhere else yet, so anything that references the customer
   *  row in the database — a portal link, most obviously — has nothing to
   *  point at until Save. */
  isNew?: boolean;
  users: { id: string; name: string }[];
  customFields: { id: string; label: string }[];
  canReassign: boolean;
  /**
   * May this person correct a wrong line on the statement.
   *
   * SEPARATE FROM `canReassign` ON PURPOSE. The two rode on one flag
   * until reassignment was narrowed to Admins, at which point taking a
   * duplicated advance off an account would have quietly become an
   * Admin-only job as well — a change nobody asked for, made invisibly
   * by a rename. Different questions, different flags.
   */
  canCorrectAccount?: boolean;
  /** Every review request on file, so the record itself can say whether
   *  anybody has already asked this customer, and who. */
  feedbackRequests?: readonly FeedbackRequest[];
  /** Open the request dialog for this customer. Absent where the sheet is
   *  shown somewhere that cannot send — the document editor, for one. */
  onRequestFeedback?: () => void;
  /** Who is looking. Their id is what a file they attach is uploaded as,
   *  and their role is what lets an Admin or Manager remove anybody's. */
  /* email and phone are optional and already expected by the dialogs
     this sheet mounts (see RecordAdvanceDialog); naming them here lets
     a reply go back to the person who actually wrote, rather than to
     the company inbox. */
  currentUser?: { id: string; name: string; role?: string; email?: string; phone?: string };
  /** Read for `confirmBeforeSave`. Optional so the sheet still renders
   *  without a settings row — it simply asks, which is the default. */
  settings?: Record<string, unknown>;
  /** Which company's WhatsApp log the history is read from. */
  companyId?: string | null;
  /** Open with the paperwork in view rather than the form. Set by the
   *  Documents button on the customers list — the panel sits below a long
   *  form, and "it is in there somewhere, scroll" is how a feature stays
   *  unused. */
  /** Which part of the sheet to land on. "files" is the paperwork;
   *  "details" is the form, for somebody who came here from a document to
   *  correct a GSTIN rather than to read the account. */
  focus?: "files" | "details";
  /** Orders, invoices, proformas and quotations, so a won deal can be
   *  checked against the paperwork behind it. Optional: without them the
   *  sheet still shows what is counted as revenue, it just cannot say
   *  whether a document disagrees. */
  documents?: ReconcileSource;
  /** Needed to total a document — intra-state or inter-state changes the
   *  tax and so the grand total. */
  sellerState?: string;
  /** Needed to send an uploaded invoice on to the customer. Absent where
   *  the sheet is shown without a server behind it — the upload button
   *  still files the bill, and says the send needs one. */
  api?: IntegrationsApi;
  /** A bill was added from this sheet, so the screen can reload the
   *  statement rather than wait for the next open. */
  onBillAdded?: () => void;
  /** Open one of this customer's documents on its own screen. Absent
   *  where the sheet is shown somewhere that cannot navigate, and then
   *  the rows are not dressed as buttons. */
  onOpenDocument?: (source: OpenableSource, id: string) => void;
  /** Copy one of this customer's documents, as a fresh draft. */
  onCopyDocument?: (source: OpenableSource, id: string) => void;
  /** Raise a quotation for this customer, with them already on it. Absent
   *  where the sheet is shown somewhere that cannot navigate — and then
   *  the button is simply not offered, rather than offered and dead. */
  onNewQuotation?: (customerId: string) => void;
  onSave: (customer: Customer) => void;
  onClose: () => void;
}

export function CustomerSheet({
  profile, unavailable = [], open = true, customer, isNew = false, users, customFields, canReassign, canCorrectAccount = false, currentUser, settings = {}, focus, companyId, documents, sellerState = "", api, onBillAdded, onOpenDocument, onCopyDocument, onNewQuotation, onSave, onClose, feedbackRequests, onRequestFeedback, onSaveSubscription,
}: CustomerSheetProps) {
  /* The accountant's upload, in two steps: read and file it, then send it.
     Separate state, because the first can succeed and the second be put
     off — a bill that exists and has not gone out yet is a normal state of
     affairs, and the Payment Tracker is already chasing it. */
  /* Which part of the account is in view. Opens on the money, and is
     forced open on everything for a record with no account yet. */
  const [tab, setTab] = useState<TabId>("overview");

  /* WHAT SUPPORT IS CARRYING FOR THIS CUSTOMER.
     
     Undefined until it has actually been read, which is what makes the
     tile draw an em dash rather than a reassuring zero: "no open
     tickets" and "we did not look" are different answers, and only one
     of them should stop somebody checking before they ring.
     
     Read here rather than passed in, because the customer sheet is
     opened from half a dozen places and threading the count through all
     of them would mean most of them forgot. One request, filtered to
     this customer. */
  const [ticketCounts, setTicketCounts] =
    useState<{ open: number; inProgress: number } | undefined>(undefined);

  /* Raising one from here, for the customer who just rang. */
  const [raisingTicket, setRaisingTicket] = useState(false);

  /* A licence or subscription being added against this account. Holds the
     draft rather than a boolean, because the editor is the renewals
     screen's own and wants a record to open on. */
  const [newSub, setNewSub] = useState<Subscription | null>(null);

  useEffect(() => {
    let alive = true;
    if (!customer.id) { setTicketCounts(undefined); return; }
    void (async () => {
      const out = await loadTickets();
      if (!alive) return;
      if (out.state !== "ok") { setTicketCounts(undefined); return; }
      const mine = out.tickets.filter((t) => t.customerId === customer.id);
      setTicketCounts({ open: openCount(mine), inProgress: inProgressCount(mine) });
    })();
    return () => { alive = false; };
  }, [customer.id]);
  const on = (id: TabId) => isNew || tab === id;

  const toast = useToast();

  /**
   * The invoice's Cc, falling back to the customer's own list.
   *
   * THE PEOPLE ARE ALREADY ON THE RECORD. The customer's standing Cc
   * holds their purchase manager and whoever approves the spend — the
   * same people who want the invoice — and typing them a second time into
   * every bill is how one of the two lists goes stale.
   *
   * THE BILL STILL WINS when it names anybody: somebody who typed a Cc on
   * this particular invoice meant this particular invoice.
   */
  const withCustomerCc = (bill: PaymentBill) => ({
    ...bill,
    cc: String(bill.cc ?? "").trim() || String(f.ccEmails ?? ""),
    /* WHAT HAS ALREADY BEEN RECEIVED, so the letter does not ask a
       customer who has paid in advance to pay again. The tracker calls
       it amountPaid; the letter asks for `paid`. */
    paid: Number(bill.amountPaid) || 0,
  });

  const [uploading, setUploading] = useState(false);
  const [takingAdvance, setTakingAdvance] = useState(false);
  const [orderUpdate, setOrderUpdate] = useState(false);
  const [sendingOrder, setSendingOrder] = useState(false);
  /* Vendors we already keep redemption steps for, for the dialog's
     suggestions. Loaded when the dialog opens rather than with the
     sheet: most visits never send an order update. */
  const [stepVendors, setStepVendors] = useState<string[]>([]);
  useEffect(() => {
    if (!orderUpdate) return;
    let live = true;
    void vendorsWithSteps().then((v) => { if (live) setStepVendors(v); });
    return () => { live = false; };
  }, [orderUpdate]);
  /* The receipt voucher a refund is being raised against. Fetched rather
     than taken from the profile: a refund voucher is built from the
     receipt's own particulars — the rate, the split, whether the amount
     included the tax — and the statement's summary of it carries none of
     those. Issuing one off a summary would guess at the tax. */
  const [refunding, setRefunding] = useState<ReceiptVoucher | null>(null);
  const [applying, setApplying] = useState<ReceiptVoucher | null>(null);
  const [applyBusy, setApplyBusy] = useState(false);
  /* This customer's receipt vouchers in full, so the bill form can offer
     to set an advance against an invoice being uploaded. The profile's
     summary of them carries no tax particulars, which a refund needs. */
  const [vouchers, setVouchers] = useState<ReceiptVoucher[]>([]);
  /* Bumped whenever a voucher is issued or refunded here, so the list
     the bill form offers is the one after that change and not before. */
  const [voucherReloads, setVoucherReloads] = useState(0);
  const [sendingAdvance, setSendingAdvance] = useState("");
  const reloadVouchers = () => setVoucherReloads((n) => n + 1);
  const [sendingInvoice, setSendingInvoice] =
    useState<{ bill: PaymentBill; file: File; reason?: string } | null>(null);
  /* The mailbox invoices leave from — accounts@, where one is set. The
     same answer the Send dialog uses, so the automatic send and the
     manual one cannot disagree about the From address. */
  const sender = useInvoiceSender(settings);

  /**
   * An uploaded invoice reaching the customer, without anybody pressing
   * anything.
   *
   * REPORTED: "when we upload invoice, customer must get invoice on email
   * and whatsapp automatically."
   *
   * NOTHING IS SENT UNCHECKED. The figures on the bill were read from the
   * file and shown for checking before it was saved; this sends the
   * document the accountant just confirmed, to the address on the record.
   *
   * AND NOTHING IS SILENTLY DROPPED. When it cannot go — invoice mail is
   * switched off, no address on the record, a mailbox that refused — the
   * Send dialog opens carrying the reason, so the invoice is in front of
   * somebody rather than in a toast that has scrolled away.
   */
  useEffect(() => {
    if (isNew || !customer.id || !open) return;
    let live = true;
    void listVouchers(customer.id)
      .then((all) => { if (live) setVouchers(all); })
      .catch(() => { /* A missing list is one button fewer, not an error. */ });
    return () => { live = false; };
  }, [customer.id, isNew, open, voucherReloads]);

  /**
   * The voucher in full, by id.
   *
   * THE STATEMENT'S SUMMARY IS NOT ENOUGH. Redrawing the document needs
   * the rate, the split and whether the amount included the tax — none
   * of which the account's summary of an advance carries. Drawing one
   * from the summary would guess at the tax on a tax document.
   */
  const voucherById = async (id: string): Promise<ReceiptVoucher | null> => {
    const all = vouchers.length ? vouchers : await listVouchers(customer.id);
    return all.find((x) => x.id === id) ?? null;
  };

  const modelFor = (v: ReceiptVoucher) => voucherModel({
    voucher: v,
    company: (settings["company"] ?? {}) as Record<string, string>,
    customer: {
      address: f.address, city: f.city, state: f.state,
      /* NO taxId HERE ON PURPOSE. A receipt voucher is an instrument of
         Indian GST law; a TRN or a VAT number has no place on one. */
      pincode: f.pincode, country: f.country, gstin: f.gstin,
    },
    signatory: { name: String(settings["signatoryName"] ?? "") },
    money: (n) => fmtCurrencyPdf(n, v.currency),
  });

  const downloadAdvance = async (id: string) => {
    try {
      const v = await voucherById(id);
      if (!v) { toast("That receipt voucher could not be read.", "bad"); return; }
      toast(`Saved ${downloadVoucher(modelFor(v))}`, "good");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    }
  };

  const sendAdvanceAgain = async (id: string) => {
    if (!api) { toast("Sending needs a deployed site.", "bad"); return; }
    if (!currentUser) return;
    setSendingAdvance(id);
    try {
      const v = await voucherById(id);
      if (!v) { toast("That receipt voucher could not be read.", "bad"); return; }
      const model = modelFor(v);
      const result = await sendVoucher(
        api,
        {
          model, customer: f, currentUser, settings,
          companyId: companyId ?? null, amount: v.amount, currency: v.currency,
          /* The accounts mailbox, same as an invoice. A receipt voucher
             is an accounts document too. */
          fromAccountId: sender?.from === "mailbox" ? sender.accountId : null,
        },
        receiptLetter({
          contact: String(f.contact ?? ""),
          amount: moneyList(v.amount, v.currency),
          on: model.date,
          reference: v.reference,
          number: v.number,
          us: String((settings["company"] as { name?: string } | undefined)?.name ?? ""),
        }),
      );
      toast(result.message, result.ok ? "good" : result.emailed || result.whatsapped ? "warn" : "bad");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setSendingAdvance("");
    }
  };

  /**
   * Correcting a wrong line on the statement.
   *
   * REPORTED, against a statement showing the same ₹2,21,250 twice — a
   * payment on the invoice and an advance held: "no delete options
   * showing". The money had been entered twice, the statement said so
   * correctly, and there was no way to take either entry off.
   *
   * ASKED FIRST, ALWAYS, and the question names the line and says what it
   * does to the balance — these are the figures somebody reads down the
   * phone to the customer's accounts department.
   *
   * WHAT each kind of line does is `retraction`'s business, in
   * domain/customers/statementEntry. A receipt voucher is cancelled and
   * not deleted, because its serial must stay spent.
   */
  const [retracting, setRetracting] = useState<LedgerRow | null>(null);
  const [retractBusy, setRetractBusy] = useState("");
  /* Worked out once: the dialog's title, its body, its button and what
     the confirm then does all have to be the same decision. */
  const retractPlan = retracting ? retraction(retracting, profile?.statement) : null;

  /* EVERY BILL OF THIS CUSTOMER'S, so their uploaded invoices can be found
     from their own account. Taken from the statement because the statement
     is built from all of them — the outstanding list holds only the unpaid,
     and a settled invoice is exactly what somebody comes back for months
     later. No reload counter is needed: an upload raises a bill, the bill
     changes this list, and the list is what the panel watches. */
  const billIds = (profile?.statement.rows ?? [])
    .map((r) => r.billId)
    .filter((id): id is string => typeof id === "string" && id !== "");

  const doRetract = async (row: LedgerRow) => {
    const plan = retraction(row, profile?.statement);
    if (!plan.can) { toast(plan.why, "warn"); return; }
    setRetractBusy(row.id);
    try {
      if (plan.action.do === "cancel-voucher") await cancelVoucher(plan.action.voucherId);
      else if (plan.action.do === "delete-payment") await removePayment(plan.action.billId, plan.action.paymentId);
      else await deleteBill(plan.action.billId);
      /* Both lists are re-read: the statement is built from the bills and
         the vouchers together, and showing one of them stale is how a
         corrected account still looks wrong. */
      onBillAdded?.();
      reloadVouchers();
      toast(`${plan.what} removed from the account.`, "good");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setRetractBusy("");
      setRetracting(null);
    }
  };

  /**
   * Send an invoice to the customer again, with the filed PDF attached.
   *
   * ASKED: "use same invoice pdf .. do not change it.. i want it to be
   * attached in email."
   *
   * THE FILE THAT GOES IS THE ONE THAT WAS UPLOADED — the invoice as
   * Tally made it, carrying the company's own numbering, declaration and
   * bank details. The CRM does not draw a tax invoice of its own and must
   * never substitute one here.
   *
   * It opens the same Send dialog the upload uses, so the address, the Cc
   * and the wording can be checked before it goes a second time. A
   * re-send is usually a re-send because something was wrong the first
   * time.
   */
  const [sendingFiled, setSendingFiled] = useState("");
  /* The invoice being sent on WhatsApp, through the Meta-approved
     template. Only ever opened by somebody pressing the button. */
  const [whatsAppInvoice, setWhatsAppInvoice] =
    useState<{ billId: string; invoiceNo: string } | null>(null);

  /**
   * Open the invoice PDF filed against a statement line.
   *
   * REPORTED: "customer invoice pdf is not showing anywhere". It was
   * filed, and both Email and WhatsApp attach it — there was simply no
   * way to read it from here.
   *
   * THE SIGNED LINK IS OPENED, NOT DOWNLOADED THROUGH US. The bytes do
   * not need to come back into this tab to be looked at, and a link that
   * expires in minutes is the right shape for one.
   */
  /**
   * Open the invoice PDF filed against one bill.
   *
   * TAKES THE BILL ID, not a statement row, because two places ask for
   * the same thing: the statement's PDF button and the invoice's own row
   * in the documents list above it. REPORTED, of that row: "now showing
   * invoice but not able to click it to download or show preview" —
   * which is the right instinct. A line naming an invoice should open
   * the invoice; being told to go and find the same invoice again in a
   * different panel is the sort of thing this list exists to stop.
   *
   * `busyKey` is what gets the spinner, so each caller can mark whatever
   * it is that the person actually clicked.
   */
  const openFiledInvoice = async (billId: string, label: string, busyKey: string) => {
    /* CLAIMED ON THE CLICK, before either round trip below. A browser
       allows a new tab only while it can still see the click that asked
       for it, and that permission does not survive an await — so the
       old `window.open` down at the bottom was refused, silently, every
       single time. The button did nothing and said nothing. */
    const tab = openPendingTab();
    setSendingFiled(busyKey);
    try {
      const [newest] = await filedInvoices(billId);
      if (!newest) {
        tab.close();
        toast(`No invoice file is filed against ${label}. Upload it and it will show here.`, "warn");
        return;
      }
      const url = await attachmentUrl(newest);
      if (!tab.opened) { toast(POPUP_BLOCKED, "warn"); return; }
      tab.go(url);
    } catch (err) {
      tab.close();
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setSendingFiled("");
    }
  };

  const openInvoiceFile = (row: LedgerRow) =>
    openFiledInvoice(row.id.slice("invoice:".length), row.invoiceNo || row.label, row.id);

  /**
   * What each document has been paid, from the receipts taken against
   * it — keyed by document id for the list and the document screen.
   *
   * Built here, once, rather than per row: every row would otherwise
   * walk the whole voucher list, and the figure has to be the same one
   * the receipt dialog showed when the money was recorded.
   */
  const settledByDoc = useMemo(() => {
    const out = new Map<string, Settlement>();
    for (const d of profile?.documents ?? []) {
      if (d.source !== "proforma" && d.source !== "invoice") continue;
      const s = settlementOf(
        {
          kind: d.source === "invoice" ? "invoice" : "proforma",
          id: d.id,
          number: d.number,
          date: d.date ?? "",
          total: Number(d.amount) || 0,
          currency: d.currency ?? "INR",
        },
        vouchers,
      );
      if (s.receipts.length) out.set(d.id, s);
    }
    return out;
  }, [profile?.documents, vouchers]);

  const sendInvoiceAgain = async (row: LedgerRow) => {
    const billId = row.id.slice("invoice:".length);
    setSendingFiled(row.id);
    try {
      const bill = await getBill(billId);
      if (!bill) { toast("That invoice is no longer here.", "bad"); return; }
      const filed = await filedInvoiceFor(billId);
      if (!filed) {
        /* NO FILE, NO SEND. Offering to email an invoice and attaching
           nothing is worse than saying so: the customer would get a
           letter about a document that is not there. */
        toast(`No invoice file is filed against ${bill.invoiceNo}. Upload it first and it will go with the email.`, "warn");
        return;
      }
      setSendingInvoice({ bill, file: filed.file });
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setSendingFiled("");
    }
  };

  /** Fetch the receipt voucher in full, then open the refund against it. */
  const openRefund = async (advanceId: string) => {
    try {
      const all = vouchers.length ? vouchers : await listVouchers(customer.id);
      const one = all.find((x) => x.id === advanceId);
      if (!one) { toast("That receipt voucher could not be read.", "bad"); return; }
      setRefunding(one);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    }
  };

  /** Fetch the receipt voucher in full, then open the invoice picker. */
  const openApply = async (advanceId: string) => {
    try {
      const all = vouchers.length ? vouchers : await listVouchers(customer.id);
      const one = all.find((x) => x.id === advanceId);
      if (!one) { toast("That receipt voucher could not be read.", "bad"); return; }
      setApplying(one);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    }
  };

  const doApply = async (billId: string) => {
    if (!applying) return;
    setApplyBusy(true);
    try {
      const got = await applyAdvanceToBill(applying, billId);
      /* Both lists again: the statement is built from the bills and the
         vouchers together, and showing one stale is how a settled
         invoice still looks owed. */
      onBillAdded?.();
      reloadVouchers();
      setApplying(null);
      toast(
        got.warning
          ? got.warning
          : `${moneyList(got.used, got.voucher.currency)} set against ${got.bill.invoiceNo}.`,
        got.warning ? "warn" : "good",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "bad");
    } finally {
      setApplyBusy(false);
    }
  };

  const autoSend = async (bill: PaymentBill, file: File) => {
    const composed = composeInvoiceMessage({
      bill: withCustomerCc(bill), currentUser: currentUser ?? { name: "" }, settings,
    });

    const plan = planInvoiceDelivery({
      email: composed.to, phone: composed.phone, wantEmail: true, wantWhatsApp: true,
    });
    const decision = autoSendDecision({ on: composed.on, canSend: !!api, plan });

    if (decision.action === "tell") { toast(`Bill added. ${decision.reason}`, "warn"); return; }
    if (decision.action === "ask" || !api) {
      setSendingInvoice({ bill, file, reason: decision.reason });
      return;
    }

    /* WHOSE ADDRESS IT GOES FROM. Reported: "why invoice is getting send
       from my email.. it must go through accounts email". Where accounts@
       is configured and this person has not been granted it, nothing is
       sent automatically — the dialog opens with the reason, because
       sending it from the wrong mailbox is worse than not sending it
       yet. The same for an answer that has not arrived: it is a second
       of waiting, against an invoice going out under the wrong name. */
    if (!sender || sender.from === "blocked") {
      setSendingInvoice({
        bill, file,
        reason: sender?.why ?? "Checking which mailbox invoices go from. Send it from here.",
      });
      return;
    }

    toast("Sending the invoice to the customer…", "info");
    try {
      const base64 = await fileAsBase64(file);
      const { message, html } = invoiceEmailBodies({
        body: composed.body, sender: composed.sender, company: composed.company, attachmentName: file.name,
      });
      const result = await sendInvoiceToCustomer(api, {
        to: composed.to,
        cc: composed.cc,
        phone: composed.phone,
        subject: composed.subject,
        body: message,
        html,
        attachment: { base64, filename: file.name },
        companyId: companyId ?? null,
        fromAccountId: sender.from === "mailbox" ? sender.accountId : null,
        facts: composed.facts,
        wantEmail: true,
        wantWhatsApp: true,
      });

      toast(result.message, result.ok ? "good" : result.emailed || result.whatsapped ? "warn" : "bad");
      /* Nothing reached them at all: the dialog opens so the address can
         be corrected and it can be sent again. A half-send is reported
         and left alone — the invoice is with the customer. */
      if (!result.emailed && !result.whatsapped) {
        setSendingInvoice({ bill, file, reason: result.message });
      }
    } catch (err) {
      setSendingInvoice({
        bill, file,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  };
  const [f, setF] = useState<Customer>({ ...customer, notes: customer.notes ?? [], customFields: customer.customFields ?? {} });
  const set = <K extends keyof Customer>(k: K) => (e: { target: { value: string } }) =>
    setF((cur) => ({ ...cur, [k]: e.target.value }));

  const isIndia = !f.country || f.country === "India";

  /* Opened from the Documents button: scroll the paperwork into view once
     the sheet is on screen. After a frame, because the modal animates in
     and a scroll issued against a panel that is still moving lands
     nowhere. */
  const filesRef = useRef<HTMLDivElement>(null);
  /* Opened from a document's "Edit customer": put the caret in the form
     rather than leaving somebody to find it. The account is still right
     there beside it — this chooses where to start, not what to show. */
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus !== "details" || !open) return;
    const t = setTimeout(() => {
      formRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      formRef.current?.querySelector<HTMLInputElement>("input:not([disabled])")?.focus();
    }, 220);
    return () => clearTimeout(t);
  }, [focus, open]);
  useEffect(() => {
    if (focus !== "files" || !open) return;
    /* The paperwork is a tab now, so it is SELECTED rather than scrolled
       to — scrolling to a panel the tabs are not showing would scroll to
       nothing at all. */
    setTab("files");
    const t = setTimeout(() => filesRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }), 220);
    return () => clearTimeout(t);
  }, [focus, open]);


  /* LIVE DUPLICATE CHECK, on leaving a field rather than at save.
     Finding out at save that this company is already in the CRM means
     re-reading everything just typed to work out what to keep; finding out
     on leaving the name field means the question is asked before any of it
     was typed. Never while typing — an answer about half a company name is
     noise, and noise is what teaches people to ignore a warning. */
  const dup = useDuplicateCheck(f, customer);

  /* Compared against what was opened, not tracked with a flag: a field
     typed into and then typed back out of is not an unsaved change, and
     asking about it would train people to dismiss the question. */
  const unsaved = JSON.stringify(f) !== JSON.stringify({
    ...customer, notes: customer.notes ?? [], customFields: customer.customFields ?? {},
  });

  const commit = () => onSave({ ...f, updatedAt: Date.now() });

  const save = useConfirmedAction({
    title: "Save this customer?",
    body: `${customerLabel(f)} will be updated for everyone.`,
    confirmLabel: "Save customer",
    onConfirm: commit,
    enabled: askBeforeSave(settings),
  });

  /* ── THE SIX FIGURES ACROSS THE TOP ──────────────────────────────
     
     Every one of them is already defined somewhere that is tested —
     accountSummary for the money, the ticket rules for the counts, the
     profile for what they hold and what they owe. Nothing is worked out
     here, because a tile with a number in it gets repeated in meetings
     and a number this component invented is one nothing else agrees
     with.
     
     THE SIXTH IS "OUTSTANDING", NOT "TOTAL BUSINESS". The design's
     sixth tile says Total Business, and there is no definition of that
     anywhere in this CRM: lifetime invoiced is already the second tile,
     and anything wider would be a figure invented to fill a box.
     Outstanding is real, it is on the record, and it is the thing
     somebody about to ring this customer most needs to know.
     
     An em dash where there is nothing behind the figure, never a zero.
     "They owe us nothing" and "we did not look" are different answers
     and only one of them should stop somebody checking. */
  const summary = profile ? accountSummary(profile) : null;

  /* Which vendors they actually hold something from, for the line under
     the name. Read off the subscriptions rather than typed on the
     record, so it cannot say Adobe after the last Adobe licence lapsed. */
  const vendorsHeld = useMemo(() => {
    const names = new Set<string>();
    for (const l of profile?.licences ?? []) {
      const v = String(l.vendor ?? "").trim();
      if (v) names.add(v);
    }
    return [...names].sort().join(", ");
  }, [profile]);

  /* What falls due inside ninety days, by the renewals screen's own rule
     — not a second definition written here. The profile's renewal rows
     carry the three fields that rule reads (status, renewalStage,
     expiryDate); the rest of a subscription is not consulted. */
  const dueSoon = useMemo(
    () => dueForRenewal((profile?.renewals ?? []) as unknown as Subscription[], 90),
    [profile],
  );

  const accountTiles: AccountTile[] = useMemo(() => {
    if (!summary) return [];
    const seats = summary.products.seats;
    const owed = profile?.outstanding;
    return [
      {
        key: "quotes", icon: "doc", tint: "#eaf0fd", fg: "#2d5bb9",
        label: "Quotes",
        value: summary.quotes.count,
        sub: tallyValue(summary.quotes),
        onOpen: () => setTab("documents"),
      },
      {
        key: "invoices", icon: "receipt", tint: "#e7f6ec", fg: "#1d7a44",
        label: "Invoices",
        value: summary.invoices.count,
        sub: tallyValue(summary.invoices),
        onOpen: () => setTab("documents"),
      },
      {
        key: "subscriptions", icon: "layers", tint: "#f1eafd", fg: "#6a42c4",
        label: "Subscriptions",
        value: summary.products.lines,
        sub: seats > 0 ? `${seats.toLocaleString("en-IN")} licences` : "no seat count",
        onOpen: () => setTab("products"),
      },
      {
        key: "renewals", icon: "refresh", tint: "#fdf1e0", fg: "#b4700f",
        label: "Renewals due",
        /* A COUNT, with the date underneath — the design's shape, and the
           right one: five tiles counting things and a sixth printing a
           date makes somebody read the label to know which they are
           looking at. Ninety days, as the design says, and worked out by
           the same rule the renewals screen uses rather than a second
           one written here. */
        value: dueSoon.length,
        sub: summary.nextRenewal?.on
          ? `Next: ${fmtDate(summary.nextRenewal.on)}`
          : "nothing on a term",
        onOpen: () => setTab("renewals"),
      },
      {
        key: "tickets", icon: "headset", tint: "#fdeaf1", fg: "#b5306a",
        label: "Open tickets",
        value: ticketCounts ? ticketCounts.open : "—",
        sub: !ticketCounts
          ? "not loaded"
          : ticketCounts.inProgress > 0
            ? `${ticketCounts.inProgress} in progress`
            : ticketCounts.open > 0 ? "waiting on us" : "nothing open",
      },
      {
        key: "outstanding", icon: "wallet", tint: "#e6f6f6", fg: "#14827d",
        label: "Outstanding",
        value: owed && owed.total > 0
          ? moneyList(owed.total, owed.currency)
          : owed ? "nil" : "—",
        sub: owed
          ? owed.bills.length > 0
            ? `${owed.bills.length} ${owed.bills.length === 1 ? "bill" : "bills"} unpaid`
            : "nothing unpaid"
          : "not loaded",
        /* Money owed is read off the invoices, which is where the
           documents tab shows it. */
        onOpen: () => setTab("documents"),
      },
    ];
  }, [summary, profile, ticketCounts, dueSoon]);

  return (
    <Modal
      open={open}
      /* CENTRED AND WIDE, not a rail down the right. REPORTED: "this is
         very small customer account panel... it must be in center of the
         page, with customer complete accounts and transactions made."
         A 660px rail could show the edit form or the account history,
         never both, so the history — which is what somebody opens a
         customer to look at — was below the fold under a form they were
         not editing. */
      wide
      /* THE ACCOUNT NAMES ITSELF, once. On a saved record the header
         below carries the name, the stage and the contact, so repeating
         it in the panel's chrome printed the company twice, four lines
         apart. A record with no account yet has no header, so the chrome
         is the only thing that can say who this is. */
      title={isNew || !profile ? customerLabel(f) : "Customer account"}
      description={customer.company ? "Editing an existing account." : "New account."}
      unsavedChanges={unsaved}
      onClose={onClose}
      /* Ctrl/Cmd+S and Ctrl/Cmd+Enter reach the same confirmation the
         button does — a shortcut that skipped the question would make the
         question meaningless. */
      onSubmit={save.ask}
      footer={
        <>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
          <Button tone="primary" onClick={save.ask}>Save customer</Button>
        </>
      }
    >
      {save.dialog}
      {/* ONE COLUMN WHEN THERE IS NO ACCOUNT TO PUT BESIDE THE FIELDS.
          The grid reserves 1fr for the account and 380px for the form, and
          the account column is empty until a profile has loaded — on a new
          record, or on a sheet opened before its documents arrive. That
          left half of the dialog was being held open for nothing, which
          squeezed every field into a 380px rail beside an expanse of
          white and read as a screen that had failed to load. */}
      {/* ── THE ACCOUNT, AS THE SUPPLIED DESIGN LAYS IT OUT ──────────
          Who they are, what can be done about them, the six figures
          somebody opened them for, and tabs across the record rather
          than down it. The chrome is CustomerAccountPanel's; everything
          it sits over is this sheet's own behaviour, unchanged.

          Hidden on an unsaved record: there is no account yet to
          summarise, and a bill filed against a customer that exists
          only in this browser would have nothing to belong to. */}
      {profile && !isNew ? (
        <>
          <AccountIdentity
            name={customerLabel(f)}
            statusLabel={stageLabel(f.stage)}
            statusTone={stageTone(f.stage)}
            code={f.code ? String(f.code) : ""}
            since={f.createdAt
              ? fmtDate(new Date(Number(f.createdAt)).toISOString().slice(0, 10))
              : ""}
            type={f.segment ? String(f.segment) : ""}
            vendors={vendorsHeld}
            contact={profile.contacts[0] ? {
              name: profile.contacts[0].name,
              role: profile.contacts[0].role,
              phone: profile.contacts[0].phone,
              email: profile.contacts[0].email,
            } : undefined}
          />

          {currentUser && customer.id ? (
            <AccountActions>
              {/* THE COMMONEST NEXT THING, and the only filled button.
                  Everything above this row says what the customer has
                  been quoted and billed; the answer to reading it is
                  usually to quote them again, and a row of six identical
                  buttons makes somebody read all six to find that out.

                  DISABLED WHILE THERE ARE UNSAVED EDITS rather than
                  quietly throwing them away: this leaves the record for
                  another screen, and a half-typed GSTIN that vanishes
                  reads as the CRM having lost it. The title says so,
                  because a button that looks broken and a button that is
                  waiting for something look identical. */}
              {onNewQuotation ? (
                <AccountAct
                  primary
                  icon="plus"
                  disabled={unsaved}
                  title={unsaved
                    ? "Save this customer first — raising a quotation leaves this record"
                    : `Raise a quotation for ${customerLabel(f)}`}
                  onClick={() => onNewQuotation(customer.id)}
                >
                  New quotation
                </AccountAct>
              ) : null}
              <AccountAct icon="upload" onClick={() => setUploading(true)}>
                Upload invoice
              </AccountAct>
              {/* Money in before anything is billed. A registered person
                  who takes an advance has to issue a receipt voucher,
                  and there was nowhere in the CRM to record one. */}
              <AccountAct icon="rupee" onClick={() => setTakingAdvance(true)}>
                Record payment
              </AccountAct>
              {/* Where the order has got to, in the customer's inbox.
                  One button for both moments — confirmed and complete —
                  because they are the same letter with a different
                  sentence, and two would be two places to keep the
                  wording in step. */}
              <AccountAct icon="box" onClick={() => setOrderUpdate(true)}>
                Order update
              </AccountAct>
              {/* Something broke and they rang. Until this existed a
                  ticket could only begin in the customer's own portal,
                  which is not what happens when something is broken. */}
              <AccountAct icon="headset" onClick={() => setRaisingTicket(true)}>
                Create ticket
              </AccountAct>
              {/* WHAT THEY HOLD, added where somebody is already looking
                  at what they hold. Until now a licence could only be
                  recorded on the renewals screen, which meant leaving the
                  account, finding the customer again in a second picker,
                  and hoping it was the same one. The form is that screen's
                  own — a second form would be a second set of field rules
                  to keep in step. Hidden, not disabled, where the screen
                  was given no way to save: a button that does nothing
                  teaches people the screen is broken. */}
              {onSaveSubscription ? (
                <AccountAct
                  icon="layers"
                  onClick={() => setNewSub(
                    blankSubscription(currentUser?.id ?? "", {
                      id: customer.id, name: customerLabel(f),
                    }),
                  )}
                  title={`Record a licence or subscription for ${customerLabel(f)}`}
                >
                  Add subscription
                </AccountAct>
              ) : null}
              <AccountAct
                icon="cloud"
                caret
                onClick={() => setTab("setup")}
                title="Portal links and Microsoft tenants"
              >
                More
              </AccountAct>
            </AccountActions>
          ) : null}

          <AccountTiles tiles={accountTiles} />

          {/* TABS ACROSS THE ACCOUNT, not down it. Everything below used
              to be one column: on a busy customer, reaching the renewals
              meant a page and a half of scrolling past documents and
              notes. The counts are on the tabs so the part you want can
              be found without opening each one. */}
          <AccountTabs tabs={tabsFor(profile)} active={tab} onSelect={setTab} />
        </>
      ) : null}

      <div className="account-grid ca" data-solo={profile ? undefined : "form"}>
        {/* THE FORM IS THE SECOND COLUMN, and on a wide screen it is drawn
            on the right: the account is what the customer rang about, and
            the fields are what somebody occasionally corrects. */}
        <div className="account-form stack-wide" ref={formRef}>
        <div className="stack">
          {/* Allocated by the database when the record is first saved, and
              never edited: it prints on every document raised for this
              customer, and two people typing their own would be two
              customers as far as any report is concerned. */}
          {f.code ? (
            <Field label="Customer ID" hint="Allocated automatically. Prints on this customer's documents.">
              <Input className="mono" value={f.code} readOnly disabled />
            </Field>
          ) : null}
          <Field label="Company name" hint={dup.hint}>
            <Input
              value={f.company ?? ""}
              onChange={set("company")}
              onBlur={() => dup.check()}
              placeholder="Acme Industries Pvt Ltd"
            />
          </Field>
          {/* The four you have when somebody rings. The rest — their job
              title, a second number, the website — are things you find out
              later, and asking for them now is what made a new lead a
              twenty-six-field form. */}
          <div className="grid grid-2">
            <Field label="Contact person"><Input value={f.contact ?? ""} onChange={set("contact")} placeholder="Rahul Sharma" /></Field>
            <Field label="Email"><Input type="email" value={f.email ?? ""} onChange={set("email")} /></Field>
            <Field label="Phone"><Input value={f.phone ?? ""} onChange={set("phone")} onBlur={() => dup.check()} /></Field>
          </div>
          <MoreFields label="more contact details" filled={[f.designation, f.altPhone, f.website, f.ccEmails]}>
            <div className="grid grid-2">
              <Field label="Designation"><Input value={f.designation ?? ""} onChange={set("designation")} placeholder="IT Head" /></Field>
              <Field label="Alternate phone" hint="For when the first one doesn't answer."><Input value={f.altPhone ?? ""} onChange={set("altPhone")} /></Field>
              <Field label="Website"><Input value={f.website ?? ""} onChange={set("website")} placeholder="www.example.com" /></Field>
            </div>
            {/* THEIR PEOPLE, NOT OURS. These go in the Cc header of a mail
                addressed to the customer, so they are visible to them and
                reachable by Reply all — right for their purchase manager,
                wrong for one of our own mailboxes.

                The hint says what becomes of a typo because nothing here
                checks for one: the list is parsed where it is used, on the
                server, in netlify/lib/renewalCc.mjs. Mirroring that rule in
                the browser would be a second copy of it, and the two would
                disagree the first time either changed. */}
            <Field
              label="Always copy these people"
              hint="Their colleagues who should receive everything we send this customer — quotations, invoices, payment reminders, renewal notices. A purchase manager, whoever approves the spend. Separate them with commas. Anything that is not an email address is skipped, and the customer can see who was copied."
            >
              <Input
                value={f.ccEmails ?? ""}
                onChange={set("ccEmails")}
                placeholder="purchase@theircompany.com, finance@theircompany.com"
              />
            </Field>
          </MoreFields>

          {/* CONSENT, NOT A PREFERENCE. Meta requires opt-in before a
              business sends the first WhatsApp message, so this gates the
              automated channel entirely. Tick it only once the customer has
              actually agreed — on the registration form, on a call, or in
              writing. */}
          <label className="row-tight" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={f.whatsappOptIn === true}
              onChange={(e) => setF((cur) => ({ ...cur, whatsappOptIn: e.target.checked }))}
            />
            <span>WhatsApp updates allowed — they have agreed to be contacted on WhatsApp</span>
          </label>

          {/* Only asked for once the tick is on: a WhatsApp number on a
              customer nobody may message is a field that means nothing. */}
          {f.whatsappOptIn === true ? (
            <Field
              label="WhatsApp number"
              hint={
                (f.whatsappPhone ?? "").trim()
                  ? "Messages go here."
                  : `Leave empty to use the phone number above${(f.phone ?? "").trim() ? ` — ${f.phone}` : ""}.`
              }
            >
              <Input
                value={f.whatsappPhone ?? ""}
                onChange={set("whatsappPhone")}
                placeholder="+91 98100 12345"
              />
            </Field>
          ) : null}
        </div>

        <div className="stack">
          <div className="eyebrow">Registration</div>
          {/* WHICH NUMBER THIS CUSTOMER HAS IS DECIDED BY THEIR COUNTRY.
              GSTIN and PAN are Indian and belong to nobody else; showing
              them on a UAE record invited somebody to type a TRN into a
              box the CRM would then checksum as a GSTIN and reject. */}
          {usesGenericTaxId(f.country) ? (
            <div className="grid grid-2">
              <Field
                label={taxIdLabel(f.country)}
                hint={`As printed on their ${f.country || "local"} tax registration certificate.`}
                error={taxIdProblem(f.taxId ?? "", f.country) || undefined}
              >
                <Input value={f.taxId ?? ""} onChange={set("taxId")} />
              </Field>
            </div>
          ) : (
            <div className="grid grid-2">
              <Field label="GSTIN">
                {/* A valid GSTIN fills in the state and the PAN. It never
                    overwrites a PAN already typed. */}
                <Input
                  value={f.gstin ?? ""}
                  onChange={(e) => setF(applyGstin(f, e.target.value.toUpperCase()))}
                  invalid={["format", "checksum"].includes((validateGSTIN(f.gstin ?? "") as { reason?: string }).reason ?? "")}
                  placeholder="27AAPFU0939F1ZV"
                />
                <GstinStatus gstin={f.gstin ?? ""} />
              </Field>
              <Field label="PAN" hint="Filled from a valid GSTIN unless you have typed one.">
                <Input value={f.pan ?? ""} onChange={set("pan")} placeholder="AAPFU0939F" />
              </Field>
            </div>
          )}
        </div>

        {/* Against the government register, which is the only thing that
            knows whether a well-formed GSTIN belongs to anybody. There is
            no such register for us to ask about a TRN or a VAT number, so
            the panel is Indian-only rather than showing a check that
            could never come back. */}
        {usesGenericTaxId(f.country) ? null : <VerifyPanel customer={f} onChange={setF} />}

        <div className="stack">
          <div className="eyebrow">Address</div>
          <Field label="Street address"><Textarea rows={2} value={f.address ?? ""} onChange={set("address")} /></Field>
          <div className="grid grid-2">
            <Field label="Country">
              {/* Changing country clears the state: leaving "Delhi" on a UAE
                  customer put an Indian state onto export documents and made
                  the tax engine treat the sale as intra-state. */}
              <Select value={f.country ?? "India"} onChange={(e) => setF(applyCountry(f, e.target.value))}>
                {COUNTRIES.map((c) => <option key={c}>{c}</option>)}
              </Select>
            </Field>
            <Field label="State" hint={isIndia ? "Decides CGST+SGST versus IGST." : undefined}>
              {isIndia ? (
                <Select value={f.state ?? ""} onChange={set("state")}>
                  <option value="">Select a state…</option>
                  {STATE_NAMES.map((s) => <option key={s}>{s}</option>)}
                </Select>
              ) : (
                <Input value={f.state ?? ""} onChange={set("state")} placeholder="Province or emirate" />
              )}
            </Field>
            <Field label="City"><Input value={f.city ?? ""} onChange={set("city")} /></Field>
            <Field label="Pincode"><Input value={f.pincode ?? ""} onChange={set("pincode")} /></Field>
          </div>

          {/* WHERE THE GOODS GO. Held here rather than typed onto each
              document: a head office billing in Delhi and taking delivery at
              a plant in Bhiwadi is the ordinary case, and retyping it per
              document is how a consignment reaches an accounts department. */}
          <label className="row-tight" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={f.shipSame !== false}
              onChange={(e) => setF((cur) => ({ ...cur, shipSame: e.target.checked }))}
            />
            <span>Goods are delivered to the billing address</span>
          </label>

          {f.shipSame === false ? (
            <div className="stack">
              <Field label="Delivery address"><Textarea rows={2} value={f.shipAddress ?? ""} onChange={set("shipAddress")} /></Field>
              <div className="grid grid-2">
                <Field label="City"><Input value={f.shipCity ?? ""} onChange={set("shipCity")} /></Field>
                <Field label="Pincode"><Input value={f.shipPincode ?? ""} onChange={set("shipPincode")} /></Field>
                <Field label="State" hint="Blank uses the billing state.">
                  {isIndia ? (
                    <Select value={f.shipState ?? ""} onChange={set("shipState")}>
                      <option value="">Same as billing</option>
                      {STATE_NAMES.map((st) => <option key={st}>{st}</option>)}
                    </Select>
                  ) : (
                    <Input value={f.shipState ?? ""} onChange={set("shipState")} />
                  )}
                </Field>
                <Field label="Who receives it"><Input value={f.shipContact ?? ""} onChange={set("shipContact")} /></Field>
                <Field label="Phone at the site"><Input value={f.shipPhone ?? ""} onChange={set("shipPhone")} /></Field>
              </div>
            </div>
          ) : null}
        </div>

        <div className="stack">
          <div className="eyebrow">Commercial</div>
          <div className="grid grid-2">
            <Field label="Stage">
              <Select
                value={f.stage ?? "lead"}
                /* Through applyStage, not straight onto the field: moving to
                   Won here used to set the stage and nothing else, so the
                   deal never got a `wonAt` and never appeared in a single
                   revenue chart. The board has always gone through it; this
                   select was the way round it. */
                onChange={(e) => setF((c) => applyStage(c, e.target.value as StageId))}
              >
                {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </Select>
            </Field>
            <Field
              label="Deal value"
              hint={countsAsWon(f) ? "What was expected. The won figure below is what gets reported." : undefined}
            >
              <Input numeric value={String(f.value ?? "")} onChange={set("value")} />
            </Field>
            <Field label="Next follow-up"><Input type="date" value={f.nextFollowUp ?? ""} onChange={set("nextFollowUp")} /></Field>
            <Field label="Owner" hint={canReassign
              ? "Reassigning moves this customer's quotations, orders and subscriptions too."
              : "Only an admin can reassign a customer."}>
              <Select value={f.ownerId} onChange={set("ownerId")} disabled={!canReassign}>
                {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </Field>
            {/* WHO ALREADY ASKED THEM, on the record itself. The Customers
                list carries the same fact in a column, but somebody who
                opened the customer first should not have to go back to the
                list to find out whether a colleague has already asked. */}
            {onRequestFeedback ? (
              <Field
                label="Review request"
                hint={(() => {
                  const last = lastRequest(feedbackRequests ?? [], f.id);
                  if (!last) return "Nobody has asked this customer for a Google or Trustpilot review yet.";
                  const who = users.find((u) => u.id === last.sentBy)?.name ?? "someone";
                  return `Feedback requested ${agoLabel(last.sentAt)} by ${who}.`;
                })()}
              >
                <Button type="button" tone="default" onClick={onRequestFeedback}>Request feedback</Button>
              </Field>
            ) : null}
          </div>

          {/* WHAT THIS DEAL IS REPORTED AS, and whether the paperwork
              agrees.

              REPORTED FAULT: "Total sales or closed orders values are not
              getting matched with the order won or invoice." They were
              not, and this screen was part of why nobody could tell: the
              figure every revenue report counts is `wonValue`, frozen at
              the moment of the win, and there was nowhere in the CRM to
              see it. "Deal value" above is the estimate, and the two
              being different looked like the reports being wrong.

              So the frozen figure is shown, it is editable, and where a
              document behind the deal says something else both numbers
              are named with one button to accept the document's. Changing
              a concluded deal's revenue is a decision, so it is a button
              somebody presses and not something that happens quietly. */}
          {countsAsWon(f) ? (
            <Field
              label="Reported as revenue"
              hint="The figure frozen when this was won. Every sales total in the CRM counts this one."
            >
              <Input
                numeric
                value={String(f.wonValue ?? "")}
                placeholder={String(f.value ?? "")}
                onChange={(e) => setF((c) => ({ ...c, wonValue: Number(e.target.value) || undefined }))}
              />
              {(() => {
                if (!documents) return null;
                const fig = wonFigure(f, documents, grandTotalOf(sellerState));
                if (fig.matches) return null;
                return (
                  <div className="stack" style={{ gap: 6, marginTop: 6 }}>
                    <div style={{ color: "var(--warn)" }}>
                      {mismatchNote(fig, (n) => moneyList(n, f.currency))}
                    </div>
                    <div>
                      <Button
                        tone="default"
                        onClick={() => setF((c) => ({ ...c, wonValue: fig.documented }))}
                      >
                        Use {moneyList(fig.documented, f.currency)} from {fig.number || fig.tier}
                      </Button>
                    </div>
                  </div>
                );
              })()}
            </Field>
          ) : null}

          {/* Currency and tax regime are already decided by the country —
              see applyCountry in domain/customers/customer.ts — so on the
              ordinary Indian account and the ordinary UAE one alike they are
              two selects nobody touches. Segment and source are reporting
              fields, worth having and not worth asking for before the
              company's name is typed. All four still save exactly as they
              did, and the group opens itself on a record that has them. */}
          <MoreFields
            label="billing, tax and classification"
            filled={[billingChosen(f)]}
          >
            <div className="grid grid-2">
              <Field label="Currency" hint="Flows into every new document for this customer.">
                <Select value={f.currency ?? "INR"} onChange={set("currency")}>
                  {currencyOptions((f.currency ?? "INR")).map((code) => <option key={code} value={code}>{code} — {getCurrency(code).name}</option>)}
                </Select>
              </Field>
              <Field label="Tax regime">
                <Select value={f.taxType ?? "gst"} onChange={set("taxType")}>
                  {TAX_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Segment">
                <Select value={f.segment ?? ""} onChange={set("segment")}>
                  {SEGMENTS.map((s) => <option key={s}>{s}</option>)}
                </Select>
              </Field>
              <Field label="Source">
                <Select value={f.source ?? ""} onChange={set("source")}>
                  {SOURCES.map((s) => <option key={s}>{s}</option>)}
                </Select>
              </Field>
            </div>
          </MoreFields>
        </div>

        {customFields.length ? (
          <div className="stack">
            <div className="eyebrow">Custom fields</div>
            <div className="grid grid-2">
              {customFields.map((cf) => (
                <Field key={cf.id} label={cf.label}>
                  <Input
                    value={f.customFields?.[cf.id] ?? ""}
                    onChange={(e) => setF({ ...f, customFields: { ...f.customFields, [cf.id]: e.target.value } })}
                  />
                </Field>
              ))}
            </div>
          </div>
        ) : null}

        </div>

        <div className="account-main stack-wide">
        {/* What this company has been sent, and what came of it. */}
        {profile ? (
          <Customer360Panel
            /* ── THE RECEIPTS THIS SHEET LOADED, NOT THE SNAPSHOT ─────
               `profile` is built outside this sheet and does not
               reload when a voucher is issued here. The documents
               list beside it reads this sheet's own freshly-loaded
               vouchers, so without this the two halves of one panel
               disagreed the moment a receipt was recorded: the
               proforma said part paid and the advances table below it
               showed no advance at all.

               Only where this sheet has actually loaded them. An
               empty list means "not read yet" as often as "none", and
               blanking a snapshot that does have advances on the
               strength of that would lose them. */
            profile={vouchers.length ? { ...profile, advances: vouchers } : profile}
            unavailable={unavailable}
            section={isNew ? "all" : SECTION_FOR[tab]}
            onOpenDocument={onOpenDocument}
            onCopyDocument={onCopyDocument}
            onRefundAdvance={currentUser ? (id) => void openRefund(id) : undefined}
            onApplyAdvance={currentUser ? (id) => void openApply(id) : undefined}
            onDownloadAdvance={(id) => void downloadAdvance(id)}
            onSendAdvance={currentUser ? (id) => void sendAdvanceAgain(id) : undefined}
            /* CORRECTING THE ACCOUNT IS ADMIN AND MANAGER WORK. The
               database agrees — deleting a receipt voucher is privileged
               only there — and a statement anybody can edit is a
               statement nobody can rely on. Its own flag, not
               `canReassign`: that one is Admins only now, and this is
               not. */
            onRetractEntry={canCorrectAccount ? setRetracting : undefined}
            retractingId={retractBusy}
            /* Anyone who may see the account may send the customer their
               own invoice again — it is their document, and the dialog
               shows what is going before it goes. */
            onSendInvoice={currentUser ? (row) => void sendInvoiceAgain(row) : undefined}
            sendingInvoiceId={sendingFiled}
            /* ALWAYS A PERSON PRESSING IT. Nothing sends the approved
               template by itself: a tax invoice on somebody's phone is a
               document, and the number it goes to is a decision. */
            onOpenInvoiceFile={(row) => void openInvoiceFile(row)}
                /* The same file, reached from the invoice's own row in
                   the documents list above. */
                onOpenBillFile={(billId, label) => void openFiledInvoice(billId, label, `bill:${billId}`)}
            settledBy={settledByDoc}
            onWhatsAppInvoice={currentUser ? (row) => setWhatsAppInvoice({
              billId: row.id.slice("invoice:".length),
              invoiceNo: row.invoiceNo,
            }) : undefined}
            sendingAdvanceId={sendingAdvance}
          />
        ) : null}

        {/* EVERYTHING THAT HAS HAPPENED, in one list. Above the
            conversation because it is the wider answer: the conversation
            below is one strand of it, kept separate because it carries
            what a timeline cannot — whether the 24-hour reply window is
            open, and what failed to arrive. */}
        {!isNew && profile && on("activity") ? (
          <HistoryPanel
            profile={profile}
            customerId={customer.id}
            companyId={companyId ?? null}
          />
        ) : null}

        {/* What has been said to them on WhatsApp, and whether it arrived.
            Nothing is shown when nothing has been sent. */}
        {!isNew && customer.id && on("activity") ? (
          <CustomerWhatsApp companyId={companyId ?? null} customerId={customer.id} />
        ) : null}

        {/* Calls, emails and meetings. Folded into the record being edited
            rather than saved on its own, so a note and the follow-up date
            it was written to change go in together. */}
        {on("notes") ? (
        <NotesPanel
          customer={f}
          currentUser={currentUser}
          onAdd={(draft) => setF((c) => addNote(c, draft, { id: currentUser?.id ?? "", name: currentUser?.name ?? "" }))}
        />
        ) : null}

        {/* The link the customer follows to see their own documents. Below
            the notes rather than beside the contact details: issuing one is
            something you do occasionally and deliberately, not a field you
            fill in while typing a record. */}
        {on("setup") ? (
        <>
        <PortalPanel
          customerId={customer.id}
          saved={!isNew}
          currentUserId={currentUser?.id ?? ""}
          portalHost={String(settings["portalHost"] ?? "")}
        />

        {/* The user ID and password, beneath the links because it is the
            other way into the same account — and Admin-only, because it
            can lock a customer out of it. */}
        <CustomerLoginPanel
          customerId={customer.id}
          company={String(f.company ?? "")}
          saved={!isNew}
          canEdit={currentUser?.role === "Admin"}
          api={api}
        />

        {/* Microsoft tenants: asking the customer for what Microsoft needs,
            and recording the tenant that comes back. Below the portal links
            because it issues one of the same kind — and because this is the
            part of the record that can hold somebody else's credential, so
            it does not want to sit among the fields people type past. */}
        <TenantPanel
          customerId={customer.id}
          customerName={String(f.company ?? "")}
          saved={!isNew}
          currentUserId={currentUser?.id ?? ""}
          portalHost={String(settings["portalHost"] ?? "")}
          onApply={(answers) => setF((cur) => ({
            ...cur,
            /* Only what maps onto a customer field, and only where the
               customer actually answered. Their reply is theirs; it does
               not get to blank out what is already on the record. */
            company: answers.companyName || cur.company,
            contact: [answers.firstName, answers.lastName].filter(Boolean).join(" ") || cur.contact,
            email: answers.businessEmail || cur.email,
            website: answers.companyWebsite || cur.website,
            gstin: answers.gstin || cur.gstin,
            address: answers.address1 || cur.address,
            city: answers.city || cur.city,
            state: answers.state || cur.state,
            country: answers.country || cur.country,
            pincode: answers.pincode || cur.pincode,
            phone: answers.contactPhone || cur.phone,
            altPhone: answers.mobilePhone || cur.altPhone,
          }))}
        />
        </>
        ) : null}

        {/* Signed POs, credit applications, GST certificates — the paperwork
            a customer record acquires. Kept outside the form's own state:
            files are stored the moment they are dropped, so they survive
            closing this sheet without saving. */}
        {on("files") ? (
        <div ref={filesRef}>
        <AttachmentsPanel
          recordType="customer"
          recordId={customer.id}
          ownerId={f.ownerId}
          currentUser={{ id: currentUser?.id ?? "", name: currentUser?.name ?? "", role: currentUser?.role }}
          title="Documents"
        />
        {/* THE INVOICES THEMSELVES, which live on their bills rather than
            on the customer — see BillFilesPanel for why that is right and
            why they still have to be reachable from here. Below the
            customer's own files because those are what somebody attached
            deliberately to the account; these arrived as a side-effect of
            billing. */}
        <Card title="Invoices uploaded for this customer">
          <BillFilesPanel billIds={billIds} />
        </Card>
        </div>
        ) : null}

        {f.stage === "lost" && f.lostReason ? (
          <div className="row-tight">
            <Chip tone="bad">Lost</Chip>
            <span className="field-hint">{f.lostReason}{f.lostCompetitor ? ` — ${f.lostCompetitor}` : ""}</span>
          </div>
        ) : null}
        </div>
      </div>

      {/* Raised from the account, for the customer who just rang. It
          opens assigned to whoever raised it — somebody typing a
          customer's problem into the CRM has already picked it up. */}
      {currentUser && customer.id ? (
        <RaiseTicketDialog
          open={raisingTicket}
          customerId={customer.id}
          customerName={customerLabel(f)}
          onClose={() => setRaisingTicket(false)}
          onRaised={(reference) => {
            toast(`Ticket ${reference} raised, assigned to you.`);
            /* The tile above counts what support is carrying. Counting
               the new one here rather than re-reading the queue: the
               server has already told us it exists, and a second round
               trip to learn what we just did is a round trip. */
            setTicketCounts((cur) => ({
              open: (cur?.open ?? 0) + 1,
              inProgress: cur?.inProgress ?? 0,
            }));
          }}
        />
      ) : null}

      {/* The renewals screen's own editor, with the customer locked: on
          their account, asking which customer is asking a question the
          screen can already see the answer to — and leaves room to file
          the licence against the wrong one. */}
      {newSub && onSaveSubscription ? (
        <SubscriptionModal
          sub={newSub}
          lockCustomer
          customers={[]}
          onClose={() => setNewSub(null)}
          onSave={(sub) => {
            onSaveSubscription(sub);
            setNewSub(null);
            toast("Subscription saved.", "good");
          }}
        />
      ) : null}

      {/* Read the uploaded invoice, show what it read, file it as a bill.
          The customer comes from this record and is never guessed at from
          the name printed on the file. */}
      {uploading && currentUser ? (
        <UploadInvoiceFlow
          open
          deal={{
            customerId: customer.id,
            customerName: customerLabel(f),
            /* No quotation behind this one: it was raised outside the CRM
               and uploaded against the account directly. A number invented
               here would appear in the bill's notes as "Won from ...",
               claiming a document that does not exist. */
            number: "",
            amount: 0,
            currency: String(f.currency ?? "INR"),
            contactName: String(f.contact ?? ""),
            email: String(f.email ?? ""),
            phone: String(f.phone ?? ""),
          }}
          customers={[{
            id: customer.id,
            company: f.company,
            contact: f.contact,
            email: f.email,
            phone: f.phone,
            gstin: f.gstin,
          }]}
          currentUser={{ id: currentUser.id, name: currentUser.name }}
          companyId={companyId ?? null}
          sellerNames={[String((settings["company"] as { name?: string } | undefined)?.name ?? "").trim()]
            .filter(Boolean)}
          advances={vouchers}
          /* THE THREAD BACK TO THE QUOTATION. The account already knows
             every document raised for this customer; without handing
             them over, an invoice uploaded here could only ever be filed
             against nothing. */
          /* Bills filtered out: an invoice is filed against a
             quotation or a proforma, and the list now carries the
             customer's other invoices too. Offering those would let one
             invoice be filed against another. */
          documents={openableDocuments(profile?.documents ?? [])}
          onClose={() => setUploading(false)}
          onAdded={(bill, file) => {
            setUploading(false);
            onBillAdded?.();
            reloadVouchers();
            /* IT GOES BY ITSELF. The upload was for sending it; asking
               again, after the figures have already been checked once on
               the form, is a second button between the customer and their
               invoice. The dialog opens only when the automatic send
               cannot happen or did not work. */
            void autoSend(bill, file);
          }}
        />
      ) : null}

      <ApplyAdvanceDialog
        open={!!applying}
        advance={applying}
        /* The bills with something still owed on them, which is exactly
           the set an advance can go against. */
        bills={profile?.outstanding.bills ?? []}
        busy={applyBusy}
        onApply={(billId) => void doApply(billId)}
        onClose={() => { if (!applyBusy) setApplying(null); }}
      />

      {refunding && currentUser ? (
        <RefundAdvanceDialog
          open
          against={refunding}
          customer={f}
          currentUser={currentUser}
          settings={settings}
          companyId={companyId ?? null}
          api={api}
          onClose={() => setRefunding(null)}
          onIssued={() => { onBillAdded?.(); reloadVouchers(); }}
        />
      ) : null}

      {/* THE QUESTION NAMES THE LINE AND WHAT IT DOES TO THE BALANCE.
          These are the figures somebody reads down the phone to an
          accounts department, so "are you sure?" on its own is not
          enough to decide by. */}
      <Confirm
        open={!!retracting}
        title={retractPlan?.can
          ? `${retractPlan.verb} this line?`
          : "This line cannot be corrected here"}
        body={!retractPlan ? "" : retractPlan.can
          ? `${retractPlan.what} — ${moneyList(Math.abs(retracting!.change), retracting!.currency)}.${retractPlan.warning ? ` ${retractPlan.warning}` : ""}`
          : retractPlan.why}
        confirmLabel={retractPlan?.can ? retractPlan.verb : "Close"}
        tone="danger"
        onConfirm={() => {
          if (!retracting) return;
          if (!retractPlan?.can) { setRetracting(null); return; }
          void doRetract(retracting);
        }}
        onCancel={() => setRetracting(null)}
      />

      {whatsAppInvoice ? (
        <SendInvoiceWhatsAppDialog
          open
          billId={whatsAppInvoice.billId}
          invoiceNo={whatsAppInvoice.invoiceNo}
          onClose={() => setWhatsAppInvoice(null)}
          onSent={() => onBillAdded?.()}
        />
      ) : null}

      {orderUpdate && currentUser ? (
        <OrderStatusDialog
          open
          customer={{
            id: f.id,
            name: f.company ?? "",
            contactName: f.contact ?? "",
            email: f.email ?? "",
            phone: f.phone ?? "",
          }}
          senderName={currentUser.name}
          companyName={String(settings?.["name"] ?? "")}
          sending={sendingOrder}
          vendors={stepVendors}
          loadSteps={loadRedemptionSteps}
          saveSteps={saveRedemptionSteps}
          onClose={() => setOrderUpdate(false)}
          onSend={async (req) => {
            if (!api) { toast("Sending needs a deployed site.", "bad"); return; }
            setSendingOrder(true);
            try {
              const out = await sendOrderStatus(req, {
                api,
                companyName: String(settings?.["name"] ?? ""),
                replyTo: currentUser.email ?? "",
                recordKeys: recordActivationKeys,
                /* The HTML is built from the SAME fields the plain text
                   is, so the two parts of the message cannot drift. */
                renderHtml: (fields) => buildEmailHtml({
                  body: orderStatusBody(fields),
                  sender: {
                    name: currentUser.name,
                    email: currentUser.email ?? "",
                    phone: senderNumber(currentUser.phone, settings?.["phone"]).number,
                  },
                  company: emailCompanyFrom(settings ?? {}),
                  quotation: null,
                  keyBlock: (fields.keys ?? []).length
                    ? { keys: fields.keys ?? [], redemption: fields.redemption ?? "" }
                    : null,
                }),
              });
              toast(out.report, out.ok ? "good" : "bad");
              if (out.ok) setOrderUpdate(false);
            } catch (err) {
              toast(err instanceof Error ? err.message : String(err), "bad");
            } finally {
              setSendingOrder(false);
            }
          }}
        />
      ) : null}

      {takingAdvance && currentUser ? (
        <RecordAdvanceDialog
          open
          customer={f}
          currentUser={currentUser}
          settings={settings}
          companyId={companyId ?? null}
          api={api}
          onClose={() => setTakingAdvance(false)}
          onIssued={() => { onBillAdded?.(); reloadVouchers(); }}
          /* WHAT THIS MONEY CAN PAY FOR. Proformas and invoices only —
             a quotation is an offer, and nobody settles an offer. The
             ones already covered are filtered out, so the list is what
             can actually be chosen. */
          settleable={settleable(
            (profile?.documents ?? [])
              .filter((d) => d.source === "proforma" || d.source === "invoice")
              .map((d) => ({
                kind: d.source === "invoice" ? "invoice" as const : "proforma" as const,
                id: d.id,
                number: d.number,
                date: d.date ?? "",
                /* The row carries it as a string, formatted for the
                   table. Settling is arithmetic, so it is read back. */
                total: Number(d.amount) || 0,
                currency: d.currency ?? "INR",
                status: d.status,
              })),
            vouchers,
          )}
          receipts={vouchers}
        />
      ) : null}

      {sendingInvoice && currentUser ? (
        <SendInvoiceDialog
          open
          bill={withCustomerCc(sendingInvoice.bill)}
          file={sendingInvoice.file}
          reason={sendingInvoice.reason}
          currentUser={currentUser}
          settings={settings}
          companyId={companyId ?? null}
          api={api}
          onClose={() => setSendingInvoice(null)}
        />
      ) : null}
    </Modal>
  );
}

/* ── live duplicate check ──────────────────────────────────────────── */

/**
 * Ask the database whether this customer already exists, on leaving a field.
 *
 * ONLY FOR NEW RECORDS. Editing an existing customer must not raise a
 * "duplicate of itself" alarm, and the person editing already knows the
 * record exists — they are looking at it.
 *
 * "Checking…" is shown because there is a real network round trip behind it,
 * not to make an instant answer look like work. The check has to reach the
 * server precisely because the browser cannot see other people's customers —
 * see src/data/duplicateCheck.ts.
 */
function useDuplicateCheck(draft: Customer, original: Customer) {
  const [state, setState] = useState<"idle" | "checking" | "clear" | "found">("idle");
  const [hit, setHit] = useState<DuplicateHit | null>(null);
  /* What was last asked about, so leaving the same field twice does not ask
     the same question again. */
  const asked = useRef("");
  const isNew = !original.company && !original.gstin && !original.phone;

  const check = useCallback(() => {
    if (!isNew || !duplicateCheckAvailable()) return;

    const fields = {
      company: (draft.company ?? "").trim(),
      phone: (draft.phone ?? "").trim(),
      gstin: (draft.gstin ?? "").trim(),
    };
    const key = `${fields.company}|${fields.phone}|${fields.gstin}`;
    if (!fields.company && !fields.phone && !fields.gstin) { setState("idle"); return; }
    if (key === asked.current) return;
    asked.current = key;

    setState("checking");
    void checkDuplicate(fields)
      .then((found) => {
        setHit(found);
        setState(found ? "found" : "clear");
      })
      .catch((err) => {
        /* A check that could not run is NOT a clean result. Saying "no
           existing customer found" because the network dropped is the one
           answer this must never give. */
        console.error("duplicate check failed:", err);
        setState("idle");
      });
  }, [draft.company, draft.phone, draft.gstin, isNew]);

  const hint =
    state === "checking" ? <span className="inline-check">Checking…</span>
    : state === "clear" ? <span className="inline-check is-good">✓ No existing customer found</span>
    : state === "found" && hit
      ? <span className="inline-check is-warn">
          ⚠ {hit.company} already exists{hit.ownerName ? `, with ${hit.ownerName}` : ""}
        </span>
    : undefined;

  return { check, hint, hit, found: state === "found" };
}
