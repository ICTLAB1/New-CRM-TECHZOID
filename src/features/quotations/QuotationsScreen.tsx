import { useEffect, useMemo, useRef, useState } from "react";
import { sortDocuments } from "../../domain/documents/order";
import { useDismissOnBack } from "../../app/useDismissOnBack";
import type { Intent } from "../../app/intent";
import { isOffline } from "../../data/offline";
import { Presence } from "../../components/Presence";
import { PageHead } from "../../app/AppShell";
import { Button, Card, Chip, Empty, Input, Select, Tabs } from "../../components/primitives";
import { Confirm, Modal } from "../../components/Modal";
import { GoodsReceiptDialog } from "../purchasing/GoodsReceiptDialog";
import { PurchaseBillDialog } from "../purchasing/PurchaseBillDialog";
import { removeAttachmentsFor } from "../../data/attachments";
import { useToast } from "../../components/Toast";
import { SettlementNotice } from "./SettlementNotice";
import { vouchersForCustomers } from "../../data/receiptVouchers";
import { canBePaid, settlementLabel, settlementOf, type Settlement } from "../../domain/receipts/against";
import { DocumentEditor } from "./DocumentEditor";
import { motion } from "motion/react";
import { layoutSpring } from "../../components/motion";
import { documentModelFor } from "./useDocumentModel";
import { previewPdf } from "../../documents/pdf/deliver";
import { loadArabicFont } from "../../documents/pdf/arabicFont";
import { SaveFlowOverlay, type SaveFlowState } from "../../components/SaveFlow";
import {
  applyCustomer, duplicateQuotation, effectiveStatus, invoiceFrom, newProforma, newPurchaseOrder, newQuotation,
  proformaFromQuotation, INVOICE_STATUSES, PURCHASE_ORDER_STATUSES, QUOTE_STATUSES,
  type DocSettings, type SalesDocument,
} from "../../domain/documents/create";
import type { Customer } from "../../domain/customers/customer";
import { advancesPipeline, concludedAt, isConcluded, stageAfterQuotation } from "../../domain/pipeline/advance";
import { stageOf, type LostDetail, type StageId } from "../../domain/pipeline/stages";
import {
  OUTCOME_LABEL, outcomesFor, stageAfterOutcome, statusAfterOutcome, wonValueFor, type Outcome,
} from "../../domain/documents/outcome";
import { LostReasonModal } from "../pipeline/LostReasonModal";
import { cancelledNote, mergeBlockers, mergeQuotations } from "../../domain/documents/merge";
import { UploadInvoiceFlow } from "../paymentTracker/UploadInvoiceFlow";
import { uploadedBrandLogos } from "../../domain/documents/brandLogo";
import { cancelFollowUps } from "../../data/followups";
import { customerLabel } from "../../domain/customers/customer";
import { DEFAULT_PREFIX, buildDocNumber, fyLabel } from "../../domain/numbering/docNumber";
import { docSeries, nextDocNumber } from "../../data/docNumber";
import { OBJ_TYPE } from "../../domain/documents/objType";
import { orderFromProforma, type SalesOrder } from "../../domain/orders/create";
import type { CatalogProduct } from "../../domain/catalog/types";
import { QuoteComposer } from "./QuoteComposer";
import { SavedViews } from "../../components/SavedViews";
import { InlineSelect } from "../../components/InlineSelect";
import { computeDocument } from "../../domain/tax/compute";
import { formatTotals, isMixed, moneyList, totalsByCurrency } from "../../domain/currency/format";
import { fmtDate, isOverdue, TODAY } from "../../domain/dates";
import { receiptStatusLabel, summarizeReceipts } from "../../domain/purchasing/receipts";
import type { Tone } from "../../components/primitives";
import type { DocImages } from "../../documents/pdf/render";
import type { DocType } from "../../domain/documents/model";
import type { BankAccount } from "../../domain/banking/accounts";
import type { IntegrationsApi } from "../../integrations/api";

const STATUS_TONE: Record<string, Tone> = {
  Draft: "neutral", Sent: "accent", Accepted: "good", Paid: "good",
  Rejected: "bad", Expired: "bad",
  /* Purchase orders track goods arriving rather than a customer agreeing. */
  Issued: "accent", Acknowledged: "accent", "Partially Received": "warn",
  Received: "good", Cancelled: "bad",
};

export interface QuotationsScreenProps {
  docType: "quotation" | "proforma" | "purchase_order" | "invoice";
  documents: SalesDocument[];
  customers: Customer[];
  catalog: CatalogProduct[];
  settings: Record<string, unknown>;
  docImages?: DocImages;
  api: IntegrationsApi;
  /* designation and phone go onto the documents this screen raises, so
     the customer can see who to call — see authorFields in create.ts. */
  currentUser: { id: string; name: string; email?: string; designation?: string; phone?: string; role?: string };
  /** Which business these documents belong to, for the price book. */
  companyId?: string | null;
  onChange: (documents: SalesDocument[], settings: Record<string, unknown>) => void;
  /** Moves the customer along the pipeline board when a quotation reaches
   *  them. Absent on the screens where that would make no sense. */
  onCustomerStage?: (customerId: string, stage: string, requote?: boolean) => void;
  /** Records what BECAME of a deal — won, lost, or agreed — rather than
   *  nudging it along as paperwork goes out. Carries what a win was worth
   *  and why a loss was lost, which `onCustomerStage` has no room for. */
  onDealOutcome?: (customerId: string, stage: StageId, detail?: { value?: number; lost?: LostDetail }) => void;
  /** Catches this browser up with a counter the database has just advanced.
   *  Local only — it writes nothing back, so it works for a salesperson,
   *  who may not edit settings. */
  onSettingsNote?: (settings: Record<string, unknown>) => void;
  /** A customer created from inside the document editor. This screen does
   *  not own the customer list, so it passes the new record up to whoever
   *  does; it comes back down through `customers`. */
  onCreateCustomer?: (customer: Customer) => void;
  /** Save a customer corrected from inside the document editor. Separate
   *  from onCreateCustomer, which prepends — see upsertCustomer. */
  onUpdateCustomer?: (customer: Customer) => void;
  /** Take the user to this customer's own screen, account open. */
  onOpenCustomerRecord?: (customerId: string) => void;
  /** Everybody who could own a customer, and the workspace's extra customer
   *  fields — for that same form. */
  team?: { id: string; name: string }[];
  customFields?: { id: string; label: string }[];
  /** Raising a proforma from a quotation hands it to the proformas screen. */
  /** Save a bank account added from inside the document editor. The editor
   *  cannot write settings itself, so this screen — which already owns the
   *  settings write on save — does it. Undefined for anyone who may not
   *  change settings. */
  onCreateBankAccount?: (account: BankAccount) => void;
  onCreateProforma?: (proforma: SalesDocument) => void;
  /** Raising a tax invoice hands it to the invoices screen. */
  onCreateInvoice?: (invoice: SalesDocument) => void;
  /** Confirming a proforma as a sales order hands it to the orders screen.
   *  Without this the whole Deliver section — sales orders and the dispatch
   *  challans raised from them — had no way in at all. */
  onCreateOrder?: (order: SalesOrder) => void;
  /** What already exists downstream, so the same document is never turned
   *  into a second proforma, order or tax invoice by a double click. */
  related?: { proformas: SalesDocument[]; invoices: SalesDocument[]; orders: SalesOrder[] };
  /** Open a document, or start a new one, on arrival. */
  intent?: Intent | null;
}

