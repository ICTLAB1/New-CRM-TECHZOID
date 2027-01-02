import { addDays, TODAY } from "../dates";
import { DEFAULT_PREFIX, buildDocNumber } from "../numbering/docNumber";
import type { Customer } from "../customers/customer";
import type { LineItem } from "../tax/types";
import type { PaymentEntry } from "../payments/ledger";
import type { GoodsReceipt } from "../purchasing/receipts";
import type { DocType } from "./model";
import {
  DOMESTIC_TERMS, INTERNATIONAL_TERMS, INVOICE_EXPORT_TERMS, INVOICE_TERMS,
  PROFORMA_EXPORT_TERMS, PROFORMA_TERMS, PURCHASE_ORDER_TERMS, forCompany, suggestTermsSet,
} from "./terms";
import { QUOTATION_TERMS } from "./quotationTerms";
import { SALE_TERMS } from "./saleTerms";
import { OBJ_TYPE, type ObjType } from "./objType";

/**
 * Creating and converting documents.
 *
 * ONE field map, used by every path.
 *
 * v1 lost `billCountry`, `billPan`, `currency` and `taxType` twice: once when
 * a customer was picked in the editor, and again — along with every shipping
 * field — when a proforma was generated from a quotation. Two separate code
 * paths, the same omission, found months apart. They are the same map here,
 * and a test enumerates it, so a field added to a document cannot be quietly
 * missed by one path.
 */

export type DocStatus = "Draft" | "Sent" | "Accepted" | "Rejected" | "Expired";
export type ProformaStatus = "Draft" | "Sent" | "Paid" | "Expired";
/** A purchase order's life is about the goods arriving, not about a customer
 *  agreeing — so it tracks despatch and receipt rather than acceptance. */
export type PurchaseOrderStatus = "Draft" | "Issued" | "Acknowledged" | "Partially Received" | "Received" | "Cancelled";

/**
 * How long a new quotation stays valid, when Settings does not say.
 *
 * Seven, to agree with the company's own first clause — "Quotation
 * Validity: This quotation is valid for 7 days from the date of issue,
 * unless otherwise specified." The Valid Until printed on the document IS
 * that specification, so a longer window was never a contradiction; a
 * document whose terms say one thing and whose date says another simply
 * invites the argument the terms exist to prevent.
 *
 * This is only the fallback. Every company in this CRM has the value set,
 * and migration 051 moved those to 7 as well — changing this alone would
 * have left every new quotation dated exactly as before.
 */
export const DEFAULT_VALIDITY_DAYS = 7;

export const QUOTE_STATUSES: readonly DocStatus[] = ["Draft", "Sent", "Accepted", "Rejected", "Expired"];
export const PROFORMA_STATUSES: readonly ProformaStatus[] = ["Draft", "Sent", "Paid", "Expired"];
export const PURCHASE_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  "Draft", "Issued", "Acknowledged", "Partially Received", "Received", "Cancelled",
];

/** An invoice's own life. Whether it is PAID is never one of these — that is
 *  derived from the payment ledger, so a status set by hand can never
 *  disagree with the money actually recorded. */
export type InvoiceStatus = "Draft" | "Issued" | "Cancelled";
export const INVOICE_STATUSES: readonly InvoiceStatus[] = ["Draft", "Issued", "Cancelled"];

export interface DocSettings {
  quotePrefix?: string;
  quoteSeq?: number;
  proformaPrefix?: string;
  proformaSeq?: number;
  purchaseOrderPrefix?: string;
  purchaseOrderSeq?: number;
  invoicePrefix?: string;
  invoiceSeq?: number;
  /** Days from the invoice date until payment is due. */
  defaultPaymentDays?: number;
  defaultCurrency?: string;
  defaultTaxType?: string;
  defaultGst?: number;
  defaultValidityDays?: number;
  defaultTerms?: readonly string[];
  /** Only the name is read here, and only to fill the seller's own name
   *  into the default terms — see SELLER_TOKEN in ./terms. */
  company?: { name?: string };
  quoteTemplates?: { id: string; name: string; intro?: string; footer?: string; terms?: readonly string[] }[];
}

export interface SalesDocument {
  id: string;
  /** What this document IS — 23 quotation, 13 invoice, and so on. See
   *  objType.ts. Optional only because records written before it existed do
   *  not carry it; store.ts fills it in on load from the table the row came
   *  out of, so anything the app has in its hands has one. */
  objType?: ObjType;
  number: string;
  /** True while the number is still the one the app suggested. The database
   *  allocates the real one on first save (see src/data/docNumber.ts), and
   *  only for documents that still carry this flag — clearing it is how a
   *  number typed by hand survives the save. */
  autoNumber?: boolean;
  ownerId: string;
  customerId: string;
  quoteId?: string;
  quoteNumber?: string;

  billName: string;
  billContact: string;
  billAddress: string;
  billState: string;
  billCountry: string;
  billGstin: string;
  billPan: string;
  billEmail: string;
  billPhone: string;

  /* ── supplier, on a purchase order only ──
     Typed on each order rather than picked from a saved list: the company
     buys from many distributors occasionally rather than a few repeatedly.
     Empty on a quotation or proforma, where there is no supplier. */
  vendorName?: string;
  vendorContact?: string;
  vendorAddress?: string;
  vendorState?: string;
  vendorCountry?: string;
  vendorGstin?: string;
  vendorEmail?: string;
  vendorPhone?: string;

