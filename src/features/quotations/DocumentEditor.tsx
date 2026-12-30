import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { Button, Card, Field, Input, Select, Tabs, Textarea } from "../../components/primitives";
import { MoreFields } from "../../components/MoreFields";
import { SearchSelect } from "../../components/SearchSelect";
import { listVendors, vendorsAvailable } from "../../data/vendors";
import { applyVendor, vendorMatching } from "../../domain/purchasing/applyVendor";
import type { Vendor } from "../../domain/purchasing/vendor";
import { customerSubtitle } from "../../domain/customers/search";
import { DocumentActions } from "./DocumentActions";
import { FollowUpStrip } from "./FollowUpStrip";
import { AttachmentsPanel } from "../attachments/AttachmentsPanel";
import { askBeforeSave, useConfirmedAction } from "../../components/useConfirmedAction";
import { useHotkeys } from "../../components/hotkeys";
import { anyDialogOpen } from "../../components/scrollLock";
import { previewPdf } from "../../documents/pdf/deliver";
import { useArabic } from "../../documents/pdf/useArabic";
import { ArabicStrip } from "./ArabicStrip";
import { AnimatedNumber } from "../../components/AnimatedNumber";
import {
  accountSummary, blankAccount, pickBankAccount, readAccounts,
  type BankAccount,
} from "../../domain/banking/accounts";
import { BankAccountFields } from "../settings/BankAccountForm";
import { CostPanel } from "./CostPanel";
import type { CostDocType } from "../../data/lineCosts";
import { effectiveCost } from "../../domain/catalog/vendors";
import type { DocImages } from "../../documents/pdf/render";
import type { IntegrationsApi } from "../../integrations/api";
import { Modal } from "../../components/Modal";
import { CustomerSheet } from "../customers/CustomerSheet";
import { blankCustomer } from "../../domain/customers/customer";
import { PdfPane } from "../../documents/pdf/PdfPane";
import type { DocType } from "../../domain/documents/model";
import { LineItemsEditor } from "./LineItemsEditor";
import { PoApprovalBar } from "../purchasing/PoApprovalBar";
import { withLapsedApproval } from "../../domain/purchasing/poApproval";
import { useDocumentModel } from "./useDocumentModel";
import { clearFinalOffer, markAsFinal } from "../../domain/documents/finalOffer";
import {
  applyCustomer, refreshCustomer,
  INVOICE_STATUSES, PROFORMA_STATUSES, PURCHASE_ORDER_STATUSES, QUOTE_STATUSES,
  type SalesDocument, type DocSettings,
} from "../../domain/documents/create";
import type { Customer } from "../../domain/customers/customer";
import { forCompany, termsSetsFor, suggestTermsSet, LEGAL_NOTICE } from "../../domain/documents/terms";
import { currencyOptions, getCurrency } from "../../domain/currency/currencies";
import { TAX_TYPES } from "../../domain/tax/types";
import { exportPosture } from "../../domain/tax/exportTax";
import { STATE_NAMES } from "../../domain/geo/states";
import type { CatalogProduct } from "../../domain/catalog/types";
import { readActiveCompany } from "../../data/companies";
import { PriceBookPicker } from "../priceBook/PriceBookPicker";
import { searchPriceBook, type PriceBookHit } from "../../data/priceBook";
import {
  catalogSpecs, catalogSuggestions, lineFromSuggestion, mergeSuggestions,
  priceBookSpecs, priceBookSuggestions, type ProductSuggestion,
} from "../../domain/catalog/suggest";
import { readFeatureNotes } from "../../domain/catalog/featureNotes";
import {
  SPEC_SYSTEM, cleanDraft, draftStillWanted, specQuestion, worthAsking,
} from "../../domain/catalog/aiSpecs";
import { moneyList } from "../../domain/currency/format";
import { localISO } from "../../domain/dates";

/** A4 is 210mm; at 96dpi that is this many CSS pixels. */

/**
 * The preview column's own ref.
 *
 * It used to measure the pane and scale an HTML A4 page into it. The pane
 * shows the real PDF now and its viewer does its own fitting, so all that
 * is left is somewhere to hang the column.
 */
function usePane() {
  return useRef<HTMLDivElement>(null);
}

export interface DocumentEditorProps {
  doc: SalesDocument;
  docType: DocType;
  customers: Customer[];
  catalog: CatalogProduct[];
  settings: Record<string, unknown>;
  /** Artwork for the PDF, which needs pixel dimensions the preview does not. */
  docImages?: DocImages;
  api: IntegrationsApi;
  /** Everybody who could own a customer, and the workspace's extra customer
   *  fields — both only needed by the customer form opened from the picker
   *  below, which is the same form the Customers screen uses. */
  team?: { id: string; name: string }[];
  customFields?: { id: string; label: string }[];
  /** Save a customer created from inside this editor. The document editor
   *  cannot write to the workspace itself, so the screen that owns the list
   *  does it and the new record comes back through `customers`. */
  onCreateCustomer?: (customer: Customer) => void;
  /** Save a bank account added from inside this editor, the same way
   *  onCreateCustomer saves a customer. Undefined for anyone who may not
   *  change settings — the accounts list is a company-wide record, and a
   *  salesperson's write to it is refused by the database anyway. */
  onCreateBankAccount?: (account: BankAccount) => void;
  /** Whose name and address a sent quotation carries. */
  currentUser: { id: string; name: string; email?: string; designation?: string; phone?: string; role?: string };
  /** Which business this document belongs to, for the price book. Falls
   *  back to the company remembered in this browser; the price book is
   *  per-company, so searching the wrong one would offer the wrong floors. */
  companyId?: string | null;
  /** Whether this document already exists in the workspace. A file attached
   *  to a document that is then cancelled would have nothing pointing at it,
   *  so attaching waits until there is a record to attach to. */
  saved?: boolean;
  /** File it. Returns the document as the workspace filed it — which is
   *  not the one handed in, for a new document the database numbers — or
   *  nothing when the save failed. */
  /** Go to the customer's own screen, with their account open. Undefined
   *  where the shell cannot navigate, and then "Open customer" falls back
   *  to the sheet — which still edits, but cannot show the account,
   *  because the profile is built where the documents and bills are. */
  onOpenCustomerRecord?: (customerId: string) => void;
  /** Save a customer that was CORRECTED from inside this editor — not a
   *  new one. Kept apart from onCreateCustomer because that one prepends,
   *  and prepending a correction leaves the stale row behind it. */
  onUpdateCustomer?: (customer: Customer) => void;
  onSave: (doc: SalesDocument) => void | SalesDocument | Promise<SalesDocument | undefined | void>;
  onClose: () => void;
}

type Tab = "document" | "items" | "terms" | "files";