export function QuotationsScreen({
  docType, documents, customers, catalog, settings, docImages, api, currentUser, companyId,
  onChange, onCustomerStage, onDealOutcome, onSettingsNote, onCreateBankAccount, onCreateProforma, onCreateInvoice, onCreateOrder,
  onCreateCustomer, onUpdateCustomer, onOpenCustomerRecord, team = [], customFields = [], related, intent,
}: QuotationsScreenProps) {
  const toast = useToast();
  const [editing, setEditing] = useState<SalesDocument | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");

  /**
   * What has been received against each document on this screen.
   *
   * ASKED FOR, after the customer account and the open document
   * learned to say it: the proformas list should say it too, since
   * that is where somebody goes to see which ones are still owed.
   *
   * ONE READ FOR THE SCREEN. Loaded for the customers whose documents
   * are listed, not per row — a few hundred round trips to decide a
   * line of text would be worse than not showing it. Only on document
   * types money can arrive against; a quotation is an offer and on a
   * purchase order the money goes the other way.
   */
  const [settledByDoc, setSettledByDoc] = useState<Map<string, Settlement>>(new Map());
  const takesMoney = canBePaid(docType);
  useEffect(() => {
    if (!takesMoney) { setSettledByDoc(new Map()); return; }
    let live = true;
    /* Read here rather than from the shared `sellerState` below, which
       is declared further down this component. */
    const ownState = ((settings["company"] as { state?: string })?.state) ?? "Delhi";
    const ids = documents.map((d) => d.customerId).filter((id): id is string => !!id);
    void vouchersForCustomers(ids)
      .then((vouchers) => {
        if (!live) return;
        const out = new Map<string, Settlement>();
        for (const d of documents) {
          const s = settlementOf(
            {
              kind: docType === "invoice" ? "invoice" : "proforma",
              id: d.id,
              number: d.number,
              date: d.date ?? "",
              total: computeDocument(d, ownState).grand,
              currency: d.currency || "INR",
            },
            vouchers,
          );
          if (s.receipts.length) out.set(d.id, s);
        }
        setSettledByDoc(out);
      })
      /* A READ THAT FAILS SAYS NOTHING, rather than "nothing received"
         on every row — the second is a claim about the customers'
         money that this screen could not check. */
      .catch(() => { if (live) setSettledByDoc(new Map()); });
    return () => { live = false; };
  }, [documents, docType, takesMoney, settings]);

  const [owner, setOwner] = useState("all");
  const [customer, setCustomer] = useState("all");
  const [confirmDelete, setConfirmDelete] = useState<SalesDocument | null>(null);
  const [receiving, setReceiving] = useState<SalesDocument | null>(null);
  /* The purchase order whose vendor invoice is being filed. */
  const [billing, setBilling] = useState<SalesDocument | null>(null);
  /* A loss asks for a reason AFTER it has been recorded, never before —
     holding the move hostage to the reason is what leaves dead deals
     sitting in the pipeline. Same rule as the board. */
  const [pendingLost, setPendingLost] = useState<SalesDocument | null>(null);
  /* A win earns the obvious next question, which is the whole point of
     recording it here rather than in a dropdown. */
  const [wonNext, setWonNext] = useState<SalesDocument | null>(null);
  /* "We already have the invoice" — the third answer to a win, and the
     commonest one for a reseller whose billing is done in Tally. */
  const [uploadingFor, setUploadingFor] = useState<SalesDocument | null>(null);
  /* Ticked rows, for merging. Quotations only: a proforma or an invoice is
     a demand for money against a number somebody may already have paid
     against, and consolidating those is an accounting decision, not a
     tidy-up. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const canPick = docType === "quotation";
  const pickedDocs = useMemo(
    () => documents.filter((d) => picked.has(d.id)),
    [documents, picked],
  );

  /**
   * Several quotations into one draft.
   *
   * THE ORIGINALS ARE CANCELLED, and that is the point rather than tidiness:
   * two live quotations beside a merged third means the customer can accept
   * whichever suits them, and all three are offers. Each keeps its number
   * and gains a note saying where it went.
   */
  const mergePicked = async () => {
    const why = mergeBlockers(pickedDocs);
    if (why.length) { toast(why[0]!, "bad"); return; }

    const allocated = await allocateNumber(mergeQuotations(pickedDocs, settings as DocSettings, TODAY()));
    if (!allocated) return;
    const { doc: merged, seq } = allocated;

    const note = cancelledNote(merged.number);
    const sourceIds = new Set(pickedDocs.map((d) => d.id));
    onChange(
      [merged, ...documents.map((d) => (sourceIds.has(d.id)
        ? { ...d, status: "Cancelled", notes: [d.notes?.trim(), note].filter(Boolean).join("\n"), updatedAt: Date.now() }
        : d))],
      settings,
    );
    noteSequence(seq);
    setPicked(new Set());
    toast(`Merged ${pickedDocs.length} quotations into ${merged.number}. The originals are cancelled.`, "good");
    setEditing(merged);
  };
  const saving = useRef(false);

  /* The document editor fills the screen, so Back has to mean "close it"
     rather than "leave the CRM" — the same thing Cancel does, and the same
     thing the gesture means everywhere else on a phone. */
  useDismissOnBack(!!editing, () => { setEditing(null); });

  const isPo = docType === "purchase_order";
  const isInvoice = docType === "invoice";
  const label = isPo ? "Purchase order" : isInvoice ? "Tax invoice" : docType === "proforma" ? "Proforma" : "Quotation";
  const sellerState = ((settings["company"] as { state?: string })?.state) ?? "Delhi";

  const customerOf = (doc: SalesDocument): Customer | null =>
    customers.find((c) => c.id === doc.customerId) ?? null;

  /* Offered on quotations only. A proforma's outcome is whether it was
     paid, which it already tracks; a purchase order faces a supplier and
     has no deal behind it at all. */
  const canRecordOutcome = docType === "quotation" && !!onDealOutcome;

  /* Which series each document type draws from — a function of the TYPE,
     because this screen also raises documents of other types. See
     docSeries in src/data/docNumber.ts for what went wrong when it was not. */
  const seriesFor = (of: DocType) => docSeries(of, settings);
  const seqKey = seriesFor(docType).seqKey;

  /**
   * The number a document about to be saved for the first time should carry.
   *
   * The counter is advanced by the database, in one statement, because the
   * browser could not do it: `settings` is writable only by an admin or a
   * manager, so a salesperson's bump was rejected by row-level security and
   * the rejection was swallowed — every quotation they raised came out with
   * the same number. See src/data/docNumber.ts.
   *
   * A number somebody typed over is theirs and is returned untouched.
   */
  /**
   * Take the next number in the series — or refuse, with null.
   *
   * NO CONNECTION MEANS NO DOCUMENT, which is a change. This used to hand
   * back a placeholder, "OFFLINE-A1B2C", and let the document be saved on
   * the device to be renumbered when the signal returned. The CRM is online
   * only now: that save would be refused a moment later, so the placeholder
   * bought nothing but a quotation on screen with a number that was never
   * real and a record that was never kept.
   *
   * The series itself is the reason it cannot simply be guessed here: it
   * lives in the database, and a number worked out on this phone could be
   * the one a colleague is taking at the same moment. Two quotations with
   * one number is a worse day than a quotation that has to wait.
   */
  const allocateNumber = async (
    doc: SalesDocument,
    of: DocType = docType,
  ): Promise<{ doc: SalesDocument; seq: number | null } | null> => {
    if (!doc.autoNumber) return { doc, seq: null };
    if (isOffline()) {
      toast("No connection — this needs the number series on the server. Try again when you're back online.", "bad");
      return null;
    }
    const { objType, kind, seqKey: key, prefix } = seriesFor(of);
    /* One instant for both the series and the label, so a save at the stroke
       of midnight on 31 March cannot draw from one financial year and print
       the other. */
    const now = new Date();
    const seq = await nextDocNumber(objType, fyLabel(now), kind, Number(settings[key]) || 1);
    return { doc: { ...doc, number: buildDocNumber(prefix, seq, now), autoNumber: false }, seq };
  };

  /** Keep this browser's copy of the counter level with the database, which
   *  the allocation above has just moved. Not a settings edit — nothing is
   *  written back, which is what makes it safe for a salesperson to do. */
  const noteSequence = (seq: number | null, key: string = seqKey) => {
    if (seq === null) return;
    onSettingsNote?.({ ...settings, [key]: seq + 1 });
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = documents.filter((d) => {
      if (status !== "all" && effectiveStatus(d) !== status) return false;
      if (owner !== "all" && d.ownerId !== owner) return false;
      /* BY CUSTOMER ID, not by the name printed on the document. The name
         is a copy taken when the document was raised, so a customer since
         renamed has old documents under the old name — picking them by
         name would quietly leave those out, which is exactly the history
         somebody opening a customer's file is looking for. */
      if (customer !== "all" && (d.customerId || "") !== customer) return false;
      if (!q) return true;
      return [d.number, d.billName, d.vendorName, d.referenceNo, d.subject].some((v) => (v ?? "").toLowerCase().includes(q));
    });
    /* SORTED, which it never was: the list came out in whatever order the
       store returned, which is neither the order they were raised in nor
       the order their numbers run in. See domain/documents/order.ts. */
    return sortDocuments(matching);
  }, [documents, query, status, owner, customer]);

  /* Per currency, never one figure. Adding a dollar proforma to a rupee one
     produces a number that is wrong by the whole of the dollar one, and
     looks authoritative doing it. */
  const shownTotals = useMemo(
    () => totalsByCurrency(
      shown,
      (d) => computeDocument(d, sellerState).grand,
      (d) => d.currency,
      String(settings["defaultCurrency"] ?? "INR"),
    ),
    [shown, sellerState, settings],
  );

  /* THE CUSTOMERS WHO HAVE DOCUMENTS ON THIS SCREEN, not the whole address
     book. A quotations list offering six hundred customers, of whom
     forty have ever been quoted, is a list you scroll rather than use.
     Named from the customer record where it still exists, and from the
     document otherwise, so a deleted customer's quotations stay findable.
     Counted, because "Acme (7)" tells you whether it is worth opening. */
  const customersWithDocs = useMemo(() => {
    const names = new Map(customers.map((c) => [c.id, c.company || c.contact || ""]));
    const seen = new Map<string, { id: string; name: string; count: number }>();
    for (const d of documents) {
      const id = d.customerId || "";
      if (!id) continue;
      const row = seen.get(id);
      if (row) row.count += 1;
      else seen.set(id, { id, name: names.get(id) || d.billName || "Unnamed customer", count: 1 });
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [documents, customers]);

  /* Owners by NAME. The documents only carry the owner's id; the team list
     turns it into a person. Anyone no longer on the team keeps a readable
     label rather than a raw id. */
  const owners = useMemo(() => {
    const names = new Map(team.map((t) => [t.id, t.name]));
    return [...new Set(documents.map((d) => d.ownerId))]
      .filter(Boolean)
      .map((id) => ({ id, name: names.get(id) || "Former team member" }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [documents, team]);

  /* `for` is the customer it is being raised against, when one is already
     known — somebody pressed Quotation on a customer rather than starting
     from this screen. Picking the same customer again out of a list of
     267, having just had them open, is work the CRM can do itself. */
  const create = (forCustomer: Customer | null = null) => {
    const opts = { settings: settings as DocSettings, user: currentUser, customer: forCustomer };
    const made = isPo ? newPurchaseOrder(opts)
      : isInvoice ? invoiceFrom(null, settings as DocSettings, currentUser)
      : docType === "proforma" ? newProforma(opts)
      : newQuotation(opts);
    /* An invoice is built from a source document rather than a customer,
       so the party is applied here — the same call the picker makes, which
       is what carries the delivery address and the terms across too. */
    setEditing(isInvoice && forCustomer
      ? applyCustomer(made, forCustomer, settings as DocSettings, docType)
      : made);
  };
  useEffect(() => {
    if (!intent) return;
    if (intent.kind === "new") {
      /* A new document's intent carries a customer id when it was started
         from that customer. No id, or one no longer in the list, simply
         opens an empty document — never a half-filled one addressed to
         somebody who is not there. */
      create(intent.id ? customers.find((c) => c.id === intent.id) ?? null : null);
      return;
    }
    const d = documents.find((x) => x.id === intent.id);
    if (!d) return;
    if (intent.kind === "copy") {
      /* OPENED, not just filed. Somebody who asked for a copy from the
         customer's own list is about to change something on it — a
         quantity, a price, which option this one is. Leaving it in the
         list for them to find would be the retyping they were trying to
         avoid, one step removed. */
      void duplicate(d).then((copy) => { if (copy) setEditing(copy); });
      return;
    }
    setEditing(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent?.n]);


  /* What the save is doing, and what it says when it is done. Driven by the
     real round trip below — see components/SaveFlow.tsx. */
  const [flow, setFlow] = useState<SaveFlowState>({ phase: "idle" });

  /* BRAND ARTWORK AN ADMIN UPLOADED, folded in over the artwork that ships
     with the build.

     The strip at the foot of a document already let anybody add a brand
     and upload the vendor's own logo, with no code change. Those uploads
     never reached the ITEM ROWS, so a company that had added Dell's logo
     still got "Dell" in words on every Dell line — and the only way to fix
     that was a developer and a deploy, for artwork already sitting in
     their settings.

     Spread LAST, so settings beats the shipped seed: an admin who uploads
     a newer HP logo has said what HP looks like on their documents, and a
     build-time constant quietly winning over that is the bug. */
  const uploaded = useMemo(() => uploadedBrandLogos(settings["brandingLogos"]), [settings]);
  const images = useMemo(
    () => ({ ...docImages, brands: { ...(docImages?.brands ?? {}), ...uploaded } }),
    [docImages, uploaded],
  );

  /* Through the editor's own model builder, so what the preview shows and
     what the editor showed cannot differ. */
  const previewSaved = async (d: SalesDocument) => {
    /* AWAITED RATHER THAN READ FROM A CACHE. Which document is being
       opened is not known until the row is clicked, so there is nothing
       to preload against. loadArabicFont keeps what it fetched, so this
       is a real wait once per session and a resolved promise after
       that — which is why `window.open` inside previewPdf still counts
       as caused by the click. Falling back to a silently English PDF
       instead would be worse than the wait. */
    const arabicFont = d.arabic === true ? await loadArabicFont() : null;
    const { totals, model } = documentModelFor(d, settings, docType);
    previewPdf({ model, rows: totals.rows, images, arabicFont });
  };

  const save = async (draft: SalesDocument) => {
    /* Allocating a number is a round trip, and the editor stays on screen
       until it comes back. A second click in that window would take a second
       number and file a second copy of the same document. */
    if (saving.current) return;
    saving.current = true;
    /* Set before the await, cleared after it: the ring is on screen for
       exactly as long as the work takes, and for no longer. */
    setFlow({ phase: "working", label: `Filing ${label.toLowerCase()} ${draft.number}…` });
    try {
      const saved = await commit(draft);
      setFlow({
        phase: "done",
        title: `${label} saved`,
        /* The number the DATABASE gave it, which is the whole reason there
           was something to wait for. A new document's provisional number is
           not the one it keeps. */
        number: saved?.number ?? draft.number,
        action: saved
          ? { label: "Open preview", run: () => void previewSaved(saved) }
          : undefined,
      });
      /* Handed back so the still-open editor can take the allocated
         number — see setEditing(doc) in commit. */
      return saved;
    } catch (err) {
      /* A failed save must not look like a successful one. The toast is the
         right channel for an error: it stays until it is read. */
      setFlow({ phase: "idle" });
      toast(err instanceof Error ? err.message : "That document could not be saved.", "bad");
    } finally {
      saving.current = false;
    }
    return undefined;
  };

  const commit = async (draft: SalesDocument) => {
    const exists = documents.some((d) => d.id === draft.id);
    /* The number is taken when a document is actually saved, so opening the
       editor and cancelling does not leave a hole in the series. */
    const allocated = exists ? { doc: draft, seq: null } : await allocateNumber(draft);
    if (!allocated) return;
    const { doc, seq } = allocated;
    const next = exists
      ? documents.map((d) => (d.id === doc.id ? { ...doc, updatedAt: Date.now() } : d))
      : [{ ...doc, updatedAt: Date.now() }, ...documents];
    onChange(next, settings);
    noteSequence(seq);

    /* A quotation the customer has moves the deal to "Quotation Sent".
       Nothing did this before, so the board only ever showed what somebody
       had remembered to drag — see src/domain/pipeline/advance.ts for the
       rules, including the one for quoting an existing client again. */
    let moved: Customer | null = null;
    if (onCustomerStage && doc.customerId && advancesPipeline(docType) && doc.status === "Sent") {
      const customer = customers.find((c) => c.id === doc.customerId);
      const stage = stageAfterQuotation(customer?.stage, {
        concludedAt: concludedAt(customer),
        quotedAt: doc.createdAt,
      });
      if (stage) {
        /* A quotation raised against a customer who was already concluded is
           a genuine re-engagement, and their earlier win stays on the books.
           Anything else is a first-time move up the board, where there is no
           win to keep either way. */
        onCustomerStage(doc.customerId, stage, isConcluded(customer?.stage));
        if (isConcluded(customer?.stage)) moved = customer ?? null;
      }
    }

    /* SAVING DOES NOT CLOSE THE EDITOR. It used to — setEditing(null) —
       and that is wrong for the way these are actually written: a
       quotation is saved part-written, to take a number and to be sure of
       it, and then kept open while the lines, the discount and the terms
       are worked out. Being thrown back to the list on every save meant
       finding the document again to carry on, so people saved as late as
       they dared, which is the opposite of what saving early is for.
       Closing is what Close is for, and Back still does it too.

       The document is put back with the number the DATABASE gave it. A new
       document's provisional number is not the one it keeps, so leaving
       the editor open on the old one would show a number that belongs to
       nothing — and the editor adopts it in turn, which is why save hands
       this back to it.

       ONLY AN EDITOR THAT IS ALREADY OPEN ON THIS DOCUMENT. The status
       dropdown in the list saves through here too, and a plain setEditing
       would have thrown the whole list into the editor every time somebody
       marked a row Accepted. */
    setEditing((cur) => (cur && cur.id === doc.id ? doc : cur));
    /* NO "saved" TOAST HERE ANY MORE. The save flow card is the
       confirmation now, and it carries the allocated number and a way
       straight to the preview. Two notices for one event is how people
       learn to read neither; the card keeps the toast's role="status" so
       a screen reader hears it just the same. */
    /* Bringing a closed deal back onto the board is a bigger thing than a
       save, and it happens to the customer record rather than to the
       document somebody was looking at. Say so, and say what did not
       change: the value they already bought is still in the reports. */
    if (moved) {
      toast(
        `${moved.company || "That customer"} was marked ${stageOf(moved.stage).label} — this quotation puts them back on the board `
        + "under Quotation Sent. What they have already bought stays in the revenue reports.",
        "info",
      );
    }
    return doc;
  };

  const duplicate = async (doc: SalesDocument): Promise<SalesDocument | null> => {
    const allocated = await allocateNumber(
      duplicateQuotation(doc, settings as DocSettings, TODAY(), docType),
    );
    if (!allocated) return null;
    const { doc: copy, seq } = allocated;
    onChange([copy, ...documents], settings);
    noteSequence(seq);
    toast(`Duplicated as ${copy.number}, back to Draft.`, "good");
    return copy;
  };

  /**
   * A tax invoice raised against this document.
   *
   * IT TAKES A NUMBER OUT OF THE INVOICE SERIES BEFORE IT IS FILED. It did
   * not, and the number `invoiceFrom` puts on the draft is only a preview
   * drawn from this browser's copy of the counter — so every tax invoice
   * raised this way came out as INV/2026-27/0001, over and over, while the
   * database series sat untouched. Three identical numbers reached the live
   * workspace before this was found. A tax invoice series that repeats
   * itself is not a cosmetic problem: it is the number a customer pays
   * against and the number a GST return is filed under.
   */
  /** The document already made from this one, if any. */
  const existing = (doc: SalesDocument, kind: "proforma" | "invoice" | "order"): string | null => {
    if (!related) return null;
    if (kind === "proforma") return related.proformas.find((p) => p.quoteId === doc.id)?.number ?? null;
    if (kind === "invoice") return related.invoices.find((i) => i.quoteId === doc.id && i.status !== "Cancelled")?.number ?? null;
    return related.orders.find((o) => o.proformaId === doc.id || o.quoteId === doc.id)?.number ?? null;
  };
  const refuseDuplicate = (doc: SalesDocument, kind: "proforma" | "invoice" | "order", what: string): boolean => {
    const no = existing(doc, kind);
    if (!no) return false;
    toast(`${doc.number} already has ${what} ${no}. Open that one instead of raising a second.`, "info");
    return true;
  };

  const raiseInvoice = async (doc: SalesDocument) => {
    if (refuseDuplicate(doc, "invoice", "tax invoice")) return;
    const allocated = await allocateNumber(
      invoiceFrom(doc, settings as DocSettings, currentUser),
      "invoice",
    );
    if (!allocated) return;
    const { doc: inv, seq } = allocated;
    onCreateInvoice?.(inv);
    noteSequence(seq, seriesFor("invoice").seqKey);
    toast(`Tax invoice ${inv.number} raised from ${doc.number}.`, "good");
  };

  const confirmOrder = async (doc: SalesDocument) => {
    if (refuseDuplicate(doc, "order", "sales order")) return;
    if (isOffline()) { toast("A sales order needs its number from the server — confirm it once you're back online.", "info"); return; }
    /* The order number comes from the same database counter every other
       document uses, so two people confirming at once cannot collide. */
    const now = new Date();
    const seq = await nextDocNumber(OBJ_TYPE.order, fyLabel(now), "order", Number(settings["orderSeq"]) || 1);
    const order = {
      ...orderFromProforma(doc, settings as DocSettings),
      number: buildDocNumber(String(settings["orderPrefix"] ?? DEFAULT_PREFIX.order), seq, now),
    };
    onCreateOrder?.(order);
    onSettingsNote?.({ ...settings, orderSeq: seq + 1 });
    toast(`Sales order ${order.number} confirmed from ${doc.number}.`, "good");
  };

  /** Same as raiseInvoice, and it had the same hole: the proforma was filed
   *  carrying the preview number rather than one out of its own series. */
  const raiseProforma = async (doc: SalesDocument) => {
    if (refuseDuplicate(doc, "proforma", "proforma")) return;
    const allocated = await allocateNumber(
      proformaFromQuotation(doc, settings as DocSettings, currentUser),
      "proforma",
    );
    if (!allocated) return;
    const { doc: pf, seq } = allocated;
    onCreateProforma?.(pf);
    noteSequence(seq, seriesFor("proforma").seqKey);
    toast(`Proforma ${pf.number} raised from ${doc.number}.`, "good");
  };

  /* ── what became of the deal ──────────────────────────────────────── */

  /* ONE CLICK, FOUR CONSEQUENCES. Setting the status dropdown to "Accepted"
     used to tell the quotation and nothing else: the deal stayed in
     Quotation Sent on the board, the automatic chasers kept going out to a
     customer who had already said yes, and the win never reached the
     revenue reports. The rules live in domain/documents/outcome.ts; this
     applies them.

     The chasers are cancelled here as well as refused by the runner. The
     runner reads the document's status and stops by itself, so nothing can
     go out wrongly either way — but a salesperson who has just pressed
     "Lost" should see the sequence stop NOW, not learn tomorrow that it
     would have. */
  const recordOutcome = async (doc: SalesDocument, outcome: Outcome, lost?: LostDetail) => {
    const customer = customers.find((c) => c.id === doc.customerId) ?? null;

    await save({ ...doc, status: statusAfterOutcome(outcome) });

    const stage = stageAfterOutcome(outcome, customer?.stage);
    if (stage && doc.customerId) {
      onDealOutcome?.(doc.customerId, stage, {
        /* Only a win freezes a figure, and it is THIS document's total —
           see wonValueFor. */
        value: outcome === "won"
          ? wonValueFor(customer, computeDocument(doc, sellerState).grand)
          : undefined,
        lost,
      });
    }

    /* Best effort, and deliberately not awaited into the outcome: the
       outcome is recorded whether or not the queue could be reached, and a
       sequence that outlives it is stopped by the runner anyway. */
    void cancelFollowUps(doc.id).catch(() => {});

    /* NOTHING TO RECORD IT AGAINST. A document can be raised with a name
       typed straight onto it and no customer linked, and an outcome then
       has no deal to land on: the status changes, and the pipeline board,
       the revenue report and the incentive screen never hear about it.
       That used to happen in silence, behind a dialog that said the deal
       was "now marked Won on the pipeline board, worth ₹…" — which is most
       of what "clicking order won is not working properly" was. So say so,
       and do not open a dialog that would claim otherwise or ask for a
       lost reason there is nowhere to save. */
    if (!doc.customerId) {
      toast(
        `${doc.number} is marked ${statusAfterOutcome(outcome).toLowerCase()}, but no customer is linked to it, `
        + `so this has NOT reached the pipeline board or the revenue report. `
        + `Open ${doc.number}, link the customer on it, then press ${OUTCOME_LABEL[outcome]} again.`,
        "warn",
      );
      return;
    }

    if (outcome === "lost") setPendingLost(doc);
    if (outcome === "won") setWonNext(doc);
    if (outcome === "accepted") {
      toast(`${doc.number} marked accepted. ${customer ? customerLabel(customer) : "The deal"} moves to Negotiation and the follow-ups stop.`, "good");
    }
  };

  /** The reason, saved against the customer after the loss is recorded. */
  const saveLostReason = (doc: SalesDocument, detail: LostDetail) => {
    if (doc.customerId) onDealOutcome?.(doc.customerId, "lost", { lost: detail });
  };

  if (editing) {
    return (
      <main className="page">
        <PageHead
          title={`${label} ${editing.number}`}
          sub={(isPo ? editing.vendorName : editing.billName) || (isPo ? "No supplier named yet." : "No customer linked yet.")}
        />
        {/* ── WHAT HAS BEEN RECEIVED AGAINST IT ────────────────────────
            ASKED FOR: the proforma that asked for the money should say
            when it arrived. Until the receipt was given something to be
            against, the receipt knew which proforma it paid and the
            proforma did not, so a part-paid one looked exactly like an
            unpaid one and was chased as though it were.

            Nothing is rendered where nothing has been received, rather
            than a nil: "no receipts yet" on every draft is noise, and
            on a document nobody has sent it is not even news. */}
        <SettlementNotice doc={editing} docType={docType} />
        <DocumentEditor
          onUpdateCustomer={onUpdateCustomer}
          onOpenCustomerRecord={onOpenCustomerRecord}
          doc={editing}
          docType={docType}
          customers={customers}
          catalog={catalog}
          settings={settings}
          docImages={images}
          api={api}
          currentUser={currentUser}
          companyId={companyId}
          team={team}
          customFields={customFields}
          onCreateCustomer={onCreateCustomer}
          onCreateBankAccount={onCreateBankAccount}
          /* Attaching a file needs a record that exists. A document the
             editor has only just built is not in the workspace yet. */
          saved={documents.some((d) => d.id === editing.id)}
          onSave={save}
          onClose={() => setEditing(null)}
        />
        {/* Rendered in BOTH branches on purpose: the ring belongs to the
            editor the save was started from, and the confirmation that
            follows lands after the editor has closed. One state, two
            places, so the sequence survives the screen changing under
            it. */}
        <SaveFlowOverlay state={flow} onDismiss={() => setFlow({ phase: "idle" })} />
      </main>
    );
  }

  return (
    <main className="page">
      <PageHead
        title={isPo ? "Purchase orders" : isInvoice ? "Tax invoices" : docType === "proforma" ? "Proforma invoices" : "Quotations"}
        sub={`${documents.length} document${documents.length === 1 ? "" : "s"} this financial year.`}
        actions={
          <>
            {/* APPEARS ONLY WITH SOMETHING TICKED, and says how many, so
                nobody presses it wondering what it will take. The reasons a
                set cannot be merged are in the toast rather than in a
                disabled button: "why is this greyed out" is a worse
                question than being told the currencies differ. */}
            {picked.size > 0 ? (
              <Button tone="default" onClick={() => void mergePicked()}>
                Merge {picked.size} quotation{picked.size === 1 ? "" : "s"}
              </Button>
            ) : null}
            <Button tone="primary" onClick={() => create()}>New {label.toLowerCase()}</Button>
          </>
        }
      />

      {/* Quotations only. A purchase order is raised against a supplier's
          offer and an invoice against work already agreed — neither starts
          from somebody describing what they want in a sentence. */}
      {docType === "quotation" ? (
        <QuoteComposer
          settings={settings}
          currentUser={currentUser}
          customers={customers}
          catalog={catalog}
          onDraft={setEditing}
          onCreateCustomer={onCreateCustomer}
        />
      ) : null}

      <Card padded={false}>
        {/* The filter combinations this person keeps coming back to. Above
            the tabs because it sets what the tabs are filtering within. */}
        <SavedViews
          screen={docType}
          current={{ status, owner, query, customer }}
          onApply={(f) => {
            setStatus(f.status ?? "all");
            setOwner(f.owner ?? "all");
            setQuery(f.query ?? "");
            setCustomer(f.customer ?? "all");
          }}
        />
        <div style={{ padding: "0 var(--gap-wide)" }}>
          <Tabs
            active={status}
            onChange={setStatus}
            tabs={[
              { id: "all", label: "All", count: documents.length },
              ...(isPo ? PURCHASE_ORDER_STATUSES
                : isInvoice ? INVOICE_STATUSES
                : QUOTE_STATUSES.filter((s) => docType === "quotation" || s !== "Rejected")).map((s) => ({
                id: s,
                label: s,
                count: documents.filter((d) => effectiveStatus(d) === s).length,
              })),
            ]}
          />
        </div>

        <div className="row wrap" style={{ padding: "var(--gap) var(--gap-wide)" }}>
          <Input style={{ maxWidth: 280 }} placeholder="Search number, customer, reference…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <Select style={{ maxWidth: 220 }} value={customer} onChange={(e) => setCustomer(e.target.value)}>
            <option value="all">Every customer</option>
            {customersWithDocs.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.count})</option>
            ))}
          </Select>
          <Select style={{ maxWidth: 170 }} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="all">Any owner</option>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </Select>
          <span className="grow" />
          <span className="field-hint">
            {shown.length} shown
            {shownTotals.length ? " · " + formatTotals(shownTotals) : ""}
            {isMixed(shownTotals) ? " — kept apart, not added together" : ""}
          </span>
        </div>

        {shown.length === 0 ? (
          <Empty
            title="Nothing here yet"
            body={query ? `No document matches “${query}”.` : `Create a ${label.toLowerCase()} to get started.`}
            action={<Button tone="primary" onClick={() => create()}>New {label.toLowerCase()}</Button>}
          />
        ) : (
          <div className="table-wrap">
            {/* is-live: Motion owns these rows' transforms, so the CSS
                entry animation stands down — see motion.css. */}
            <table className="table is-live">
              <thead>
                <tr>
                  <th style={{ width: 4 }} />
                  {canPick ? (
                    <th style={{ width: 28 }}>
                      <input
                        type="checkbox"
                        aria-label="Select every quotation shown"
                        checked={shown.length > 0 && shown.every((d) => picked.has(d.id))}
                        onChange={(e) => setPicked(e.target.checked ? new Set(shown.map((d) => d.id)) : new Set())}
                      />
                    </th>
                  ) : null}
                  <th>Number</th>
                  <th>{isPo ? "Supplier" : "Customer"}</th>
                  <th>Date</th>
                  <th>{isPo ? "Required by" : isInvoice ? "Payment due" : "Valid until"}</th>
                  <th>Status</th>
                  {/* What has actually turned up, which is a different
                      question from what the buyer did with the order. */}
                  {isPo ? <th>Received</th> : null}
                  <th className="num">Value</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => {
                  const totals = computeDocument(d, sellerState);
                  const live = effectiveStatus(d);
                  const stale = live === "Expired" && d.status === "Sent";
                  return (
                    <motion.tr
                      key={d.id}
                      layout="position"
                      transition={layoutSpring}
                      className={stale ? "needs-warn" : undefined}
                    >
                      <td className="edge-cell" />
                      {canPick ? (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${d.number}`}
                            checked={picked.has(d.id)}
                            onChange={(e) => setPicked((cur) => {
                              const next = new Set(cur);
                              if (e.target.checked) next.add(d.id); else next.delete(d.id);
                              return next;
                            })}
                          />
                        </td>
                      ) : null}
                      <td data-head className="mono strong">
                        <button type="button" className="row-open" onClick={() => setEditing(d)}>{d.number}</button>
                      </td>
                      <td data-label={isPo ? "Supplier" : "Customer"} className="strong">{(isPo ? d.vendorName : d.billName) || "—"}</td>
                      <td data-label="Date" className="muted">{fmtDate(d.date)}</td>
                      <td data-label={isPo ? "Required by" : isInvoice ? "Payment due" : "Valid until"} className={isOverdue(d.validUntil) ? "" : "muted"} style={isOverdue(d.validUntil) ? { color: "var(--warn)" } : undefined}>
                        {fmtDate(d.validUntil)}
                      </td>
                      <td data-label="Status">
                        {/* Changed here rather than by opening the record —
                            the commonest edit on this screen. It goes through
                            `save`, the editor's own path, so marking a
                            quotation Sent still advances the deal on the
                            pipeline board. An Expired row shows Expired and
                            edits the stored status underneath it. */}
                        <InlineSelect
                          value={d.status}
                          options={isPo ? PURCHASE_ORDER_STATUSES : isInvoice ? INVOICE_STATUSES : QUOTE_STATUSES}
                          label={`Status of ${d.number}`}
                          onCommit={(next) => { void save({ ...d, status: next }); }}
                        >
                          <Chip tone={STATUS_TONE[live] ?? "neutral"}>{live}</Chip>
                        </InlineSelect>
                        {/* WHAT HAS BEEN RECEIVED AGAINST IT, under the
                            status, so the list answers "which of these
                            are still owed" without opening each one.
                            Nothing where nothing has been received: a
                            nil on every draft is noise. */}
                        {(() => {
                          const s = settledByDoc.get(d.id);
                          if (!s) return null;
                          const said = settlementLabel(s, moneyList);
                          if (!said) return null;
                          return (
                            <div className={`doc-paid ${s.settled ? "good" : s.over ? "bad" : ""}`}>
                              {said}
                            </div>
                          );
                        })()}
                      </td>
                      {isPo ? <td data-label="Received"><ReceiptCell doc={d} /></td> : null}
                      <td data-label="Value" className="num strong">{moneyList(totals.grand, d.currency)}</td>
                      <td data-actions>
                        <span className="row-tight">
                          {/* WHAT HAPPENED TO IT, on the row, where anybody
                              can say so without opening the document. One
                              click records the lot: the quotation, the deal
                              on the pipeline board, the value in the revenue
                              reports and the automatic chasers. */}
                          {canRecordOutcome
                            ? outcomesFor(d, customerOf(d)?.stage).map((o) => (
                                <Button
                                  key={o}
                                  size="sm"
                                  tone={o === "won" ? "primary" : o === "lost" ? "quiet" : "default"}
                                  onClick={() => void recordOutcome(d, o)}
                                >
                                  {OUTCOME_LABEL[o]}
                                </Button>
                              ))
                            : null}
                          <Button size="sm" tone="quiet" onClick={() => setEditing(d)}>Edit</Button>
                          {isPo && d.status !== "Cancelled" && d.status !== "Draft" ? (
                            <Button size="sm" tone="default" onClick={() => setReceiving(d)}>Receive</Button>
                          ) : null}
                          {/* THE VENDOR'S INVOICE, filed from the order it
                              answers — the only way in, which is what makes
                              "nothing is bought without a purchase order"
                              true rather than merely stated. Not on a draft
                              or a cancelled order: neither was placed. */}
                          {isPo && d.status !== "Cancelled" && d.status !== "Draft" ? (
                            <Button size="sm" tone="quiet" onClick={() => setBilling(d)}>
                              Vendor invoice
                            </Button>
                          ) : null}
                          {/* ON EVERY KIND, not just quotations and purchase
                              orders. Billing the same customer the same thing
                              next month is the commonest thing anybody does
                              with a tax invoice, and the only route was
                              retyping it. The copy is a fresh draft with its
                              own number from its own series, and carries no
                              payments across. */}
                          <Button size="sm" tone="quiet" onClick={() => duplicate(d)}>Duplicate</Button>
                          {docType === "quotation" ? (
                            <Button size="sm" tone="default" onClick={() => raiseProforma(d)}>Proforma</Button>
                          ) : null}
                          {onCreateInvoice && !isPo && !isInvoice ? (
                            <Button size="sm" tone="default" onClick={() => raiseInvoice(d)}>Invoice</Button>
                          ) : null}
                          {onCreateOrder && docType === "proforma" ? (
                            <Button size="sm" tone="default" onClick={() => void confirmOrder(d)}>Sales order</Button>
                          ) : null}
                          <Button size="sm" tone="danger" onClick={() => setConfirmDelete(d)}>Delete</Button>
                        </span>
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Confirm
        open={!!confirmDelete}
        title={`Delete ${confirmDelete?.number}?`}
        body={`${confirmDelete?.billName || "This document"} — this cannot be undone, and the number will not be reused.`}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          /* Nothing cascades from the attachments table to the five tables a
             file can hang off, so the files go with the document here.
             Fire-and-forget: failing to tidy up must never be why a delete
             the user asked for does not happen. */
          if (confirmDelete) void removeAttachmentsFor(docType, confirmDelete.id).catch(() => {});
          onChange(documents.filter((d) => d.id !== confirmDelete?.id), settings);
          toast(`${confirmDelete?.number} deleted.`, "good");
          setConfirmDelete(null);
        }}
        onCancel={() => setConfirmDelete(null)}
      />

      {pendingLost ? (
        <LostReasonModal
          company={customerOf(pendingLost) ? customerLabel(customerOf(pendingLost)!) : (pendingLost.billName || "this deal")}
          onSave={(detail) => { saveLostReason(pendingLost, detail); setPendingLost(null); }}
          onSkip={() => setPendingLost(null)}
        />
      ) : null}

      {/* The next step, OFFERED RATHER THAN TAKEN, and three ways out
          rather than two. This was a Confirm, whose second button is
          always called Cancel — and "Cancel" next to a win somebody has
          just recorded reads as "undo the win", which is the one thing it
          never did. The win is already saved by the time this appears;
          every button here only decides which document gets raised next,
          including the one that raises none. */}
      <Modal
        open={!!wonNext}
        title={`${wonNext?.number} won — what next?`}
        onClose={() => setWonNext(null)}
        footer={
          <>
            <Button tone="quiet" onClick={() => setWonNext(null)}>Skip for now</Button>
            {/* THE ANSWER FOR AN INVOICE THAT ALREADY EXISTS, which for a
                reseller billing out of Tally is most of them. Without it
                the only ways out were to retype a document that exists or
                to skip — and skipping left the money owed with nothing
                chasing it. */}
            <Button
              tone="default"
              onClick={() => { const d = wonNext; setWonNext(null); setUploadingFor(d); }}
            >
              Upload invoice
            </Button>
            {onCreateInvoice ? (
              <Button
                tone="default"
                onClick={() => { const d = wonNext; setWonNext(null); if (d) void raiseInvoice(d); }}
              >
                Raise tax invoice
              </Button>
            ) : null}
            <Button
              tone="primary"
              onClick={() => { const d = wonNext; setWonNext(null); if (d) void raiseProforma(d); }}
            >
              Raise proforma
            </Button>
          </>
        }
      >
        <div className="stack">
          <p style={{ margin: 0 }}>
            {wonNext && customerOf(wonNext) ? customerLabel(customerOf(wonNext)!) : "The customer"} is now marked
            {" "}<span className="strong">Won</span> on the pipeline board, worth{" "}
            <span className="strong">{wonNext ? moneyList(computeDocument(wonNext, sellerState).grand, wonNext.currency) : ""}</span>,
            and the automatic follow-ups have stopped.
          </p>
          <p className="muted" style={{ margin: 0 }}>
            Raise the proforma now if they are paying in advance. If they have given you a purchase order and will
            pay against the bill, raise the tax invoice instead — both carry these lines across. If the invoice has
            already been raised somewhere else, upload it instead and the Payment Tracker will chase it. Skipping
            changes nothing: the win is already recorded, and any of these can be done from this row whenever you
            want.
          </p>
        </div>
      </Modal>

      {/* The invoice somebody already has. Mounted outside the modal above
          because that one is closed on the way in — the win is recorded
          either way, and leaving it open behind a second dialog is how a
          stale "what next?" ends up being answered twice. */}
      {uploadingFor ? (
        <UploadInvoiceFlow
          open
          deal={{
            customerId: customerOf(uploadingFor)?.id ?? null,
            customerName: (() => {
              const c = customerOf(uploadingFor);
              return c ? customerLabel(c) : (uploadingFor.billName || "");
            })(),
            number: uploadingFor.number,
            amount: computeDocument(uploadingFor, sellerState).grand,
            currency: uploadingFor.currency,
            contactName: customerOf(uploadingFor)?.contact ?? "",
            email: customerOf(uploadingFor)?.email ?? "",
            phone: customerOf(uploadingFor)?.phone ?? "",
          }}
          customers={customers}
          currentUser={{ id: currentUser.id, name: currentUser.name }}
          companyId={companyId ?? null}
          sellerNames={[
            String((settings["company"] as { name?: string })?.name ?? "").trim(),
            "TechZoid Technologies",
          ].filter(Boolean)}
          onClose={() => setUploadingFor(null)}
        />
      ) : null}

      {billing && currentUser ? (
        <PurchaseBillDialog
          open
          order={{
            id: billing.id,
            number: billing.number,
            vendorName: String(billing.vendorName ?? ""),
            vendorGstin: String(billing.vendorGstin ?? ""),
            currency: billing.currency,
          }}
          currentUser={{ id: currentUser.id, name: currentUser.name }}
          companyId={companyId ?? null}
          /* Where the accountant's copy goes, if it has been changed
             from the default. */
          settings={settings}
          onClose={() => setBilling(null)}
        />
      ) : null}

      <Presence value={receiving}>
        {(order, open) => (
        <GoodsReceiptDialog
          /* Remounted whenever the delivery count changes, so the prefilled
             quantities reset to what is NOW outstanding. Without this, the
             inputs would still hold the quantities just recorded and a second
             click would double-count the same delivery. */
          key={order.id + ":" + (order.receipts?.length ?? 0)}
          open={open}
          doc={order}
          currentUser={currentUser}
          onSave={(next) => {
            onChange(documents.map((d) => (d.id === next.id ? next : d)), settings);
            /* Kept open on the freshly saved order, so removing a delivery
               that was just logged does not mean reopening the dialog. */
            setReceiving(next);
          }}
          onClose={() => setReceiving(null)}
        />
        )}
      </Presence>

      <SaveFlowOverlay state={flow} onDismiss={() => setFlow({ phase: "idle" })} />
    </main>
  );
}

/** How much of a purchase order has arrived, at a glance. Derived on every
 *  render from the deliveries logged against it — never a stored figure. */
function ReceiptCell({ doc }: { doc: SalesDocument }) {
  const s = summarizeReceipts(doc);
  if (s.lineCount === 0) return <span className="muted">—</span>;
  const tone: Tone = s.status === "complete" ? "good" : s.status === "over" ? "accent" : s.status === "partial" ? "warn" : "neutral";
  return (
    <span className="row-tight">
      <Chip tone={tone}>{receiptStatusLabel(s.status)}</Chip>
      {s.status === "partial" ? <span className="field-hint">{s.pct}%</span> : null}
    </span>
  );
}