  shipSameAsBilling: boolean;
  shipName: string;
  shipAddress: string;
  shipState: string;
  shipCountry: string;
  shipGstin: string;
  shipPan: string;
  shipContact: string;
  shipPhone: string;
  shipEmail: string;

  currency: string;
  taxType: string;

  /**
   * What the customer record last put in the party block.
   *
   * A document's billing and delivery details are a COPY of the customer's,
   * taken when the customer is picked — which is right, because a document
   * already sent must go on saying what the customer actually received. The
   * copy is also why details added to the customer afterwards never showed
   * up on a draft raised before them.
   *
   * This is what makes a refresh safe: a field the person has typed over on
   * the document no longer matches the copy, and refreshCustomer leaves
   * exactly those alone. Documents raised before this existed have no
   * snapshot, and are refreshed only where they are still blank.
   *
   * Stored on the document, not derived, for the same reason the terms are:
   * it has to be what was true when the document was filed.
   */
  partySource?: Record<string, string | boolean>;

  /**
   * Don't chase this one.
   *
   * Follow-ups are armed for every quotation and proforma that is sent,
   * which is right by default and wrong often enough to need an off
   * switch: a deal being handled by phone, a customer who has asked not
   * to be emailed, a quotation raised only so somebody has a number.
   * Until now the only chance to decline was a tick on the send dialog,
   * so a salesperson who sent the PDF from Outlook — most of them — had
   * no way to say no, and once a sequence was armed "Stop" was one-way.
   *
   * Absent means chase, so nothing changes for anything already raised.
   * It is read by `stopReason` on both sides, which means turning it on
   * stops rows that were queued weeks ago as well as preventing new ones.
   */
  followUpsOff?: boolean;

  /**
   * Print this one in Arabic as well as English.
   *
   * OFF UNLESS SOMEBODY SAYS OTHERWISE, and that is the whole point of
   * the field. The first version decided for itself, printing Arabic on
   * anything billed to the UAE. That is wrong twice over: plenty of UAE
   * customers correspond entirely in English and would wonder why their
   * quotation suddenly changed, and a document that silently changes
   * language based on an address is not something a salesperson can
   * promise a customer. So it is a tick box on the document, and the
   * answer is no until a person says yes.
   *
   * ON THE DOCUMENT, NOT IN SETTINGS. A company-wide switch would mean
   * every customer or none. The useful unit is one document for one
   * customer who asked for it.
   *
   * Absent means English only, so nothing already raised changes. The
   * flag travels when a quotation becomes a proforma or an order —
   * a customer who wanted Arabic on the quotation wants it on the
   * invoice, and asking again at every stage is how it gets forgotten
   * at the one that matters.
   */
  arabic?: boolean;

  customerCode?: string;
  referenceNo: string;
  enquiryRef?: string;
  paymentTerms?: string;
  deliveryTerms?: string;
  revisionNo: number;
  /** Marked as our best and final price — the "no regret price". Set by
   *  sending the final price from the document, which moves the revision
   *  on at the same time. Quotations only; see documents/finalOffer.ts. */
  finalOffer?: boolean;
  subject: string;
  date: string;
  validUntil: string;
  /** Which month's OEM price list this document's price book lines came
   *  from, as 'YYYY-MM'. Set when the first such line is added.
   *  WHY IT IS KEPT: the prices are only true for that month's list, so a
   *  quotation still open in the next month has to be repriced before it
   *  is sent again. A trigger copies it onto quotes.price_list_period, so
   *  "which quotations are priced off October" is a query. */
  priceListPeriod?: string;
  status: string;
  items: LineItem[];
  terms: string[];
  intro?: string;
  footer?: string;
  notes?: string;
  roundOff: boolean;
  /**
   * One discount on the whole document, on top of any per-line ones.
   *
   * SEPARATE FROM THE LINE DISCOUNTS, not a shortcut for setting them all.
   * What a customer agrees to is "five per cent off the total", and
   * spreading that across the lines by hand stops being arithmetic anybody
   * can check the moment two tax rates are involved. It comes off BEFORE
   * tax — a discount shown on the invoice at the time of supply is outside
   * the transaction value — so each slab loses its own share.
   *
   * Absent on every document raised before this existed, which is why both
   * are optional and why the totals treat a missing value as nothing taken
   * off rather than as nought per cent of something.
   */
  overallDiscType?: "amount" | "percent";
  overallDisc?: number | string;
  advancePercent?: number;
  paymentHistory?: PaymentEntry[];
  /** Deliveries logged against a purchase order. Events, not totals: what
   *  has been received is derived from these on every read, so a corrected
   *  delivery is a removed event rather than an unpickable running sum.
   *  Empty on every other document type — nothing arrives against a quote. */
  receipts?: GoodsReceipt[];
  bankAccountId?: string;
  templateId?: string;
  preparedBy: string;
  /**
   * HOW TO REACH THE PERSON WHOSE NAME IS ON IT.
   *
   * Copied onto the document when it is raised, not looked up when it is
   * drawn. A quotation reopened months later — by an admin, or after the
   * salesperson has left — still names who the customer dealt with and
   * how they reached them. Looking it up live would quietly rewrite old
   * documents as the team changed, and print the wrong person's number on
   * a PDF the customer already has.
   */
  preparedByEmail?: string;
  preparedByPhone?: string;
  preparedByDesignation?: string;
  createdAt: number;
  updatedAt: number;
}