export function DocumentEditor({
  doc: initial, docType, customers, catalog, settings, docImages, api, currentUser, companyId,
  team = [], customFields = [], onCreateCustomer, onUpdateCustomer, onOpenCustomerRecord, onCreateBankAccount, saved = false, onSave, onClose,
}: DocumentEditorProps) {
  const [doc, setDoc] = useState<SalesDocument>(initial);
  /*
   * THE ORDER AS THE DATABASE LAST SAW IT.
   *
   * A purchase order's approval is pinned to its money and its supplier:
   * change either and a trigger revokes it when the row is written. This
   * screen holds its own copy of the document, so without a baseline to
   * compare against it would go on showing the green chip and printing
   * the authorisation block between the edit and the next reload — for
   * an order the database has already put back to a draft.
   */
  const [baseline, setBaseline] = useState<SalesDocument>(initial);
  const [tab, setTab] = useState<Tab>("document");
  const [showCatalog, setShowCatalog] = useState(false);
  const [showPriceBook, setShowPriceBook] = useState(false);
  /* The company this document belongs to. Given by the screen; falls back
     to the one this browser last had open, because the price book is
     per-company and the wrong one would offer the wrong floors. */
  const priceBookCompany = companyId ?? readActiveCompany();
  const paneRef = usePane();
  /* What is SHOWN and PRINTED. The same document, unless an approved
     purchase order has been edited past the point the database would
     revoke it — then the approval comes off this copy too. Safe-fails:
     at worst it shows an order as unapproved while the approval still
     stands, and a reload puts that right. */
  const shown = withLapsedApproval(baseline, doc);
  const { totals, model } = useDocumentModel(shown, settings, docType);

  const set = <K extends keyof SalesDocument>(key: K) => (e: { target: { value: string } }) =>
    setDoc((d) => ({ ...d, [key]: e.target.value }));

  /* The accounts to choose from, and which one this document would use if
     nobody chooses — shown in the hint so the automatic answer is visible
     rather than something to be discovered on the PDF. */
  /* The catalog is priced in the company's own currency — a product's
     list price does not change because this quotation is in dollars. */
  const baseCurrency = String(settings["defaultCurrency"] ?? "INR");
  /* WHAT A PRODUCT IS, in this company's own words — see
     domain/catalog/featureNotes. Read once rather than per keystroke:
     the suggestion lookup depends on it. */
  const featureNotes = useMemo(() => readFeatureNotes(settings), [settings]);
  /* Drafting a description costs a call to a paid API, so it is a
     setting — on unless somebody turns it off, because the alternative
     for a product nobody has described is an empty box. */
  const aiSpecsOn = settings["aiProductSpecs"] !== false;
  /* What this deal earns, from the costs captured on its own lines. */
  /* WHICH TABLE THIS DOCUMENT'S COSTS LIVE UNDER. A purchase order gets
     none: it is a document we SEND a vendor, so the price on it IS the
     cost, and "profit on a purchase order" is not a thing. */
  const costDocType: CostDocType | null =
    docType === "quotation" ? "quote"
      : docType === "proforma" ? "proforma"
        : docType === "invoice" ? "invoice"
          : null;
  const bankAccounts = readAccounts(settings);
  const autoAccount = pickBankAccount(bankAccounts, "", doc.currency);

  const isIndia = !doc.billCountry || doc.billCountry === "India";
  const showTax = doc.taxType !== "none";
  /* Warned about, never resolved — see domain/tax/exportTax.ts. */
  const taxMismatch = exportPosture(doc.billCountry, doc.currency).mismatch;
  const isPo = docType === "purchase_order";

  /**
   * The vendor master, for the Supplier box on a purchase order.
   *
   * REPORTED: "why supplier list not coming here" — typing into Supplier
   * offered nothing. Nothing was wrong with the master: this screen
   * never had it. The box was a plain text input, so every purchase
   * order had its supplier's name, GSTIN, address and state typed out
   * again from a record the CRM already held — and the state is what
   * decides CGST+SGST versus IGST on what they charge you.
   *
   * LOADED HERE, as VendorsScreen and RequisitionsScreen both do, rather
   * than threaded down from the workbench: nothing above this editor
   * holds vendors, and only a purchase order wants them.
   */
  const [vendors, setVendors] = useState<Vendor[]>([]);
  useEffect(() => {
    if (!isPo || !vendorsAvailable()) return undefined;
    let live = true;
    void listVendors(companyId ?? null)
      .then((rows) => { if (live) setVendors(rows); })
      /* A master that cannot be read leaves the typed box working, which
         is what there was before. It is not worth an error here. */
      .catch(() => { if (live) setVendors([]); });
    return () => { live = false; };
  }, [isPo, companyId]);

  const vendorOptions = useMemo(
    () => vendors.map((v) => ({
      value: v.id,
      label: v.name || "(no name)",
      hint: [v.city, v.state].filter(Boolean).join(", "),
      /* What somebody has to hand when they cannot recall the name: a
         GSTIN off an invoice, or what the vendor actually supplies. */
      keywords: [v.gstin, v.city, v.state, (v.brands ?? []).join(" ")]
        .filter(Boolean).join(" "),
    })),
    [vendors],
  );

  /* The document carries a name, not an id, so the picker finds its own
     selection again by name. See domain/purchasing/applyVendor. */
  const pickedVendorId = vendorMatching(vendors, doc.vendorName)?.id ?? "";

  const pickVendor = (id: string) => {
    const vendor = vendors.find((v) => v.id === id) ?? null;
    setDoc((d) => applyVendor(d, vendor));
  };
  /* "As specified" is what every document starts with, so it is a
     placeholder and not somebody's decision. Only a term actually typed
     counts as a reason to keep the references group open. */
  const termsTyped = (v: string | undefined): boolean => {
    const t = (v ?? "").trim();
    return t !== "" && t !== "As specified";
  };
  const isInvoice = docType === "invoice";

  /**
   * The statuses this kind of document can be in.
   *
   * A TAX INVOICE HAS ITS OWN SET and was not given it — it offered the
   * quotation's Sent / Accepted / Rejected / Expired, so invoices in the
   * live workspace are sitting in states an invoice cannot be in, while
   * the invoice list filters by Draft / Issued / Cancelled and cannot find
   * them. An invoice is not accepted or rejected; it is issued or it is
   * cancelled.
   *
   * WHATEVER A DOCUMENT IS ALREADY IN STAYS ON THE LIST. Dropping it would
   * make the picker show the first option instead, and a silent save would
   * then rewrite a status nobody touched.
   */
  const statuses = (() => {
    const set = isPo ? PURCHASE_ORDER_STATUSES
      : isInvoice ? INVOICE_STATUSES
      : docType === "proforma" ? PROFORMA_STATUSES
      : QUOTE_STATUSES;
    return (set as readonly string[]).includes(doc.status)
      ? (set as readonly string[])
      : [...(set as readonly string[]), doc.status];
  })();

  /**
   * The linked customer's record AS IT IS NOW, not as it was when this
   * document was raised.
   */
  const linked = doc.customerId ? customers.find((c) => c.id === doc.customerId) ?? null : null;

  /**
   * A draft follows the customer record.
   *
   * Details get filled in after a quotation is started — the GSTIN arrives
   * by email in the afternoon, the delivery address turns out to be the
   * plant and not the head office. The party block on a document is a copy
   * taken when the customer was picked, and nothing re-read the record, so
   * a draft went on showing what was known when it was opened and the
   * person had to retype it or pick the customer again.
   *
   * refreshCustomer decides what may change: drafts only, and only fields
   * nobody has typed over. It returns the same document when there is
   * nothing to do, so this cannot loop — and `linked` is a new object on
   * every save anywhere in the app, which is exactly when it should look.
   */
  useEffect(() => {
    if (!linked) return;
    setDoc((d) => refreshCustomer(d, linked, settings as DocSettings));
  }, [linked, settings]);

  /**
   * The customers, as the picker shows them.
   *
   * The subtitle is what tells two "Sapphire"s apart, and the keywords are
   * what a person actually has to hand when they cannot remember the name
   * — a GSTIN off a purchase order, an email, a phone number. Neither is a
   * thing a native <select> could offer, which is why this is a sheet.
   */
  const customerOptions = useMemo(
    () => customers.map((c) => ({
      value: c.id,
      label: c.company || "(no name)",
      hint: customerSubtitle(c),
      keywords: [c.email, c.phone, c.altPhone, c.gstin, c.pan, c.state, c.websiteReference]
        .filter(Boolean).join(" "),
    })),
    [customers],
  );

  /* The customer picker is the real entry point for the party, currency and
     tax fields — new documents are always created unlinked. */
  const pickCustomer = (id: string) => {
    const customer = customers.find((c) => c.id === id) ?? null;
    setDoc((d) => applyCustomer(d, customer, settings as DocSettings, docType));
  };

  /**
   * Making the customer without leaving the document.
   *
   * WHY IT IS HERE AND NOT "GO TO CUSTOMERS AND COME BACK". Half the time a
   * quotation is being typed for somebody who is not on file yet — the
   * enquiry arrived this morning. Sending that person away means losing the
   * half-finished document, or keeping two tabs and remembering which one is
   * real. The picker is where the absence is noticed, so it is where the
   * remedy belongs.
   *
   * IT IS THE SAME FORM THE CUSTOMERS SCREEN USES, deliberately — not a
   * stripped-down one. A customer created in a hurry mid-quotation is
   * exactly the one that most needs the GSTIN check and the duplicate
   * warning, and a second form would drift from the first within a month.
   */
  const [newCustomer, setNewCustomer] = useState<Customer | null>(null);

  /**
   * Adding the account this document is about to ask to be paid into.
   *
   * THE SAME ARGUMENT AS THE CUSTOMER BUTTON NEXT TO THE PICKER. The moment
   * an account turns out to be missing is the moment an invoice is being
   * raised against it — an export in dirhams when everything on file is a
   * rupee account. Being sent to Settings then means leaving a half-typed
   * invoice to go and find a different screen, and the picker was hidden
   * altogether when the list was empty, so there was not even anything to
   * be sent from.
   */
  const [newAccount, setNewAccount] = useState<BankAccount | null>(null);

  const startNewAccount = () =>
    /* Preset to THIS document's currency, which is the whole reason an
       account is usually being added here. Still editable. */
    setNewAccount({ ...blankAccount(), currency: doc.currency || baseCurrency });

  const saveNewAccount = (account: BankAccount) => {
    onCreateBankAccount?.(account);
    /* Named on the document straight away. Somebody who has just typed an
       account into an invoice has already chosen it, and leaving it on
       "Choose automatically" would quietly print a different one. */
    setDoc((d) => ({ ...d, bankAccountId: account.id }));
    setNewAccount(null);
  };

  /*
   * THE CUSTOMER THIS DOCUMENT IS FOR, opened from the document.
   *
   * REPORTED: "there must be a edit customer button and open customer
   * button, in quotation and PI and other panels too." There was neither.
   * A quotation names a customer, and the moment their GSTIN turns out to
   * be wrong is the moment somebody is raising a document against it —
   * which meant leaving a half-written quotation, finding the customer on
   * another screen, fixing it, and coming back to a document still
   * carrying the old snapshot.
   *
   * Two doors to one room, which is the honest shape of it here: the sheet
   * IS the account panel and it IS the edit form. "Open" lands on the
   * account; "Edit" puts the caret in the details.
   */
  const [openCustomer, setOpenCustomer] = useState<{ customer: Customer; focus?: "details" } | null>(null);

  /* The customer as the WORKSPACE holds them, not the snapshot copied onto
     this document when it was drafted. Editing the snapshot would correct
     nothing: the record is what the next document reads. */
  const linkedCustomer = customers.find((c) => c.id === doc.customerId) ?? null;

  const saveLinkedCustomer = (c: Customer) => {
    onUpdateCustomer?.(c);
    /* The document carries a COPY of the customer's billing details, so a
       corrected GSTIN has to be pushed onto it too — otherwise the fix is
       in the CRM and the printed invoice still shows the old one. The
       editor already has the function the refresh effect uses. */
    setDoc((d) => applyCustomer(d, c, settings));
    setOpenCustomer(null);
  };

  const startNewCustomer = () =>
    setNewCustomer(blankCustomer(currentUser.id, Math.random().toString(36).slice(2, 14)));

  const saveNewCustomer = (c: Customer) => {
    onCreateCustomer?.(c);
    /* Linked straight away: somebody who has just typed a customer into a
       quotation has already chosen them. Making them pick again from the
       list is a step that exists only because of how this was built. */
    setDoc((d) => applyCustomer(d, c, settings as DocSettings, docType));
    setNewCustomer(null);
  };

  /* The price book's own picker. Separate from the catalog on purpose:
     the catalog is this company's own product list with its costs on it,
     and the price book is the OEM's monthly list with a minimum and no
     cost at all. A line from here carries the id of the price book row,
     which records where its price came from. */
  const addFromPriceBook = (hit: PriceBookHit) => {
    setDoc((d) => ({
      ...d,
      /* The month this document is priced from. Set once, by the first
         price book line: a quotation mixing two months is already a
         quotation to reprice, and the earlier month is the one that
         expires first. */
      priceListPeriod: d.priceListPeriod && d.priceListPeriod <= hit.period
        ? d.priceListPeriod
        : hit.period,
      items: [...d.items, {
        id: Math.random().toString(36).slice(2, 10),
        desc: hit.productName,
        /* The licence's shape, in the box that prints beneath the name.
           Flagged as the product's rather than the salesperson's, so
           choosing a different product on this line replaces it. */
        subDesc: priceBookSpecs(hit, featureNotes), specsAuto: true,
        brand: hit.oem || "",
        sku: hit.sku || "", hsn: "997331",
        qty: 1, unit: hit.unit || "License",
        /* THE MINIMUM, as the opening price. It is a floor and not a
           target, and the strip above the lines says so — but a blank rate
           would be worse, and this is the only price this person has. */
        rate: hit.minPrice,
        disc: 0, gst: (settings["defaultGst"] as number) ?? 18,
        priceBookItemId: hit.itemId,
        minPrice: hit.minPrice,
      }],
    }));
    setShowPriceBook(false);
  };

  /* ── THE SAME TWO LISTS, UNDER THE DESCRIPTION FIELD ──────────────
     The two pickers above append a NEW line. This answers what is being
     typed into the line already there, which is what somebody filling in
     an item actually wants: see domain/catalog/suggest.

     The catalog is already in the browser and answers on the keystroke;
     the price book is a search on the server and arrives after it. A
     price book search that fails takes nothing with it — the catalog's
     matches still show. */
  const suggestProducts = useCallback(async (query: string): Promise<ProductSuggestion[]> => {
    const local = catalogSuggestions(catalog, query, localISO(new Date()), 8, featureNotes);
    if (!priceBookCompany) return local;
    let hits: PriceBookHit[] = [];
    try {
      hits = await searchPriceBook(priceBookCompany, query, null, 12);
    } catch {
      return local;
    }
    return mergeSuggestions(local, priceBookSuggestions(hits, featureNotes));
  }, [catalog, priceBookCompany, featureNotes]);

  /**
   * The assistant's go at a product nobody has described.
   *
   * ONLY WHERE EVERY OTHER SOURCE HAS COME UP EMPTY — the catalog's own
   * Specification box, and the company's feature notes — so a product
   * that has been written about by a person is never re-described by a
   * machine. What comes back is marked on the line as an unread draft
   * until somebody types in that box.
   *
   * Nothing is thrown at the person if it fails. A box that stays as it
   * was is the normal outcome of a service being slow, and it is not
   * worth an error on top of a quotation they are in the middle of.
   */
  const draftSpecs = async (itemId: string, s: ProductSuggestion) => {
    if (!aiSpecsOn || !api?.ask) return;
    const asking = { name: s.desc, brand: s.brand, sku: s.sku, licence: s.specs };
    if (!worthAsking(asking)) return;
    let text = "";
    try {
      text = cleanDraft(await api.ask(SPEC_SYSTEM, [{ role: "user", content: specQuestion(asking) }]));
    } catch {
      return;
    }
    if (!text) return;
    setDoc((d) => {
      const line = d.items.find((it) => it.id === itemId);
      /* A second has passed: the product may have changed under it, or
         they may have typed their own. See draftStillWanted. */
      if (!draftStillWanted(line, s.desc)) return d;
      return {
        ...d,
        items: d.items.map((it) => (
          it.id === itemId ? { ...it, subDesc: text, specsAuto: true, specsAi: true } : it)),
      };
    });
  };

  /** Fill one line in from the product chosen under its description. */
  const applySuggestion = (itemId: string, s: ProductSuggestion) => {
    /* The product's own words land now; the assistant's, if it is asked
       at all, land when they arrive. */
    if (!s.specs) void draftSpecs(itemId, s);
    setDoc((d) => ({
      ...d,
      /* The same rule the price book picker has: the month a document is
         priced from is set once, by the first price book line, and the
         earliest month wins because it is the one that expires first. */
      priceListPeriod: s.period && !(d.priceListPeriod && d.priceListPeriod <= s.period)
        ? s.period
        : d.priceListPeriod,
      items: d.items.map((it) => (it.id === itemId ? lineFromSuggestion(it, s) : it)),
    }));
  };

  const addFromCatalog = (product: CatalogProduct) => {
    setDoc((d) => ({
      ...d,
      items: [...d.items, {
        id: Math.random().toString(36).slice(2, 10),
        desc: product.name,
        subDesc: catalogSpecs(product, featureNotes), specsAuto: true,
        brand: product.publisher || "",
        sku: product.skuId || "", hsn: product.hsn || "997331",
        qty: 1, unit: product.unit || "License", rate: product.sellPrice || "",
        disc: 0, gst: (settings["defaultGst"] as number) ?? 18,
        /* SNAPSHOTTED, not looked up later. A distributor moving a price
           next month must not restate the margin on a quotation sent this
           month — see domain/margin. Taken from the cheapest vendor price
           still live today. */
        cost: effectiveCost(product, localISO(new Date())).cost || undefined,
      }],
    }));
    setShowCatalog(false);
  };

  /* The pair this KIND of document chooses between — an invoice has its
     own, because the quotation set opens with a validity clause an invoice
     does not have. Within the pair, the customer's country picks one. */
  const termsSets = termsSetsFor(docType);
  const suggested = suggestTermsSet(doc.billCountry, docType);
  /* The seller's own name, filled into whichever set is applied. Never
     another company's: these terms promise and disclaim on its behalf. */
  const sellerName = String((settings["company"] as { name?: string } | undefined)?.name ?? "");

  /** File it, and take back whatever the workspace made of it. */
  const saveNow = async (next: SalesDocument = doc) => {
    const filed = await onSave(next);
    if (filed) setDoc(filed);
    /* The baseline moves with it: what was just written is what any
       later edit is measured against. */
    setBaseline(filed || next);
    return filed;
  };

  /* Saving a document is the moment a number gets committed and a customer
     may be sent it, so this asks first — the same question the shortcut
     reaches, since a shortcut that skipped it would make it meaningless. */
  const save = useConfirmedAction({
    title: `Save ${doc.number}?`,
    body: `${totals.rows.length} line${totals.rows.length === 1 ? "" : "s"} · ${moneyList(totals.grand, doc.currency)} grand total.`,
    confirmLabel: "Save",
    /* SAVING LEAVES THE EDITOR OPEN, so the document on screen has to
       become the one that was filed. A brand new document is given its
       number by the database when it is saved, and the provisional one it
       was drafted under belongs to nothing — carry on editing under that
       and the next save files a second document. */
    onConfirm: () => { void saveNow(); },
    enabled: askBeforeSave(settings),
  });

  /*
   * LEAVING THE EDITOR, by whichever of the three doors.
   *
   * REPORTED: "in quotation there is no back button make it. also esc
   * means cancel that screen." Both were true. This editor is drawn into
   * the screen rather than into a Modal, so it inherited none of the
   * Modal's keyboard manners: Escape did nothing at all, and the only way
   * out was a Cancel button at the foot of a form long enough to need
   * scrolling back up to.
   *
   * It also left WITHOUT ASKING, however much had been typed. A dialog in
   * this app asks before discarding unsaved edits; a screen holding the
   * same work should not be the exception just because of what it is drawn
   * into. `enabled: dirty` makes the question appear only when there is
   * something to lose — confirming the discard of nothing is the kind of
   * prompt people learn to dismiss without reading.
   */
  const dirty = useMemo(() => {
    /* A SHAPE COMPARISON, and deliberately a conservative one. Two objects
       that differ only in key order read as different here, so this can say
       "dirty" when nothing really changed — which costs one extra question.
       It cannot say "clean" about a document that changed, which would cost
       somebody their work. That asymmetry is the whole reason it is sound
       enough. */
    try {
      return JSON.stringify(doc) !== JSON.stringify(baseline);
    } catch {
      /* A document that will not serialise is not one to claim is clean. */
      return true;
    }
  }, [doc, baseline]);

  /* WHERE LEAVING ENDS UP. Normally back to the list; when somebody has
     asked for the customer's account, there instead. Held in a ref rather
     than passed through the dialog because the confirm fires later, after
     the state that chose the destination would have re-rendered. */
  const leavingTo = useRef<null | (() => void)>(null);

  const leave = useConfirmedAction({
    title: "Leave without saving?",
    body: `${doc.number || "This document"} has changes that have not been filed. Leaving now discards them.`,
    confirmLabel: "Discard changes",
    tone: "danger",
    onConfirm: () => {
      const go = leavingTo.current;
      leavingTo.current = null;
      if (go) go(); else onClose();
    },
    enabled: dirty,
  });

  /* The ordinary way out: back to the list. Clears any destination a
     previously cancelled "Open customer" left behind — otherwise the next
     plain Cancel would quietly navigate somewhere nobody asked for. */
  const askToLeave = () => { leavingTo.current = null; leave.ask(); };

  /* Leaving for somewhere other than the list. The guard still asks, which
     is the whole point: navigating to the customer unmounts this editor
     exactly as Cancel does, and losing a half-written quotation to a
     button marked "Open customer" would be the worse version of the fault
     the guard was added for. */
  const leaveFor = (go: () => void) => {
    leavingTo.current = go;
    leave.ask();
    /* `ask` runs `go` itself when there is nothing to confirm, through
       onConfirm above — so there is nothing to do here on the clean path. */
  };

  /* FETCHED WHEN THE DOCUMENT OPENS, not when a button is pressed. See
     useArabic: awaiting a font inside a click handler is what gets
     "Open PDF" blocked as a popup. */
  const { font: arabicFont, ready: arabicReady } = useArabic(doc.arabic === true);

  /* Ctrl/Cmd+P opens THIS document rather than the browser's print dialog,
     which would print the editor chrome around it. Held here rather than in
     the actions row so it works from anywhere in the editor. */
  useHotkeys([
    { key: "p", mod: true, run: () => previewPdf({ model, rows: totals.rows, images: docImages, arabicFont }) },
    { key: "s", mod: true, run: save.ask },
    { key: "Enter", mod: true, run: save.ask },
    {
      key: "Escape",
      /* ESCAPE WORKS FROM INSIDE A FIELD, unlike the bare letters this hook
         suppresses while typing. Escape has never meant a character; it is
         pressed precisely when somebody is halfway through a line they have
         decided against, and refusing it there would be refusing it in the
         one place it is used. */
      whileTyping: true,
      run: () => {
        /* STAND ASIDE FOR ANYTHING OPEN OVER THIS. The catalog, the price
           book, the new-customer sheet and every SearchSelect are dialogs
           with their own Escape. Both handlers see the same keypress, so
           without this the dialog would close AND the editor behind it
           would start asking whether to discard the document. */
        if (anyDialogOpen()) return;
        askToLeave();
      },
    },
  ]);

  return (
    <>
      {/* The full customer form, over the document rather than instead of
          it: closing it returns to a quotation that never went anywhere. */}
      {newCustomer ? (
        <CustomerSheet
          open
          isNew
          customer={newCustomer}
          users={team}
          customFields={customFields}
          canReassign={false}
          currentUser={currentUser}
          settings={settings}
          onSave={saveNewCustomer}
          onClose={() => setNewCustomer(null)}
        />
      ) : null}

      {/* The customer this document is for. The same sheet as the new-
          customer form above, because it is the same form — opening a
          second one would drift from the first within a month. */}
      {openCustomer ? (
        <CustomerSheet
          open
          customer={openCustomer.customer}
          focus={openCustomer.focus}
          users={team}
          customFields={customFields}
          canReassign={false}
          currentUser={currentUser}
          settings={settings}
          companyId={companyId}
          onSave={saveLinkedCustomer}
          onClose={() => setOpenCustomer(null)}
        />
      ) : null}

      {/* Over the document, like the customer form: closing it returns to
          an invoice that never went anywhere. */}
      <Modal
        open={!!newAccount}
        title="New bank account"
        onClose={() => setNewAccount(null)}
        onSubmit={() => newAccount && saveNewAccount(newAccount)}
        footer={
          <>
            <Button tone="quiet" onClick={() => setNewAccount(null)}>Cancel</Button>
            <Button tone="primary" onClick={() => newAccount && saveNewAccount(newAccount)}>Save account</Button>
          </>
        }
      >
        {newAccount ? <BankAccountFields account={newAccount} onChange={setNewAccount} /> : null}
      </Modal>

      <div className="split">
        <div className="stack-wide">
          {/* BACK, WHERE A BACK BUTTON IS LOOKED FOR: above the document,
              not at the foot of a form that has to be scrolled through to
              reach. Reported missing, and it was. */}
          <div className="row-tight">
            <Button tone="quiet" size="sm" onClick={askToLeave}>
              <ChevronLeft size={14} /> Back
            </Button>
            <span className="field-hint">Esc</span>
          </div>
          <Card padded={false}>
            <div style={{ padding: "0 var(--gap-wide)" }}>
              <Tabs
                active={tab}
                onChange={setTab}
                tabs={[
                  { id: "document", label: "Document" },
                  { id: "items", label: "Items", count: doc.items.length },
                  { id: "terms", label: "Terms", count: doc.terms.length },
                  /* Supplier quotes, signed copies, spec sheets — the paper
                     trail behind a document, kept with it. */
                  { id: "files", label: "Files" },
                ]}
              />
            </div>

            <div className="card-pad">
              {tab === "document" ? (
                <div className="stack-wide">
                  <div className="stack">
                    {isPo ? (
                      <Field
                        label="Deliver to a customer"
                        hint="Only for a drop-ship. Leave unset and the goods come to your own address."
                      >
                        <SearchSelect
                          value={doc.customerId}
                          options={customerOptions}
                          title="Deliver to a customer"
                          emptyLabel="Deliver to our own address"
                          searchHint="Name, contact, city, GSTIN or customer ID"
                          onChange={(id) => {
                            const c = customers.find((x) => x.id === id) ?? null;
                            setDoc((d) => ({
                              ...d,
                              customerId: c?.id ?? "",
                              /* Only the SHIPPING fields follow the customer.
                                 Their billing details must never land on a
                                 purchase order: the party being billed is us. */
                              shipSameAsBilling: !c,
                              shipName: c?.company ?? "",
                              shipAddress: c?.address ?? "",
                              shipState: c?.state ?? "",
                              shipCountry: c?.country ?? "India",
                              shipContact: c?.contact ?? "",
                              shipPhone: c?.phone ?? "",
                              shipEmail: c?.email ?? "",
                              shipGstin: c?.gstin ?? "",
                            }));
                          }}
                        />
                      </Field>
                    ) : (
                      <Field label="Customer" hint="Sets the billing party, currency and tax regime.">
                        <div className="row-tight" style={{ gap: 8 }}>
                          <SearchSelect
                            className="grow"
                            value={doc.customerId}
                            onChange={pickCustomer}
                            options={customerOptions}
                            title="Choose a customer"
                            emptyLabel="Not linked to a customer"
                            searchHint="Name, contact, city, GSTIN or customer ID"
                          />
                          {onCreateCustomer ? (
                            <Button tone="quiet" onClick={startNewCustomer}>+ New</Button>
                          ) : null}
                          {/* Only once a customer is actually named: two
                              buttons that open nothing are worse than no
                              buttons, and "Not linked to a customer" is a
                              real state on a purchase order. */}
                          {linkedCustomer ? (
                            <>
                              {/* OPEN GOES TO THE ACCOUNT, not to this
                                  sheet. The account — statement, history,
                                  renewals — is built where the documents
                                  and bills are loaded, which is the
                                  customers screen; a sheet opened from
                                  here has no profile and would show the
                                  form alone, under a button promising the
                                  whole record. */}
                              <Button
                                tone="quiet"
                                onClick={() => {
                                  if (onOpenCustomerRecord) {
                                    leaveFor(() => onOpenCustomerRecord(linkedCustomer.id));
                                    return;
                                  }
                                  setOpenCustomer({ customer: linkedCustomer });
                                }}
                              >
                                Open customer
                              </Button>
                              <Button
                                tone="quiet"
                                onClick={() => setOpenCustomer({ customer: linkedCustomer, focus: "details" })}
                              >
                                Edit customer
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </Field>
                    )}

                    <div className="grid grid-2">
                      <Field
                        label="Document number"
                        hint={doc.autoNumber
                          ? "Confirmed when you save — the database hands out the number, so two people quoting at once cannot get the same one."
                          : undefined}
                      >
                        <Input
                          value={doc.number}
                          onChange={(e) =>
                            /* Typing over the suggestion means this number was
                               chosen deliberately. Saving must then leave it
                               alone rather than replace it with the next one
                               out of the series. */
                            setDoc((d) => ({ ...d, number: e.target.value, autoNumber: false }))}
                        />
                      </Field>
                      <Field label="Status">
                        <Select value={doc.status} onChange={set("status")}>
                          {statuses.map((s) => <option key={s}>{s}</option>)}
                        </Select>
                      </Field>
                      <Field label="Date"><Input type="date" value={doc.date} onChange={set("date")} /></Field>
                      {/* The same date means a different thing on each
                          document: when a supplier must deliver, when
                          payment falls due, when an offer lapses. Calling
                          an invoice's due date "Valid until" invited
                          somebody to read it as an expiry. */}
                      <Field label={isPo ? "Required by" : isInvoice ? "Payment due" : "Valid until"}>
                        <Input type="date" value={doc.validUntil} onChange={set("validUntil")} />
                      </Field>
                      {/* NOT on a purchase order: bank details tell someone
                          where to pay US, and on a document where we are the
                          buyer our own account is at best noise and at worst
                          an invitation to misdirect a payment. */}
                      {/* SHOWN EVEN WITH NOTHING IN THE LIST. This was
                          hidden whenever there were no accounts, so a
                          workspace with none printed no payment details and
                          offered no clue why — the field that would have
                          said so was the one being hidden. */}
                      {!isPo ? (
                        <Field
                          label="Bank account"
                          hint={
                            !bankAccounts.length
                              ? "No account on file, so nothing will print in the payment details."
                              : doc.bankAccountId
                                ? "Printed in the payment details on this document."
                                : autoAccount
                                  ? `Using ${accountSummary(autoAccount)} — the one that matches this document. Pick another to override it.`
                                  : "No account matches; nothing will print."
                          }
                        >
                          <div className="row-tight" style={{ gap: 8 }}>
                            <Select className="grow" value={doc.bankAccountId ?? ""} onChange={set("bankAccountId")}>
                              <option value="">
                                {bankAccounts.length ? "Choose automatically" : "No account on file"}
                              </option>
                              {bankAccounts.map((a) => (
                                <option key={a.id} value={a.id}>{accountSummary(a)}</option>
                              ))}
                            </Select>
                            {onCreateBankAccount ? (
                              <Button tone="quiet" onClick={startNewAccount}>+ New</Button>
                            ) : null}
                          </div>
                        </Field>
                      ) : null}
                    </div>

                    {/* Six boxes that are either filled in for you or left
                        blank: the customer ID comes off the account, the
                        revision counts itself, and the terms start at "As
                        specified". Raising a quotation should not begin with
                        them. They open themselves on a document that uses
                        any of them, so an invoice carrying the customer's PO
                        number shows it. */}
                    <MoreFields
                      label="references and terms"
                      filled={[
                        doc.referenceNo,
                        doc.enquiryRef,
                        doc.revisionNo > 0,
                        termsTyped(doc.paymentTerms),
                        termsTyped(doc.deliveryTerms),
                      ]}
                    >
                      <div className="grid grid-2">
                        <Field label={isPo ? "Supplier reference" : "Customer reference"}><Input value={doc.referenceNo} onChange={set("referenceNo")} placeholder={isPo ? "Their quotation number" : "PO/ABC/2425/078"} /></Field>
                        <Field label="Enquiry reference"><Input value={doc.enquiryRef ?? ""} onChange={set("enquiryRef")} placeholder="ENQ-150826-01" /></Field>
                        <Field label="Customer ID" hint="Printed on the document. Not the database id."><Input value={doc.customerCode ?? ""} onChange={set("customerCode")} placeholder="CUST-000123" /></Field>
                        <Field label="Revision"><Input numeric value={String(doc.revisionNo)} onChange={set("revisionNo")} /></Field>
                        <Field label="Payment terms"><Input value={doc.paymentTerms ?? ""} onChange={set("paymentTerms")} /></Field>
                        <Field label="Delivery terms"><Input value={doc.deliveryTerms ?? ""} onChange={set("deliveryTerms")} /></Field>
                      </div>
                    </MoreFields>

                    <Field label="Subject"><Input value={doc.subject} onChange={set("subject")} /></Field>
                  </div>

                  {isPo ? (
                    <div className="stack">
                      <div className="eyebrow">Supplier</div>
                      <p className="field-hint" style={{ marginTop: 0 }}>
                        Who you are ordering from. The Bill To box on the document is your own company,
                        taken from Settings — you do not type it here.
                      </p>
                      <div className="grid grid-2">
                        <Field
                          label="Supplier"
                          hint={vendors.length
                            ? "Pick one and their GSTIN, address and state come with it."
                            : undefined}
                        >
                          {/* THE PICKER AND THE BOX, both. A supplier who
                              is not on the master yet still has to be
                              typeable — that is how most of them start —
                              so choosing one fills the name in here and
                              it stays correctable. */}
                          {vendorOptions.length ? (
                            <SearchSelect
                              value={pickedVendorId}
                              options={vendorOptions}
                              onChange={pickVendor}
                              title="Which supplier?"
                              searchHint="Name, GSTIN, city, or what they supply"
                              emptyLabel="Type one instead"
                            />
                          ) : null}
                          <Input
                            value={doc.vendorName ?? ""}
                            onChange={set("vendorName")}
                            placeholder="Distributor name"
                          />
                        </Field>
                        <Field label="Contact"><Input value={doc.vendorContact ?? ""} onChange={set("vendorContact")} /></Field>
                        <Field label="GSTIN"><Input className="mono" value={doc.vendorGstin ?? ""} onChange={set("vendorGstin")} /></Field>
                        <Field label="Phone"><Input value={doc.vendorPhone ?? ""} onChange={set("vendorPhone")} /></Field>
                        <Field label="Email"><Input type="email" value={doc.vendorEmail ?? ""} onChange={set("vendorEmail")} /></Field>
                        <Field label="Country"><Input value={doc.vendorCountry ?? "India"} onChange={set("vendorCountry")} /></Field>
                      </div>
                      <Field label="Address"><Textarea rows={2} value={doc.vendorAddress ?? ""} onChange={set("vendorAddress")} /></Field>
                      <Field label="State" hint="Decides CGST+SGST versus IGST on what they charge you.">
                        <Select value={doc.vendorState ?? ""} onChange={set("vendorState")}>
                          <option value="">Select a state…</option>
                          {STATE_NAMES.map((st) => <option key={st}>{st}</option>)}
                        </Select>
                      </Field>
                    </div>
                  ) : (
                  <div className="stack">
                    <div className="eyebrow">Billing party</div>
                    <div className="grid grid-2">
                      <Field label="Company"><Input value={doc.billName} onChange={set("billName")} /></Field>
                      <Field label="Contact"><Input value={doc.billContact} onChange={set("billContact")} /></Field>
                      <Field label="GSTIN"><Input value={doc.billGstin} onChange={set("billGstin")} /></Field>
                      <Field label="PAN"><Input value={doc.billPan} onChange={set("billPan")} /></Field>
                      <Field label="Email"><Input value={doc.billEmail} onChange={set("billEmail")} /></Field>
                      <Field label="Phone"><Input value={doc.billPhone} onChange={set("billPhone")} /></Field>
                    </div>
                    <Field label="Address"><Textarea rows={2} value={doc.billAddress} onChange={set("billAddress")} /></Field>
                    <div className="grid grid-2">
                      <Field label="Country"><Input value={doc.billCountry} onChange={set("billCountry")} /></Field>
                      <Field label="State" hint={isIndia ? "Decides CGST+SGST versus IGST." : undefined}>
                        {isIndia ? (
                          <Select value={doc.billState} onChange={set("billState")}>
                            <option value="">Select a state…</option>
                            {STATE_NAMES.map((s) => <option key={s}>{s}</option>)}
                          </Select>
                        ) : (
                          <Input value={doc.billState} onChange={set("billState")} />
                        )}
                      </Field>
                    </div>
                  </div>
                  )}

                  <div className="stack">
                    <div className="eyebrow">Shipping</div>
                    <label className="row-tight" style={{ fontSize: "var(--t-body)" }}>
                      <input
                        type="checkbox"
                        checked={doc.shipSameAsBilling !== false}
                        onChange={(e) => setDoc((d) => ({ ...d, shipSameAsBilling: e.target.checked }))}
                      />
                      {isPo ? "Deliver to our own address" : "Ship to the billing address"}
                    </label>
                    {doc.shipSameAsBilling === false ? (
                      <div className="grid grid-2">
                        <Field label="Ship to"><Input value={doc.shipName} onChange={set("shipName")} /></Field>
                        <Field label="Contact"><Input value={doc.shipContact} onChange={set("shipContact")} /></Field>
                        <Field label="Phone"><Input value={doc.shipPhone} onChange={set("shipPhone")} /></Field>
                        <Field label="State"><Input value={doc.shipState} onChange={set("shipState")} /></Field>
                        <div style={{ gridColumn: "1 / -1" }}>
                          <Field label="Address"><Textarea rows={2} value={doc.shipAddress} onChange={set("shipAddress")} /></Field>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <div className="stack">
                    <div className="eyebrow">Commercial</div>
                    <div className="grid grid-2">
                      <Field label="Currency">
                        <Select value={doc.currency} onChange={set("currency")}>
                          {currencyOptions(doc.currency).map((code) => <option key={code} value={code}>{code} — {getCurrency(code).name}</option>)}
                        </Select>
                      </Field>
                      <Field label="Tax regime">
                        <Select value={doc.taxType} onChange={set("taxType")}>
                          {TAX_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                        </Select>
                      </Field>
                    </div>
                    {/* THE TWO FACTS THAT DECIDE AN EXPORT, WHEN THEY
                        DISAGREE. The currency and the customer's country
                        both suggest whether this is a zero-rated export,
                        and either alone can lie — a licence priced in
                        dollars and billed in India is an ordinary domestic
                        supply that still attracts GST. Nothing is changed
                        automatically: the person writing the quotation
                        knows which of the two fields is wrong, and this
                        code does not. */}
                    {taxMismatch ? (
                      <div className="notice notice-warn" role="status" style={{ marginTop: 10 }}>
                        <strong>Check the tax on this one.</strong> {taxMismatch}
                      </div>
                    ) : null}
                    {/* ONE DISCOUNT ON THE WHOLE DOCUMENT, which is what a
                        customer actually agrees to. Spreading "five per cent
                        off the total" across the lines by hand stops being
                        arithmetic anybody can check the moment two tax rates
                        are involved — and it is the lines that have to lose
                        it, because the discount comes off before tax and each
                        slab owes its own share. The engine apportions it;
                        this is only where the figure is typed. */}
                    <Field
                      label="Discount on the total"
                      hint="Comes off before tax, shared across the lines so each tax rate loses its own share. The per-line Disc % is separate and still applies."
                    >
                      <div className="row-tight">
                        <Select
                          aria-label="Discount type"
                          style={{ maxWidth: 140 }}
                          value={doc.overallDiscType === "percent" ? "percent" : "amount"}
                          onChange={set("overallDiscType")}
                        >
                          <option value="amount">Amount</option>
                          <option value="percent">Percent</option>
                        </Select>
                        <Input
                          numeric
                          aria-label="Discount on the total"
                          placeholder="0"
                          value={String(doc.overallDisc ?? "")}
                          onChange={set("overallDisc")}
                        />
                      </div>
                    </Field>
                    {/* WHAT ACTUALLY CAME OFF, not what was typed. A discount
                        bigger than the document is clamped to the document,
                        and the apportionment can give away a few paise less
                        than the percentage asked for — so this reads the
                        computed figure rather than recomputing it here, and
                        says so before the quotation goes out rather than
                        after somebody queries the total. */}
                    {totals.overallDiscount > 0 ? (
                      <p className="muted" style={{ margin: 0, fontSize: "var(--t-small)" }}>
                        <strong>{moneyList(totals.overallDiscount, doc.currency)}</strong> comes off the total before tax
                        {totals.lineDiscount > 0 ? <>, on top of {moneyList(totals.lineDiscount, doc.currency)} already taken off the lines</> : null}.
                      </p>
                    ) : null}
                    <label className="row-tight" style={{ fontSize: "var(--t-body)" }}>
                      <input type="checkbox" checked={!!doc.roundOff} onChange={(e) => setDoc((d) => ({ ...d, roundOff: e.target.checked }))} />
                      Round the grand total to the nearest unit
                    </label>
                    {docType === "proforma" ? (
                      <Field label="Advance %" hint="A part advance prints its own row on the document.">
                        <Input numeric value={String(doc.advancePercent ?? 100)} onChange={set("advancePercent")} />
                      </Field>
                    ) : null}
                  </div>
                </div>
              ) : tab === "items" ? (
                <div className="stack">
                  {/* THE DISCOUNT APPROVAL STRIP WAS HERE. A line priced
                      below the price book's minimum locked the quotation
                      until an Admin approved the discount. Removed on
                      instruction: the minimum is a price to quote from
                      now, not one nobody may go under. See
                      features/purchasing/ApprovalsScreen. */}
                  <LineItemsEditor
                    items={doc.items}
                    rows={totals.rows}
                    currency={doc.currency}
                    showTax={showTax}
                    onChange={(items) => setDoc((d) => ({ ...d, items }))}
                    onPickFromCatalog={() => setShowCatalog(true)}
                    onPickFromPriceBook={priceBookCompany ? () => setShowPriceBook(true) : undefined}
                    suggest={suggestProducts}
                    onPickSuggestion={applySuggestion}
                  />
                </div>
              ) : tab === "terms" ? (
                <div className="stack-wide">
                  <div className="stack">
                    <div className="row-tight wrap">
                      {termsSets.map((s) => (
                        <Button
                          key={s.id}
                          tone={s.id === suggested.id ? "primary" : "default"}
                          size="sm"
                          onClick={() => setDoc((d) => ({ ...d, terms: forCompany(s.terms, sellerName) }))}
                        >
                          Use {s.label}
                        </Button>
                      ))}
                    </div>
                    <div className="field-hint">
                      Suggested for {doc.billCountry || "India"}: <strong>{suggested.label}</strong> — {suggested.hint}.
                      Both sets are always available, and every clause below is editable.
                    </div>
                  </div>

                  <div className="stack">
                    {doc.terms.map((term, i) => (
                      <div className="row" key={i} style={{ alignItems: "flex-start" }}>
                        <span className="field-hint" style={{ width: 18, paddingTop: 6 }}>{i + 1}.</span>
                        <Textarea
                          rows={2}
                          value={term}
                          onChange={(e) => setDoc((d) => ({ ...d, terms: d.terms.map((t, j) => (j === i ? e.target.value : t)) }))}
                        />
                        <Button size="sm" tone="danger" onClick={() => setDoc((d) => ({ ...d, terms: d.terms.filter((_, j) => j !== i) }))}>Remove</Button>
                      </div>
                    ))}
                    <Button tone="default" onClick={() => setDoc((d) => ({ ...d, terms: [...d.terms, ""] }))}>Add a clause</Button>
                  </div>

                  <Field label="Introduction" hint="Printed above the items table on a quotation.">
                    <Textarea rows={2} value={doc.intro ?? ""} onChange={set("intro")} />
                  </Field>
                  <Field label="Closing line">
                    <Textarea rows={2} value={doc.footer ?? ""} onChange={set("footer")} />
                  </Field>

                  <div className="notice">{LEGAL_NOTICE}</div>
                </div>
              ) : null}

              {tab === "files" ? (
                <AttachmentsPanel
                  framed={false}
                  recordType={docType}
                  /* Null until the document has been saved once: the id is
                     stable, but a file attached to a document that is then
                     cancelled would be left with nothing pointing at it. */
                  recordId={saved ? doc.id : null}
                  ownerId={doc.ownerId}
                  currentUser={currentUser}
                />
              ) : null}
            </div>
          </Card>

          <div className="row-tight wrap">
            {save.dialog}
            {leave.dialog}
            <Button tone="primary" onClick={save.ask}>Save</Button>
            {/* ONE DOOR, THREE HANDLES. Cancel, the back button and Escape
                all go through `leave`, so the question about unsaved work
                is asked the same way whichever is used — and is asked at
                all, which it was not before. */}
            <Button tone="quiet" onClick={askToLeave}>Cancel</Button>
            <span className="grow" />

            {/* CURRENCY, BESIDE THE TOTAL IT GOVERNS.
                It is also a field on the Document tab, under Commercial,
                and that is where it stayed — but the tab where somebody
                types a Rate is Items, and that tab said nothing about which
                currency the rate was in and offered no way to change it. On
                a phone the Commercial block is most of a screen's scrolling
                away, past Bill To and Ship To, which is how it reads as a
                setting that does not exist.
                This row sits outside the tabs, so the answer is on screen
                whichever one you are on. Both controls write doc.currency,
                so they cannot disagree. */}
            <label className="row-tight" style={{ gap: 6 }}>
              <span className="field-hint">Currency</span>
              <Select
                aria-label="Currency for this document"
                value={doc.currency}
                onChange={set("currency")}
                style={{ width: "auto", minWidth: 78 }}
              >
                {currencyOptions(doc.currency).map((code) => <option key={code} value={code}>{code}</option>)}
              </Select>
            </label>

            <span className="field-hint">
              {totals.rows.length} line{totals.rows.length === 1 ? "" : "s"} ·{" "}
              {/* THE NUMBER THAT MOVES MOST, and the one a person watches:
                  it changes on every quantity, rate, discount and tax edit.
                  Counting to the new figure shows WHICH WAY it went, which a
                  value that simply replaces itself cannot. AnimatedNumber
                  takes the formatted string, so the currency symbol and the
                  Indian grouping are exactly what they were. */}
              <strong><AnimatedNumber value={moneyList(totals.grand, doc.currency)} duration={420} /></strong> grand total
              {/* THE PROFIT FIGURE USED TO BE HERE, shown to everyone who
                  could open the document. It has moved to the Cost and
                  profit panel below, which only an Admin sees.

                  Removed rather than wrapped in a role check, because of
                  what fed it: the line's `cost`, which the catalog still
                  attaches in the browser when a product is picked, for
                  anyone the catalog serves costs to — Managers included.
                  A role check here would have hidden the stored figure and
                  gone on quietly rendering that one, which is the same
                  secret arriving by a different door. Nothing on this
                  footer reads cost now. */}
            </span>
          </div>

          {/* CONFIDENTIAL, AND BELOW THE DOCUMENT rather than inside it:
              what we paid is not part of what the customer is being told,
              it is stored in another table, and it is seen by another set
              of eyes. Renders nothing at all for anyone but an Admin. */}
          {costDocType && doc.id ? (
            <CostPanel
              docType={costDocType}
              docId={doc.id}
              items={doc.items}
              currency={doc.currency}
              role={currentUser.role}
            />
          ) : null}

          {/* Sending is separated from saving by a rule, because these leave
              the building: a PDF on someone's disk, an email a customer
              reads, a request in the accounts inbox. Nothing here saves the
              document — what is sent is what is on screen. */}
          {/* ABOVE THE ACTIONS, not beside them. The first thing anybody
              opening a purchase order needs to know is whether it has
              been authorised, and the buttons under it only make sense
              once they do. Not shown on any other kind of document:
              nothing else here commits the company to pay anybody. */}
          {docType === "purchase_order" && saved ? (
            <PoApprovalBar
              doc={shown}
              companyId={companyId ?? null}
              role={currentUser.role}
              /* Merged into the copy on screen, so the buttons under it
                 and the watermark on the PDF beside it move together. */
              onChanged={(facts) => {
                setDoc((d) => ({ ...d, ...facts }));
                /* What was just approved is the order as it stands, so
                   this becomes the baseline a later edit lapses from. */
                setBaseline((b) => ({ ...b, ...doc, ...facts }));
              }}
            />
          ) : null}

          <div className="row-tight wrap" style={{ borderTop: "1px solid var(--rule)", paddingTop: 12 }}>
            <DocumentActions
              api={api}
              doc={shown}
              docType={docType}
              model={model}
              rows={totals.rows}
              totals={totals}
              settings={settings}
              images={docImages}
              currentUser={currentUser}
              customer={customers.find((c) => c.id === doc.customerId) ?? null}
              companyId={companyId ?? null}
              /* Emailing it IS sending it. Recorded here rather than left to
                 somebody remembering to change a dropdown afterwards —
                 which is why quotations sat at "Draft" and their deals sat
                 in Lead. Saved with the document as it stands, because what
                 was just emailed is what is on screen. */
              onSent={() => void saveNow({ ...doc, status: doc.status === "Draft" ? "Sent" : doc.status })}
              /* AN EDIT LIKE ANY OTHER, held here until the document is
                 saved or sent. Not onSave(): that saves AND CLOSES, which
                 took the editor away before the email it was opening could
                 appear — and it would write a revision the customer never
                 received. Sending persists it, through onSent above. */
              onFinalOffer={() => setDoc(markAsFinal)}
              onClearFinalOffer={() => setDoc(clearFinalOffer)}
            />
          </div>

          {docType === "quotation" || docType === "proforma" ? (
            <FollowUpStrip
              docId={doc.id}
              docType={docType}
              status={doc.status}
              validUntil={doc.validUntil}
              settings={settings}
              followUpsOff={doc.followUpsOff === true}
              /* Saved straight away rather than on the next Save. The
                 switch is a decision about what this CRM does without
                 anybody watching, and leaving it sitting in unsaved state
                 is how a customer gets chased by a document somebody
                 thought they had turned off. */
              onFollowUpsOff={(off) => { void saveNow({ ...doc, followUpsOff: off }); }}
            />
          ) : null}

          {/* OFF UNTIL SOMEBODY TICKS IT. Saved straight away rather than
              on the next Save: the tick changes what the customer
              receives, and the preview beside it has to agree with what
              would actually be sent. */}
          <ArabicStrip
            arabic={doc.arabic === true}
            preparing={!arabicReady}
            onChange={(on) => { void saveNow({ ...doc, arabic: on }); }}
          />
        </div>

        {/* The preview updates as you type, at true A4 proportions. It is
            hidden on a phone: a scaled A4 page is unreadable at that width
            and costs the form half the screen. */}
        <div className="split-preview" ref={paneRef}>
          {/* THE FILE ITSELF, not a drawing of it — see PdfPane. The frame
              sizes to the column at A4 proportions; nothing here measures
              or scales a page any more, because the viewer does that. */}
          <div style={{ aspectRatio: "210 / 297", width: "100%" }}>
            <PdfPane model={model} rows={totals.rows} images={docImages} arabicFont={arabicFont} />
          </div>
        </div>
      </div>

      {showPriceBook && priceBookCompany ? (
        <PriceBookPicker
          company={priceBookCompany}
          currency={doc.currency}
          onAdd={addFromPriceBook}
          onClose={() => setShowPriceBook(false)}
        />
      ) : null}

      <Modal
        open={showCatalog}
        title="Add from the catalog"
        description={`${catalog.length} product${catalog.length === 1 ? "" : "s"} available.`}
        onClose={() => setShowCatalog(false)}
      >
        <div className="table-wrap" style={{ maxHeight: "50vh" }}>
          <table className="table">
            <thead>
              <tr><th>Product</th><th>Vendor</th><th className="num">Price</th><th /></tr>
            </thead>
            <tbody>
              {catalog.slice(0, 200).map((p) => (
                <tr key={p.id}>
                  <td className="strong">{p.name}</td>
                  <td>{p.publisher}</td>
                  <td className="num">{p.sellPrice ? moneyList(p.sellPrice, baseCurrency) : "—"}</td>
                  <td><Button size="sm" tone="default" onClick={() => addFromCatalog(p)}>Add</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </>
  );
}