const uid = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/**
 * Every document field derived from a customer record.
 *
 * THIS IS THE LIST. Adding a field to a document that should follow the
 * customer means adding it here — not to a call site.
 *
 * `documentFieldsFrom` IS NOT THE ONLY WAY A CUSTOMER REACHES A DOCUMENT,
 * which this comment used to claim and which cost the delivery address.
 * There are two copies — this one and `shippingFieldsFrom` — and
 * `applyCustomer` applied only this one, so a delivery address typed on the
 * customer never appeared on anything raised through the picker. The
 * constructors applied both, but a document is always created unlinked and
 * linked afterwards, so that path never ran with a customer on it. Both
 * copies now go through `partyFieldsFrom`, which is the one way in.
 */
export const CUSTOMER_DERIVED_FIELDS = [
  "customerId", "customerCode", "ownerId",
  "billName", "billContact", "billAddress", "billState", "billCountry",
  "billGstin", "billPan", "billEmail", "billPhone",
  "currency", "taxType",
] as const;

/** The tax regime for a customer: theirs if set, otherwise none for an
 *  export (GST cannot apply) and the configured default at home. */
export function taxTypeFor(customer: Customer | null, settings: DocSettings): string {
  if (customer?.taxType) return customer.taxType;
  const isExport = !!customer?.country && customer.country !== "India";
  return isExport ? "none" : settings.defaultTaxType || "gst";
}

/** Every customer-derived field, in one place. */
export function documentFieldsFrom(customer: Customer | null, settings: DocSettings) {
  if (!customer) {
    return {
      customerId: "", customerCode: "", ownerId: "",
      billName: "", billContact: "", billAddress: "", billState: "Delhi", billCountry: "India",
      billGstin: "", billPan: "", billEmail: "", billPhone: "",
      currency: settings.defaultCurrency || "INR",
      taxType: settings.defaultTaxType || "gst",
    };
  }
  return {
    customerId: customer.id,
    /* The customer's own ID, printed on the document as "Customer ID". It
       comes from the customer record rather than being typed per document,
       which is how the same customer used to end up with three of them. */
    customerCode: customer.code ?? "",
    ownerId: customer.ownerId,
    billName: customer.company ?? "",
    billContact: customer.contact ?? "",
    billAddress: [customer.address, customer.city, customer.pincode].filter(Boolean).join(", "),
    billState: customer.state ?? "",
    billCountry: customer.country || "India",
    /* The buyer's tax number, whichever kind it is. An Indian customer
       has a GSTIN; everyone else has whatever their country issues, and
       the document's party block names the row by billCountry. */
    billGstin: customer.gstin || customer.taxId || "",
    billPan: customer.pan ?? "",
    billEmail: customer.email ?? "",
    billPhone: customer.phone ?? "",
    currency: customer.currency || settings.defaultCurrency || "INR",
    taxType: taxTypeFor(customer, settings),
  };
}

/**
 * Apply a customer to an existing document.
 *
 * New documents are always created with no customer and linked afterwards,
 * so the picker — not the constructor — is the real entry point for these
 * fields. That is exactly why dropping four of them here went unnoticed.
 */
/**
 * Whether these terms are still exactly a set this app applied, with not a
 * word changed.
 *
 * The question behind it: may the terms be swapped out from under somebody
 * who has just changed the customer? Yes if they are untouched boilerplate
 * — no if a clause has been negotiated, where silently replacing it would
 * lose an agreement nobody could see being lost.
 */
function untouchedTerms(terms: readonly string[] | undefined, settings: DocSettings): boolean {
  if (!terms?.length) return true;
  const company = settings.company?.name;
  const same = (other: readonly string[]) =>
    other.length === terms.length && other.every((t, i) => t === terms[i]);
  /* THE PROFORMA SETS BELONG HERE TOO, and leaving them out was a quiet
     bug of exactly the kind the comment below describes. A proforma is
     raised carrying PROFORMA_TERMS, which this list did not recognise, so
     it read as terms somebody had written by hand — and pointing the
     document at a customer in Sharjah then left the domestic set on it.
     The customer received a proforma charging GST and sending disputes to
     the courts at New Delhi. */
  const sets = [
    DOMESTIC_TERMS, INTERNATIONAL_TERMS, INVOICE_TERMS, INVOICE_EXPORT_TERMS,
    PROFORMA_TERMS, PROFORMA_EXPORT_TERMS, SALE_TERMS, QUOTATION_TERMS, PURCHASE_ORDER_TERMS,
  ];
  return sets.some((set) => same(forCompany(set, company)))
    || (!!settings.defaultTerms && same(forCompany(settings.defaultTerms, company)));
}

/**
 * Point a document at a customer: their billing party, currency and tax
 * regime, and — where nothing has been negotiated — the terms that match
 * where they are.
 *
 * THE TERMS MOVE TOO, which they did not. A tax invoice raised with no
 * customer and then pointed at one in Sharjah kept the domestic set, so a
 * UAE customer received an invoice saying goods and services tax had been
 * charged and that disputes go to the courts at New Delhi. The suggestion
 * was on screen with a button next to it, and the button is still there —
 * but a default that is wrong until somebody notices is not a default.
 *
 * THE DELIVERY ADDRESS MOVES TOO, which it did not. The customer sheet asks
 * for it once and the comment on `shippingFieldsFrom` promises it is
 * "carried onto every document from here", but this function applied only
 * the billing copy. Since a document is always created unlinked and linked
 * through the picker, the constructors' copy never ran with a customer on
 * it, and a head office in Delhi buying for a plant in Bhiwadi had every
 * quotation, proforma and invoice addressed to the head office.
 */
export function applyCustomer<T extends SalesDocument>(
  doc: T,
  customer: Customer | null,
  settings: DocSettings,
  docType: string = "quotation",
): T {
  const next = {
    ...doc,
    ...partyFieldsFrom(customer, settings),
    partySource: partySnapshot(customer, settings),
    updatedAt: Date.now(),
  };
  if (!untouchedTerms(doc.terms, settings)) return next;
  return { ...next, terms: termsFor(customer, settings, undefined, docType) };
}

export function blankItem(gst: number | undefined): LineItem {
  return { id: uid(), desc: "", subDesc: "", brand: "", sku: "", hsn: "", qty: 1, unit: "Nos", rate: "", disc: 0, gst: gst ?? 18 };
}

const emptyShipping = () => ({
  shipSameAsBilling: true, shipName: "", shipAddress: "", shipState: "", shipCountry: "",
  shipGstin: "", shipPan: "", shipContact: "", shipPhone: "", shipEmail: "",
});

/**
 * Where this customer's goods go.
 *
 * A head office that bills in Delhi and takes delivery at a plant in Bhiwadi
 * is the ordinary case. The delivery address is asked once, on the customer,
 * and carried onto every document from here — rather than retyped per
 * document, which is how a consignment ends up at an accounts department.
 *
 * A customer with no separate delivery address, or one marked as the same,
 * gets the empty block and the "same as billing" tick, exactly as before.
 */
export function shippingFieldsFrom(customer: Customer | null) {
  const wantsSeparate = !!customer && customer.shipSame === false && !!(customer.shipAddress ?? "").trim();
  if (!wantsSeparate) return emptyShipping();
  return {
    shipSameAsBilling: false,
    shipName: customer.company ?? "",
    shipAddress: [customer.shipAddress, customer.shipCity, customer.shipPincode].filter(Boolean).join(", "),
    shipState: customer.shipState || customer.state || "",
    shipCountry: customer.country || "India",
    /* Not copied: a delivery site does not have its own GSTIN unless
       somebody says so, and guessing one onto a document is a tax figure
       nobody checked. */
    shipGstin: "", shipPan: "",
    shipContact: customer.shipContact || customer.contact || "",
    shipPhone: customer.shipPhone || customer.phone || "",
    shipEmail: "",
  };
}

/**
 * EVERY customer-derived field on a document, billing and delivery together.
 *
 * The one way a customer reaches a document. There were two copies and two
 * sets of callers, and the caller that matters — the picker — had only one
 * of them; see the comment on applyCustomer.
 */
export function partyFieldsFrom(customer: Customer | null, settings: DocSettings) {
  return { ...documentFieldsFrom(customer, settings), ...shippingFieldsFrom(customer) };
}

/**
 * The fields a refresh may rewrite.
 *
 * `customerId` is not here: it is which customer this is, not a detail of
 * them, and changing it is what the picker is for.
 *
 * `ownerId` is not here either, and that is the more important omission. A
 * customer being reassigned must not silently move everything already
 * raised for them: who owns a document decides who can see it, and the
 * cascade in domain/customers/cascade.ts is where that decision is made,
 * with a dialog in front of it.
 */
export const PARTY_FIELDS = [
  "customerCode",
  "billName", "billContact", "billAddress", "billState", "billCountry",
  "billGstin", "billPan", "billEmail", "billPhone",
  "currency", "taxType",
] as const;

/** The delivery block, refreshed as a unit — see refreshCustomer. */
export const DELIVERY_FIELDS = [
  "shipSameAsBilling", "shipName", "shipAddress", "shipState", "shipCountry",
  "shipGstin", "shipPan", "shipContact", "shipPhone", "shipEmail",
] as const;

/** What the customer record puts in the party block, for comparing later. */
export function partySnapshot(
  customer: Customer | null,
  settings: DocSettings,
): Record<string, string | boolean> {
  const all = partyFieldsFrom(customer, settings) as Record<string, string | boolean>;
  const out: Record<string, string | boolean> = {};
  for (const key of [...PARTY_FIELDS, ...DELIVERY_FIELDS]) out[key] = all[key] ?? "";
  return out;
}

/**
 * Bring a draft's party block up to date with the customer record.
 *
 * WHY THIS HAS TO EXIST. The party block is a copy, taken when the customer
 * is picked. That is right for a document already sent — it must go on
 * saying what the customer received — but it meant a detail added to the
 * customer afterwards never reached a draft raised before it. Fill in a
 * GSTIN, a delivery address or a corrected spelling on the customer, go
 * back to the quotation still sitting in Draft, and it showed the old
 * details. Nothing in the app re-read the record.
 *
 * ONLY WHILE THE DOCUMENT IS A DRAFT. Past that it has been sent, issued or
 * accepted, and rewriting the party block would change what a customer was
 * told after the fact. To pull the latest onto one of those deliberately,
 * pick the customer again in the editor: that is `applyCustomer`, and it
 * overwrites.
 *
 * AND ONLY FIELDS NOBODY HAS TYPED OVER. A one-off billing name or a
 * delivery address for a single consignment is a deliberate edit, and this
 * must not undo it. `partySource` is what the customer record last put
 * there, so a field that still matches it is untouched and a field that
 * does not has been edited by hand and is left alone.
 *
 * For a document raised before `partySource` existed there is nothing to
 * compare against, so a field is only filled in where it is still blank —
 * which can take nothing away. The delivery block is judged on its address:
 * a document with no delivery address has had none typed, whatever the
 * "same as billing" tick says, so the whole block is adopted. Judging the
 * tick on its own would leave the delivery address behind for exactly the
 * documents this was written for.
 */
export function refreshCustomer<T extends SalesDocument>(
  doc: T,
  customer: Customer | null,
  settings: DocSettings,
): T {
  if (doc.status !== "Draft") return doc;
  if (!customer || !doc.customerId || customer.id !== doc.customerId) return doc;

  const want = partySnapshot(customer, settings);
  const was = doc.partySource;
  const row = doc as unknown as Record<string, string | boolean | undefined>;
  const blank = (v: string | boolean | undefined) => v === undefined || v === null || v === "";

  const changed: Record<string, string | boolean> = {};
  for (const key of PARTY_FIELDS) {
    const next = want[key] ?? "";
    const have = row[key];
    if (next === have) continue;
    const untouched = was ? have === was[key] : blank(have);
    /* Never blank out a detail the document already has because the
       customer record has since lost it. A refresh adds and corrects; it
       does not empty. */
    if (untouched && !blank(next)) changed[key] = next;
  }

  const deliveryUntouched = was
    ? DELIVERY_FIELDS.every((key) => row[key] === was[key])
    : blank(row.shipAddress);
  if (deliveryUntouched) {
    for (const key of DELIVERY_FIELDS) {
      const next = want[key] ?? "";
      if (next !== row[key]) changed[key] = next;
    }
  }

  /* FIELD BY FIELD, NOT AS A STRING. `partySource` is stored in a jsonb
     column and Postgres does not keep the key order — it sorts them — so
     the snapshot that comes back holds the same answers written in a
     different order, and comparing the serialised forms said "different"
     every single time. The effect that calls this only re-runs when the
     customer record changes identity, so it was not a loop; it was the
     document being rewritten on every pass for no reason, which is the
     kind of churn that becomes a loop the day somebody adds a dependency. */
  const keys = [...PARTY_FIELDS, ...DELIVERY_FIELDS];
  const snapshotStale = !was || keys.some((key) => was[key] !== want[key]);
  if (!Object.keys(changed).length && !snapshotStale) return doc;
  /* updatedAt is deliberately left alone: this is the app noticing a change
     somebody made on the customer, not a change to this document, and
     bumping it would reorder the list and mark a draft as touched by
     whoever happened to open it. */
  return { ...doc, ...changed, partySource: want };
}

/** Terms that match the customer: an export quotation carrying GST clauses
 *  and Indian jurisdiction is a real commercial problem. Always editable.
 *
 *  Exported for its test. The seller token has to come out on EVERY
 *  branch, and the one branch that did not substitute it put
 *  "{{company}} shall not be held liable" on quotations to customers. */
export function termsFor(
  customer: Customer | null,
  settings: DocSettings,
  templateTerms?: readonly string[],
  docType: string = "quotation",
): string[] {
  const company = settings.company?.name;
  const set = suggestTermsSet(customer?.country, docType);
  /* An export set, an invoice set and a proforma set all REPLACE the
     workspace default, which is a QUOTATION default — it is edited under
     "Default terms and conditions" and copied onto every new quotation.
     GST clauses on an export, a validity window on an invoice, or a
     proforma saying "payment against this quotation shall constitute
     acceptance" are not cosmetic. */
  if (set.id === "international" || docType === "invoice" || docType === "proforma") {
    return forCompany(set.terms, company);
  }
  /* THROUGH forCompany LIKE EVERY OTHER BRANCH. It was the one path that
     returned its set raw, so a workspace whose document template carries
     terms — which is the ordinary case — sent quotations out reading
     "{{company}} shall not be held liable", in clause 17, to customers. */
  if (templateTerms?.length) return forCompany(templateTerms, company);
  return forCompany(settings.defaultTerms ?? DOMESTIC_TERMS, company);
}

/** Whoever is raising the document: their name goes on it, and their own
 *  contact details go with it — see preparedByEmail on SalesDocument. */
export interface DocumentAuthor {
  /** Required: it becomes the document's ownerId. */
  id: string;
  name: string;
  email?: string;
  phone?: string;
  designation?: string;
}

/** The author's details, as they are stored on a document. */
export const authorFields = (user: DocumentAuthor) => ({
  preparedBy: user.name,
  preparedByEmail: user.email ?? "",
  preparedByPhone: user.phone ?? "",
  preparedByDesignation: user.designation ?? "",
});

export interface NewDocOptions {
  settings: DocSettings;
  user: DocumentAuthor;
  customer?: Customer | null;
  today?: string;
}

export function newQuotation({ settings, user, customer = null, today = TODAY() }: NewDocOptions): SalesDocument {
  const template = settings.quoteTemplates?.[0];
  const fields = partyFieldsFrom(customer, settings);
  return {
    id: uid(),
    objType: OBJ_TYPE.quotation,
    number: buildDocNumber(settings.quotePrefix ?? DEFAULT_PREFIX.quotation, settings.quoteSeq),
    /* The number above is a preview of what this document will get. The
       real one is allocated by the database when it is first saved — see
       src/data/docNumber.ts. Typing over it in the editor clears this
       flag, and a number somebody chose by hand is then left alone. */
    autoNumber: true,
    ...fields,
    ownerId: fields.ownerId || user.id,
    partySource: partySnapshot(customer, settings),
    subject: "Quotation for IT products and services",
    referenceNo: "", enquiryRef: "", revisionNo: 0,
    paymentTerms: "As specified", deliveryTerms: "As specified",
    date: today,
    validUntil: addDays(today, settings.defaultValidityDays ?? DEFAULT_VALIDITY_DAYS),
    status: "Draft",
    items: [blankItem(settings.defaultGst)],
    templateId: template?.id,
    intro: template?.intro ?? "",
    footer: template?.footer ?? "",
    terms: termsFor(customer, settings, template?.terms),
    notes: "",
    roundOff: true,
    ...authorFields(user),
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

export function newProforma({ settings, user, customer = null, today = TODAY() }: NewDocOptions): SalesDocument {
  const fields = partyFieldsFrom(customer, settings);
  return {
    id: uid(),
    objType: OBJ_TYPE.proforma,
    number: buildDocNumber(settings.proformaPrefix ?? DEFAULT_PREFIX.proforma, settings.proformaSeq),
    /* The number above is a preview of what this document will get. The
       real one is allocated by the database when it is first saved — see
       src/data/docNumber.ts. Typing over it in the editor clears this
       flag, and a number somebody chose by hand is then left alone. */
    autoNumber: true,
    ...fields,
    ownerId: fields.ownerId || user.id,
    quoteId: "", quoteNumber: "",
    partySource: partySnapshot(customer, settings),
    subject: "Proforma invoice for IT products and services",
    referenceNo: "", enquiryRef: "", revisionNo: 0, bankAccountId: "",
    paymentTerms: "As specified", deliveryTerms: "As specified",
    date: today,
    validUntil: addDays(today, settings.defaultValidityDays ?? DEFAULT_VALIDITY_DAYS),
    status: "Draft",
    items: [blankItem(settings.defaultGst)],
    /* "proforma", not the default: without it this asked for a
       quotation's terms and got them. */
    terms: termsFor(customer, settings, undefined, "proforma"),
    advancePercent: 100,
    notes: "",
    roundOff: true,
    paymentHistory: [],
    ...authorFields(user),
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/**
 * A purchase order: what the company is BUYING, from a supplier.
 *
 * It reuses SalesDocument because everything below the parties is identical —
 * the same line items, the same tax arithmetic, the same totals, the same
 * page. What differs is who the parties are, and that is expressed in the
 * fields rather than in a second document type:
 *
 *   · the SUPPLIER is `vendor*`, typed on each order;
 *   · BILL TO is the company itself and is not stored here at all — it is
 *     read from settings at render time, so changing the company's address
 *     does not leave old orders showing the old one;
 *   · SHIP TO defaults to the company's own address, and is filled from a
 *     customer only when the goods are drop-shipped to them.
 *
 * `customer` is therefore the DROP-SHIP destination, not the counterparty —
 * the opposite of what it means on a quotation. The customer's BILLING
 * fields are deliberately not carried over: on a purchase order they would
 * put the customer's name in the box naming who pays the supplier.
 */
export function newPurchaseOrder({ settings, user, customer = null, today = TODAY() }: NewDocOptions): SalesDocument {
  const dropShip = !!customer;
  return {
    id: uid(),
    objType: OBJ_TYPE.purchase_order,
    number: buildDocNumber(settings.purchaseOrderPrefix ?? DEFAULT_PREFIX.purchaseOrder, settings.purchaseOrderSeq),
    /* The number above is a preview of what this document will get. The
       real one is allocated by the database when it is first saved — see
       src/data/docNumber.ts. Typing over it in the editor clears this
       flag, and a number somebody chose by hand is then left alone. */
    autoNumber: true,
    ownerId: user.id,
    customerId: dropShip ? customer.id : "",

    /* The counterparty here is the supplier, so these stay empty: the Bill
       To box is the company's own, drawn from settings. */
    billName: "", billContact: "", billAddress: "", billState: "", billCountry: "",
    billGstin: "", billPan: "", billEmail: "", billPhone: "",

    vendorName: "", vendorContact: "", vendorAddress: "", vendorState: "",
    vendorCountry: "India", vendorGstin: "", vendorEmail: "", vendorPhone: "",

    /* Drop-ship: goods go straight to the customer's site rather than coming
       through the office first. */
    shipSameAsBilling: !dropShip,
    shipName: dropShip ? customer.company ?? "" : "",
    shipAddress: dropShip ? customer.address ?? "" : "",
    shipState: dropShip ? customer.state ?? "" : "",
    shipCountry: dropShip ? customer.country ?? "India" : "India",
    shipGstin: dropShip ? (customer.gstin || customer.taxId || "") : "",
    shipPan: dropShip ? customer.pan ?? "" : "",
    shipContact: dropShip ? customer.contact ?? "" : "",
    shipPhone: dropShip ? customer.phone ?? "" : "",
    shipEmail: dropShip ? customer.email ?? "" : "",

    /* Always the company's own regime: this is a domestic purchase from a
       supplier, whatever currency the onward sale happens to be in. */
    currency: settings.defaultCurrency || "INR",
    taxType: settings.defaultTaxType || "gst",

    subject: "Purchase order for IT products and services",
    referenceNo: "", enquiryRef: "", revisionNo: 0,
    paymentTerms: "As specified", deliveryTerms: "As specified",
    date: today,
    /* Not a validity date here — it is when the goods are required by, and
       it is what the delay clauses are measured against. */
    validUntil: addDays(today, settings.defaultValidityDays ?? DEFAULT_VALIDITY_DAYS),
    status: "Draft",
    items: [blankItem(settings.defaultGst)],
    terms: forCompany(PURCHASE_ORDER_TERMS, settings.company?.name),
    /* Nothing has arrived against an order that has not been placed. */
    receipts: [],
    notes: "",
    roundOff: true,
    ...authorFields(user),
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/**
 * Every field a conversion or duplication carries over.
 *
 * Enumerated rather than spread, because the bug it prevents was a hand-typed
 * field list that forgot four of them. The test asserts this covers every
 * party, shipping and commercial field on the document.
 */
export const CARRIED_FIELDS = [
  "customerId",
  "billName", "billContact", "billAddress", "billState", "billCountry",
  "billGstin", "billPan", "billEmail", "billPhone",
  "shipSameAsBilling", "shipName", "shipAddress", "shipState", "shipCountry",
  "shipGstin", "shipPan", "shipContact", "shipPhone", "shipEmail",
  "currency", "taxType",
  "customerCode", "referenceNo", "enquiryRef", "paymentTerms", "deliveryTerms",
  "subject", "roundOff",
  /* What the customer record put in the party block above. Carried so that
     a proforma raised from a quotation can still tell a detail the customer
     record supplied from one somebody typed over — see refreshCustomer. */
  "partySource",
  /* WHICH LANGUAGES THIS CUSTOMER'S PAPERWORK IS IN. A customer who asked
     for Arabic on the quotation wants it on the proforma and the invoice
     too, and asking again at every stage is how it gets missed at the one
     that actually matters. Still false unless the quotation carried it. */
  "arabic",
] as const;

function carryOver(source: SalesDocument): Pick<SalesDocument, (typeof CARRIED_FIELDS)[number]> {
  const out = {} as Record<string, unknown>;
  for (const key of CARRIED_FIELDS) out[key] = source[key];
  return out as Pick<SalesDocument, (typeof CARRIED_FIELDS)[number]>;
}

/** A proforma raised against a quotation. Carries everything; keeps the link. */
export function proformaFromQuotation(
  quote: SalesDocument,
  settings: DocSettings,
  user: DocumentAuthor,
  today: string = TODAY(),
): SalesDocument {
  return {
    id: uid(),
    objType: OBJ_TYPE.proforma,
    number: buildDocNumber(settings.proformaPrefix ?? DEFAULT_PREFIX.proforma, settings.proformaSeq),
    /* The number above is a preview of what this document will get. The
       real one is allocated by the database when it is first saved — see
       src/data/docNumber.ts. Typing over it in the editor clears this
       flag, and a number somebody chose by hand is then left alone. */
    autoNumber: true,
    ownerId: quote.ownerId,
    quoteId: quote.id,
    quoteNumber: quote.number,
    ...carryOver(quote),
    date: today,
    validUntil: addDays(today, settings.defaultValidityDays ?? DEFAULT_VALIDITY_DAYS),
    status: "Draft",
    revisionNo: 0,
    items: quote.items.map((it) => ({ ...it, id: uid(), sourceLineId: it.id })),
    /* NOT the quotation's terms, for the same reason a tax invoice does
       not take them: the first of those reads "This quotation is valid
       for 7 days from the date of issue", and the last asks for
       acceptance of an offer this document is no longer making. What was
       agreed for the deal travels on Payment Terms and Delivery Terms,
       which ARE carried across. */
    terms: termsFor(
      { country: quote.billCountry } as Parameters<typeof termsFor>[0],
      settings, undefined, "proforma",
    ),
    advancePercent: 100,
    notes: "",
    paymentHistory: [],
    bankAccountId: "",
    ...authorFields(user),
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/**
 * A tax invoice, raised from a proforma or straight from a quotation.
 *
 * This is the document that actually asks for money, so two things differ
 * from everything above it:
 *
 *   · `validUntil` is a PAYMENT DUE DATE, not a validity window. It is what
 *     the receivables ageing is measured from, so an invoice does not
 *     "expire" — it falls overdue.
 *   · `paymentHistory` starts empty and is the only record of what has been
 *     paid. Whether an invoice is paid is always derived from it, never
 *     stored, so a status set by hand cannot disagree with the money.
 */
export function invoiceFrom(
  source: SalesDocument | null,
  settings: DocSettings,
  user: DocumentAuthor,
  today: string = TODAY(),
): SalesDocument {
  const dueDays = settings.defaultPaymentDays ?? 30;
  const base = source
    ? {
        ...carryOver(source),
        ownerId: source.ownerId,
        /* Traceable back to what was agreed, so a customer query about a
           figure can be answered without guessing which quotation it came
           from. */
        quoteId: source.id,
        quoteNumber: source.number,
        items: source.items.map((it) => ({ ...it, id: uid(), sourceLineId: it.id })),
        terms: [...(source.terms ?? [])],
      }
    : {
        ...partyFieldsFrom(null, settings),
        partySource: partySnapshot(null, settings),
        ownerId: user.id,
        quoteId: "", quoteNumber: "",
        items: [blankItem(settings.defaultGst)],
        terms: [...(settings.defaultTerms ?? DOMESTIC_TERMS)],
        referenceNo: "", enquiryRef: "", customerCode: "",
        paymentTerms: "As specified", deliveryTerms: "As specified",
        roundOff: true,
      };

  return {
    id: uid(),
    objType: OBJ_TYPE.invoice,
    number: buildDocNumber(settings.invoicePrefix ?? DEFAULT_PREFIX.invoice, settings.invoiceSeq),
    /* The number above is a preview of what this document will get. The
       real one is allocated by the database when it is first saved — see
       src/data/docNumber.ts. Typing over it in the editor clears this
       flag, and a number somebody chose by hand is then left alone. */
    autoNumber: true,
    ...base,
    /* AFTER the spread, so it overrides whatever the source carried.
       A tax invoice does not inherit the quotation's terms: the first of
       those reads "Quotation is valid for 30 days from the date of issue",
       which is meaningless on an invoice and was printing on every one.
       What was actually agreed for this deal travels on the Payment Terms
       and Delivery Terms fields, which ARE carried across. */
    terms: forCompany(
      suggestTermsSet(
        (base as { billCountry?: string }).billCountry,
        "invoice",
      ).terms,
      settings.company?.name,
    ),
    ownerId: base.ownerId || user.id,
    subject: "Tax invoice for IT products and services",
    date: today,
    validUntil: addDays(today, dueDays),
    status: "Draft",
    revisionNo: 0,
    notes: "",
    paymentHistory: [],
    bankAccountId: source?.bankAccountId ?? "",
    ...authorFields(user),
    createdAt: Date.now(), updatedAt: Date.now(),
  } as SalesDocument;
}

/**
 * Duplicate a quotation: a fresh number, back to Draft, dates refreshed.
 *
 * Copying the number would produce two live documents claiming to be the
 * same one, and copying an Accepted status would claim the customer accepted
 * something they have never seen.
 */
/**
 * Copy a document as a fresh draft of the SAME KIND.
 *
 * It used to be quotation-only in everything but name: it stamped
 * OBJ_TYPE.quotation and drew its preview number from the quotation
 * prefix, whatever it was handed. That was survivable only because the
 * screen allocates the real number from its own series afterwards and the
 * table a document is written to is what decides its type on the next
 * read — so a duplicated purchase order corrected itself, having briefly
 * claimed to be a quotation.
 *
 * `of` makes that explicit rather than lucky, and is what lets the button
 * be offered on a proforma and a tax invoice, which never had it.
 */
export function duplicateQuotation(
  quote: SalesDocument,
  settings: DocSettings,
  today: string = TODAY(),
  of: DocType = "quotation",
): SalesDocument {
  const objType = of === "purchase_order" ? OBJ_TYPE.purchase_order
    : of === "invoice" ? OBJ_TYPE.invoice
    : of === "proforma" ? OBJ_TYPE.proforma
    : OBJ_TYPE.quotation;
  const [prefix, seq] = of === "purchase_order"
    ? [settings.purchaseOrderPrefix ?? DEFAULT_PREFIX.purchaseOrder, settings.purchaseOrderSeq]
    : of === "invoice" ? [settings.invoicePrefix ?? DEFAULT_PREFIX.invoice, settings.invoiceSeq]
    : of === "proforma" ? [settings.proformaPrefix ?? DEFAULT_PREFIX.proforma, settings.proformaSeq]
    : [settings.quotePrefix ?? DEFAULT_PREFIX.quotation, settings.quoteSeq];
  return {
    ...quote,
    id: uid(),
    objType,
    number: buildDocNumber(prefix, seq),
    /* The number above is a preview of what this document will get. The
       real one is allocated by the database when it is first saved — see
       src/data/docNumber.ts. Typing over it in the editor clears this
       flag, and a number somebody chose by hand is then left alone. */
    autoNumber: true,
    ...carryOver(quote),
    status: "Draft",
    revisionNo: 0,
    date: today,
    validUntil: addDays(today, settings.defaultValidityDays ?? DEFAULT_VALIDITY_DAYS),
    items: quote.items.map((it) => ({ ...it, id: uid(), sourceLineId: it.id })),
    terms: [...(quote.terms ?? [])],
    /* Deliveries do NOT come across. Duplicating a purchase order to re-order
       the same goods must not claim the new order has already arrived — and
       the line ids are fresh above, so the old receipt lines would dangle
       against items that no longer exist. */
    receipts: [],
    /* NOR DOES THE MONEY. Copying a tax invoice to bill the same customer
       again must not carry last month's receipts across and present itself
       as part paid, which would take it straight out of the receivables
       it belongs in. */
    paymentHistory: [],
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/** A quotation past its validity reads as Expired without being rewritten —
 *  the stored status is what the salesperson set, this is what is true. */
export function effectiveStatus(doc: Pick<SalesDocument, "status" | "validUntil">, today: string = TODAY()): string {
  if (doc.status === "Sent" && doc.validUntil && doc.validUntil < today) return "Expired";
  return doc.status;
}
