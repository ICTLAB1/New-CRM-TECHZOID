import { amountInWordsForCurrency } from "../words/amountInWords";
import { fmtCurrencyPdf } from "../currency/format";
import { taxTypeLabel } from "../tax/types";
import { nilTaxRow } from "../tax/exportTax";
import type { DocumentTotals } from "../tax/types";
import { stateNameForCode, STATES } from "../geo/states";
import { invoiceTaxLabel } from "../geo/taxId";
import { partitionClauses } from "./clauses";
import { forCompany } from "./terms";
import { SCAN_CAPTION, scanPayload } from "./scanCode";
import { buildItemColumns, type ItemColumn } from "./columns";
import { DEFAULT_LABELS, isOn, type DocTemplate, type SectionKey } from "./template";
import { DEFAULT_CERTIFICATIONS } from "./brandDefaults";
import { FINAL_HEADING, FINAL_TITLE, finalOfferNote, isFinalOffer } from "./finalOffer";
import { COMPANY_STAMP } from "../../assets/companyStamp";
import { armFor } from "../company/arms";
import { approvalStamp, approvalWatermark, type ApprovalFacts } from "../purchasing/poApproval";
import { microsoftPriceClause, microsoftPriceNotice } from "./priceNotice";
import { PRODUCT_DETAILS_HEADING, productDetailLines } from "./productDetails";

export type DocType = "quotation" | "proforma" | "purchase_order" | "invoice";

/** A label/value pair, as printed with a colon between. */
export type Pair = readonly [label: string, value: string];

export interface PartyModel {
  heading: string;
  name: string;
  lines: string[];
  rows: Pair[];
}

export interface TotalRow {
  label: string;
  /** Already formatted for display, in the document's currency. */
  value: string;
}

export interface LogoCell {
  type: "image" | "years";
  src?: string;
  /** Natural width in mm, already fitted to the 26×13 box. */
  w: number;
  h: number;
  years?: string;
}

/** One cell of the four-across reference strip under the party grid. */
export interface RefCell { label: string; value: string }

/** A slot in one of the footer strips.
 *
 *  `src` is present only when an approved asset is configured; otherwise the
 *  renderer prints `text`, and never fabricates a badge.
 *
 *  `certNo` is the certificate/licence number under a certification's name —
 *  left blank when none is configured rather than invented, same as every
 *  other supplied-or-omitted asset in this model. */
export interface LogoSlot {
  text: string;
  src?: string | null;
  caption?: string;
  certNo?: string;
  /** Natural pixel size, so the renderer can preserve the aspect ratio. */
  w?: number;
  h?: number;
}

export interface DocumentModel {
  docType: DocType;
  isProforma: boolean;
  /** Which kind this is. Carried on the model rather than re-derived from
   *  the title, so a renderer or a filename never has to string-match a
   *  heading that exists to be read by a person. */
  isPurchaseOrder: boolean;
  isInvoice: boolean;

  /**
   * WHETHER THIS PURCHASE ORDER HAS BEEN AUTHORISED, and by whom.
   *
   * On the model so the PDF, the preview and the screen say one thing.
   * The facts come from real columns on the row — a browser is granted
   * no privilege to write them, see 077 — so this is the document
   * reporting the database's answer, not its own.
   *
   * `watermark` is set on anything not yet approved and null once it is;
   * `stamp` is the block printed under the signature, and is null unless
   * the record can name who approved it and when. Both are null on every
   * other kind of document: only a purchase order commits the company to
   * pay somebody.
   */
  approval: {
    watermark: string | null;
    stamp: { by: string; when: string } | null;
  };
  /** Our best and final price — the "no regret price". Carried here so the
   *  renderer and the email read one answer, rather than each deciding for
   *  itself whether a title that says FINAL means anything. */
  finalOffer: boolean;
  currency: string;
  taxType: string;
  number: string;
  title: string;
  /** Sections to draw, in order, already filtered by visibility. */
  sectionOrder: SectionKey[];
  accentColor: string;

  header: {
    companyName: string;
    /**
     * Whether this document may use the supplied masthead and footer
     * artwork.
     *
     * THE ARTWORK DEPICTS ONE LEGAL PERSON. It has that company's name,
     * its ISO certifications and both its office addresses baked into
     * the pixels, where Settings cannot reach. The renderer used to
     * decide by testing whether the company name began with "techzoid",
     * which is true of TECHZOID TECHNOLOGIES - F.Z.E as well — so the
     * UAE company's quotations came out under the Indian company's
     * masthead, carrying the Indian company's name in artwork no
     * setting could correct.
     *
     * Sharing a brand is not being the same company. This is false for
     * any arm other than the default one, which drops it to the typeset
     * header — plainer, and correct.
     */
    suppliedArtwork: boolean;
    /**
     * Draw the banded design as TYPE instead of as artwork.
     *
     * The supplied masthead and footer are PNGs with the Indian
     * company's name, its ISO marks and BOTH office addresses printed
     * into them — Settings cannot reach inside a PNG. Under the F.Z.E
     * name they would contradict every word of the letterhead, so the
     * UAE arm gets the same LAYOUT drawn from its own details rather
     * than the same PICTURE.
     */
    typesetBands: boolean;
    /** The uploaded company logo, or null to print the wordmark instead.
     *  On the MODEL rather than passed to each renderer separately, because
     *  the preview and the PDF disagreeing about the company's own logo is
     *  exactly the drift this architecture exists to prevent — the preview
     *  used to hardcode "TECHZOID" while the PDF drew whatever it was given. */
    logo: { src: string; w: number; h: number } | null;
    /** The company's own strapline, or EMPTY when it has not written one.
     *  Never a default: this comment used to name one company's wording as
     *  if it were the field's value, which is exactly what the code was
     *  doing underneath — see where this is built. */
    tagline: string;
    /** Each element is one printed line: street, then city/state/pincode,
     *  then country. */
    addressLines: string[];
    /** Phone, email and website, already joined into the single line the
     *  design shows — "+91 ... · sales@... · https://...". */
    contactLine: string;
    /** "GSTIN ...", "PAN ...", "CIN ..." — already labelled, printed on one
     *  line under the address. */
    registration: string[];
    uaeOffice: { addressLine: string; regParts: string[] } | null;
    /** Date / Valid Until / Revision / Currency, beside the title block. */
    meta: Pair[];
  };

  /**
   * WHO THE CUSTOMER DEALS WITH, AND HOW TO REACH THEM.
   *
   * The person who raised it, with their own line and address — not the
   * authorised signatory below the stamp, who signs for the company and is
   * often somebody else entirely. A customer with a question about a price
   * should not have to work out which of the two names to ring.
   *
   * Null when the document names nobody. The details grid still carries
   * "Sales Executive", so nothing is lost on an older document raised
   * before contact details were kept.
   */
  agent: {
    /** "Your contact for this quotation" — names the document, because a
     *  proforma and an invoice are not quotations. */
    heading: string;
    name: string;
    designation: string;
    phone: string;
    email: string;
  } | null;

  /** Left column of the details grid: quotation no, date, valid until,
   *  customer id, sales executive, enquiry reference. */
  details: Pair[];

  /**
   * The heading over that column.
   *
   * ON THE MODEL, not worked out inside each renderer. Both of them had
   * their own copy of the same conditional and neither had a branch for a
   * tax invoice, so an invoice printed "QUOTATION DETAILS" over its own
   * invoice number — in the PDF a customer receives and in the preview
   * beside the editor, identically wrong in both places. Derived once
   * here, where the rows underneath it are built, so the heading and the
   * rows cannot disagree about what this document is.
   */
  detailsHeading: string;

  /** Bill To and Ship To. The design shows exactly these two, boxed. */
  parties: PartyModel[];
  /** Printed at the foot of a purchase order: where to invoice, and where
   *  to deliver. Empty on everything else. */
  footerAddresses: PartyModel[];

  /** Customer Reference | Enquiry Reference | Payment Terms | Delivery Terms */
  references: RefCell[];

  intro: { salutation: string | null; body: string | null; subject: string | null };

  items: { columns: ItemColumn[]; rowCount: number };

  money: {
    rows: TotalRow[];
    grandLabel: string;
    grandValue: string;
    advance: TotalRow | null;
    amountInWords: string | null;
    terms: string[];
    bank: { heading: string; rows: Pair[]; upiQr: string | null } | null;
    /**
     * WHERE THE BANK BLOCK GOES, decided once, here.
     *
     * False: it sits in the money block's left column, which is free
     * because the terms are not there — a proforma's are under the
     * totals, a quotation's are on its own annexure page.
     * True: the column is taken by the terms, so it prints below.
     *
     * This is in the model because both renderers used to work it out
     * for themselves from different conditions, and drifted: the PDF
     * printed it once and the on-screen preview printed it twice on
     * every quotation, which is what a customer's preview showed.
     */
    bankBelow: boolean;
  };

  /**
   * A QUOTATION'S OWN LAST PAGE: the terms in full, and the box the
   * customer signs to accept them.
   *
   * Why a page and not a column. A quotation is an offer; a signature on
   * it is what turns it into a contract, and the terms it incorporates
   * have to be legible and complete beside that signature — not set at
   * 6.2pt beside a totals box, wrapping wherever the items table left
   * room. The acceptance block repeats the number, the date and the amount
   * so the sheet means something on its own: signed pages get detached,
   * scanned and emailed back by themselves.
   *
   * A PURCHASE ORDER USES THE SAME SHEET, for a different reason: its
   * twenty-five clauses in the money column pushed the summary, the
   * addresses and the signatures onto a second and third page, and the
   * order itself has to be the one page a supplier works from. It gets the
   * annexure without the acceptance block — the supplier acknowledges the
   * order in the box on the order.
   *
   * Null on a proforma and an invoice: those are demands for payment, not
   * offers to be countersigned, and their terms stay in the column.
   */
  termsPage: {
    title: string;
    /** The company whose terms these are, under the title. */
    issuer: string;
    /** "Annexure to Quotation No. … dated …" */
    subtitle: string;
    /** The numbered terms. */
    clauses: string[];
    /** Statements ABOUT the terms, printed after them and never numbered
     *  — see partitionClauses in clauses.ts. */
    notes: string[];
    /** Null on a purchase order: the supplier acknowledges it in the box on
     *  the order itself, so a second signature panel on the annexure would
     *  be asking for the same signature twice. */
    acceptance: {
      heading: string;
      /** The sentence above the signatures, naming what is accepted. */
      statement: string;
      /** Left column: the customer. Right column: us. */
      customerName: string;
      companyName: string;
      /** Blank rules under each signature. */
      fields: string[];
      sealLabel: string;
    } | null;
    /** The line that stops a detached page being read as something else. */
    footNote: string;
  } | null;

  /**
   * The square printed near the signature, so a document on paper can be
   * found again by scanning it. Null when there is no number to encode or
   * the section is switched off.
   *
   * The PAYLOAD is here, not the grid of modules: both renderers build the
   * grid from it with the same function, and a model carrying a few
   * hundred booleans per document would be a model nobody can read in a
   * failing test.
   */
  scan: { payload: string; caption: string } | null;

  /** Blocks printed under the money block: a heading and its lines. A
   *  proforma carries its payment instructions and its terms here, because
   *  its terms column is given over to the bank details. Empty on every
   *  other document, which prints terms in that column instead. */
  notes: Array<{
    heading: string;
    lines: string[];
    /** False for a block that is not a list of terms — a note printed
     *  after them, which must not be numbered among them. */
    numbered?: boolean;
  }>;

  /** HSN/SAC summary table. Every column after "HSN / SAC" is already
   *  formatted for display; `columns` names them so a renderer draws
   *  whatever is there without knowing CGST/SGST from IGST itself. Null when
   *  there is nothing to group — no GST, or no line carries an HSN/SAC. */
  hsnSummary: { columns: string[]; rows: string[][]; totalRow: string[] } | null;

  signature: {
    forLine: string;
    signatoryName: string;
    signatoryDesignation: string;
    /** The company's round stamp, over the signature band. On the model
     *  rather than passed to each renderer, for the reason the logo is:
     *  the preview and the PDF disagreeing about the company's own seal is
     *  not a thing anybody should have to notice. */
    stamp: { src: string; w: number; h: number } | null;
    acceptance: { heading: string; fields: string[]; sealLabel: string } | null;
    weAccept: { label: string; methods: string[] } | null;
  };

  /** The three strips above the footer. Each renders from configured assets
   *  and falls back to text; nothing here is ever fabricated. */
  strips: {
    designations: LogoSlot[];
    partners: LogoSlot[];
    certifications: LogoSlot[];
  };

  /** Company details now live in the header banner, not repeated down here —
   *  the design keeps the footer to the closing line and page number. */
  footer: {
    closing: string;
  };
}

/* v1 treated a phone field holding only punctuation or a stray "-" as absent,
   rather than printing a dash where a number should be. */
export function hasRealPhone(v: unknown): boolean {
  const s = String(v ?? "").trim();
  if (!s) return false;
  return /[0-9]/.test(s);
}

/**
 * The three strip headings, in one place because BOTH renderers print them
 * and a title that drifts between the PDF and the preview is a difference
 * the customer sees and nobody notices.
 *
 * "AUTHORISED PARTNER" and "PRODUCTS WE SUPPLY" say different things on
 * purpose. Microsoft Solutions Partner and Adobe Certified Reseller are
 * accreditations this company holds and is licensed to display; Cisco, HP
 * and Acer are brands it sells. Both headings previously read "technology
 * partner", which flattened the two — and claiming a partner relationship
 * that has not been granted is a false statement on a document that binds.
 */
export const STRIP_TITLES = {
  designations: "AUTHORISED PARTNER",
  partners: "PRODUCTS WE SUPPLY",
  certifications: "CERTIFIED MANAGEMENT SYSTEMS",
} as const;

export type StripKey = keyof typeof STRIP_TITLES;

export interface BuildModelInput {
  doc: Record<string, any>;
  settings: Record<string, any>;
  totals: DocumentTotals;
  docType: DocType;
  template: DocTemplate;
  bankAccount?: Record<string, any> | null;
  /** Natural dimensions of each partner logo, in the same order. */
  logoDims?: ({ w: number; h: number } | null)[];
}

const fmtDate = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** Fit a natural size inside a box, preserving aspect ratio. */
export function fitBox(dims: { w: number; h: number } | null, maxW: number, maxH: number): { w: number; h: number } {
  if (!dims || !dims.w || !dims.h) return { w: maxW, h: maxH };
  const scale = Math.min(maxW / dims.w, maxH / dims.h);
  return { w: dims.w * scale, h: dims.h * scale };
}

/**
 * Build the one description of what this document says.
 *
 * The PDF renderer and the on-screen preview both consume this. Anything that
 * decides CONTENT — which rows, which labels, which figures, in what order —
 * belongs here. Only geometry and drawing primitives belong in a renderer.
 */
/** The same account, written two ways. Banks print an IBAN in groups of
 *  four and people copy it with or without them, so the spaces and the case
 *  are not a difference. */
const sameNumber = (a: unknown, b: unknown): boolean => {
  const norm = (v: unknown) => String(v ?? "").replace(/\s+/g, "").toUpperCase();
  const left = norm(a);
  return !!left && left === norm(b);
};

/**
 * A percentage as a reader would write it: "10", not "10.00" or "10.5000".
 *
 * The figure is printed beside the money it produced, so it has to be the
 * number that was agreed. Trailing zeros make a round percentage look like
 * a calculated one, and a stored "10.00" is the same ten per cent somebody
 * typed. Anything that is not a finite number prints nothing at all rather
 * than "NaN%" on a document a customer reads.
 */
export function pctLabel(raw: unknown): string {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return "";
  /* Two decimals is the most a discount is ever negotiated to, and
     parseFloat drops the zeros that rounding leaves behind. */
  return String(parseFloat(n.toFixed(2)));
}

export function buildDocumentModel(input: BuildModelInput): DocumentModel {
  const { doc, settings: s, totals: t, docType, template: dt } = input;
  const isProforma = docType === "proforma";
  /* A purchase order faces the other way: the company is the buyer, the
     counterparty is a supplier, and the Bill To box is the company's own. */
  const isPurchaseOrder = docType === "purchase_order";
  /* A tax invoice asks for money: its second date is a payment due date,
     not a validity window, and the bank details are the point of it. */
  const isInvoice = docType === "invoice";
  /* Our best and final price. A quotation only — see finalOffer.ts. */
  const finalOffer = isFinalOffer(doc, docType);
  const L = dt.labels;
  const SEC = dt.sections;
  const c = s.company ?? {};
  /* ── WHICH COMPANY IS SELLING ────────────────────────────────────
  
     A quotation to a Dubai customer carried TechZoid Technologies
     Private Limited, because this read settings.company and there is
     only one of those. The branch rule routed the mailbox correctly all
     along; nothing had ever chosen the IDENTITY.
  
     TechZoid Technologies - F.Z.E is a separate legal person, so when
     it is the seller it REPLACES the Indian company here rather than
     appearing alongside it. See domain/company/arms.ts. */
  const arm = armFor(doc.billCountry || "", (s as Record<string, any>).uaeArm ?? null);
  const currency = doc.currency || "INR";
  const taxType = doc.taxType || "gst";
  const bank = input.bankAccount ?? {};

  /* ---- header ---- */
  const addressBlock = String(c.address ?? "").split("\n").map((l: string) => l.trim()).filter(Boolean);
  const cityLine = [c.city, [c.state, c.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const headerAddressLines = (arm
    ? arm.addressLines
    : [...addressBlock, cityLine, c.country || "India"]).filter(Boolean) as string[];

  /* The arm's own number, and its own address if it has one — falling
     back to the group's email and site, which are shared. A UAE document
     showing an Indian landline is the same fault in miniature. */
  const contactLine = (arm
    ? [hasRealPhone(arm.phone) ? arm.phone : null, arm.email || c.email, arm.website || c.website]
    : [hasRealPhone(c.phone) ? c.phone : null, c.email, c.website]
  ).filter(Boolean).join(" · ");

  /* GSTIN, PAN and CIN belong to the Indian company and to no other.
     Printing them under a UAE company's name would state a registration
     that company does not hold. */
  const registration = (arm ? arm.registration : [
    c.gstin && "GSTIN " + c.gstin,
    c.pan && "PAN " + c.pan,
    c.cin && "CIN " + c.cin,
  ]).filter(Boolean) as string[];

  const uae = s.uaeOffice ?? {};
  /* "We also have an office in the UAE" is a line the INDIAN company
     says. On the UAE company's own letterhead its address is already
     the header, and repeating it below as a foreign branch reads as a
     different company again. */
  const uaeOffice =
    !arm && isOn(SEC.uaeOffice) && (uae.address || uae.phone)
      ? {
          addressLine: [uae.address, hasRealPhone(uae.phone) ? uae.phone : null].filter(Boolean).join(" · "),
          regParts: [
            uae.businessLicense && "Business License " + uae.businessLicense,
            uae.taxRegistrationNumber && "Tax Registration Number " + uae.taxRegistrationNumber,
          ].filter(Boolean) as string[],
        }
      : null;

  const details: Pair[] = isPurchaseOrder
    ? [
        ["PO No.", doc.number],
        ["PO Date", fmtDate(doc.date)],
        /* Not a validity date on a purchase order: it is the date the goods
           are required by, and what the delay clauses are measured against. */
        ["Required By", fmtDate(doc.validUntil)],
        ["Supplier Ref.", doc.referenceNo || "—"],
        ["Raised By", doc.preparedBy || "—"],
      ]
    : isInvoice
    ? [
        ["Invoice No.", doc.number],
        ["Invoice Date", fmtDate(doc.date)],
        ["Payment Due", fmtDate(doc.validUntil)],
        ["Customer ID", doc.customerCode || "—"],
        ["Sales Executive", doc.preparedBy || "—"],
        ["Against", doc.quoteNumber || "—"],
      ]
    : isProforma
    ? [
        /* NOT "Invoice No." A proforma is not an invoice: it is a request
           for payment before supply, it carries no tax credit, and this
           document's own closing line says "This is a Proforma Invoice and
           not a Tax Invoice." Labelling its number "Invoice No." invited
           the customer's accounts team to book it as one — and it was the
           CRM saying it, in the PDF they receive. */
        ["Proforma No.", doc.number],
        ["Proforma Date", fmtDate(doc.date)],
        ["Valid Until", fmtDate(doc.validUntil)],
        ["Customer ID", doc.customerCode || "—"],
        ["Sales Executive", doc.preparedBy || "—"],
        ["Reference Quotation", doc.quoteNumber || "—"],
      ]
    : [
        ["Quotation No.", doc.number],
        ["Quotation Date", fmtDate(doc.date)],
        ["Valid Until", fmtDate(doc.validUntil)],
        /* A customer-facing code, never the database id — sequential or
           guessable identifiers must not leave the system. */
        ["Customer ID", doc.customerCode || "—"],
        ["Sales Executive", doc.preparedBy || "—"],
        ["Enquiry Reference", doc.enquiryRef || "—"],
      ];

  /**
   * The agent block.
   *
   * THE COMPANY'S OWN LINE IS THE FALLBACK, and that is not a fudge: when
   * a salesperson has no mobile of their own recorded, the company number
   * IS how a customer reaches them, and it is already printed twice on
   * this page. The alternative is a contact block with a name and no way
   * to use it. Same rule as the email signature — see
   * domain/outreach/signature.ts, which has had it longer.
   *
   * NOT ON A PURCHASE ORDER. That goes to a supplier, the person named on
   * it is buying rather than selling, and the supplier already has their
   * own contact in the vendor record.
   */
  const agentName = String(doc.preparedBy ?? "").trim();
  const agent = agentName && !isPurchaseOrder
    ? {
        heading: `Your contact for this ${
          isInvoice ? "invoice" : isProforma ? "proforma invoice" : "quotation"}`,
        name: agentName,
        designation: String(doc.preparedByDesignation ?? "").trim(),
        phone: String(doc.preparedByPhone ?? "").trim() || (hasRealPhone(c.phone) ? String(c.phone) : ""),
        email: String(doc.preparedByEmail ?? "").trim() || String(c.email ?? "").trim(),
      }
    : null;

  /* ── IS IT A TAX INVOICE, OR JUST AN INVOICE? ────────────────────
  
     "Tax Invoice" is not a style of wording, it is a document a
     tax-registered supplier issues, and in the UAE it must carry the
     supplier's TRN. The F.Z.E's tax kind is "none" until somebody
     confirms a VAT registration exists and enters its TRN, so today its
     invoice charged nothing, printed no TRN, showed "Tax  Nil" in the
     summary — and called itself a TAX INVOICE across the top.
  
     To a customer's accounts department that heading means VAT they can
     reclaim. There is none to reclaim, the document cannot support a
     claim, and the claim is theirs to answer for. So the heading
     follows the registration: a tax invoice when the issuer is
     registered to charge tax, a plain invoice when it is not.
  
     ONLY FOR AN ARM. The Indian company is GST-registered and its
     documents are unchanged; this is not a licence for a misconfigured
     tenant to retitle its invoices. */
  const chargesTax = !arm || arm.tax.kind !== "none";
  const invoiceWord = chargesTax ? "TAX INVOICE" : "INVOICE";

  const detailsHeading = isPurchaseOrder ? "PURCHASE ORDER DETAILS"
    : isInvoice ? invoiceWord + " DETAILS"
    : isProforma ? "PROFORMA INVOICE DETAILS"
    : "QUOTATION DETAILS";

  const references: RefCell[] = [
    { label: isPurchaseOrder ? "Supplier Reference" : "Customer Reference", value: doc.referenceNo || "—" },
    { label: "Enquiry Reference", value: doc.enquiryRef || "—" },
    { label: "Payment Terms", value: doc.paymentTerms || "As specified" },
    { label: "Delivery Terms", value: doc.deliveryTerms || "As specified" },
  ];

  /* Beside the title: date, validity, revision, currency. Nothing more — the
     details column directly below already carries the number, customer id,
     sales executive and references, and printing them twice cost 20mm of
     page. */
  const meta: Pair[] = [
    ["Date", fmtDate(doc.date)],
    [isPurchaseOrder ? "Required By" : isInvoice ? "Payment Due" : "Valid Until", fmtDate(doc.validUntil)],
    ["Revision", String(doc.revisionNo ?? 0)],
    ["Currency", currency],
  ];

  /* ---- parties ---- */
  const stateCode = STATES.find(([n]) => n === doc.billState)?.[1];
  const isGst = taxType === "gst";
  const billCountry = doc.billCountry || "India";
  const placeOfSupply = (state: string | undefined): string | null =>
    isGst ? (state || "") + (stateCode ? " (" + stateCode + ")" : "") : null;

  /* The design's boxes are deliberately short. The state and place of supply
     are already on the address lines, and repeating them squeezes the box
     without telling the reader anything new. */
  const partyRows = (p: Record<string, any>, kind: "bill" | "ship"): Pair[] =>
    (kind === "bill"
      /* THE ROW IS NAMED BY THE BUYER'S COUNTRY, not by the field it came
         out of. `gstin` is the document's legacy name for "the buyer's
         tax number"; a customer in Dubai holds a TRN and one in Berlin a
         VAT number, and printing either under the word GSTIN states a
         registration that company does not hold. */
      ? ([[invoiceTaxLabel(p.country), p.gstin], ["Contact", p.contact], ["Email", p.email], ["Phone", p.phone]] as [string, unknown][])
      : ([["Contact", p.contact], ["Phone", p.phone]] as [string, unknown][]))
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => [k, String(v)] as Pair);

  const addressLines = (address: unknown, state: unknown, country: string): string[] => {
    const block = String(address ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    /* Only add the state when the address does not already name it — the
       reference shows "Uttar Pradesh - 201309" then "India", not the state
       twice. */
    const hasState = !!state && block.some((l) => l.toLowerCase().includes(String(state).toLowerCase()));
    return [...block, ...(!hasState && state ? [String(state)] : []), country].filter(Boolean);
  };

  const billParty = {
    name: doc.billName,
    lines: addressLines(doc.billAddress, doc.billState, billCountry),
    gstin: doc.billGstin, pan: doc.billPan, contact: doc.billContact,
    phone: doc.billPhone, email: doc.billEmail, state: doc.billState,
    country: billCountry,
    pos: placeOfSupply(doc.billState),
  };
  const shipSame = doc.shipSameAsBilling !== false;
  const shipCountry = doc.shipCountry || billCountry;
  const shipParty = shipSame
    ? billParty
    : {
        name: doc.shipName || doc.billName,
        lines: addressLines(doc.shipAddress || doc.billAddress, doc.shipState || doc.billState, shipCountry),
        gstin: doc.shipGstin || doc.billGstin,
        pan: doc.shipPan || doc.billPan,
        contact: doc.shipContact || doc.billContact,
        phone: doc.shipPhone || doc.billPhone,
        email: doc.shipEmail || doc.billEmail,
        state: doc.shipState || doc.billState,
        country: shipCountry,
        pos: placeOfSupply(doc.shipState || doc.billState),
      };

  const toParty = (heading: string, p: typeof billParty, kind: "bill" | "ship"): PartyModel => ({
    heading,
    name: p.name || "—",
    lines: p.lines,
    rows: partyRows(p, kind),
  });

  /* A PURCHASE ORDER'S PARTY ROW CARRIES ONE BOX: THE SUPPLIER.
     Bill To and Ship To were up there too, which put three boxes across
     the top of the page to say what one of them says — Bill To being
     this company, repeating the name, address and GSTIN already printed
     on the letterhead directly above it.
     THEY ARE NOT GONE, THEY HAVE MOVED. A supplier still has to know
     where to invoice and where to deliver, so both print at the foot of
     the order as "Registered Bill Address" and "Delivery Address", which
     is where the trade puts them. See `footerAddresses` below. */
  const vendorParty = {
    name: doc.vendorName,
    lines: addressLines(doc.vendorAddress, doc.vendorState, doc.vendorCountry || "India"),
    gstin: doc.vendorGstin, pan: "", contact: doc.vendorContact,
    phone: doc.vendorPhone, email: doc.vendorEmail, state: doc.vendorState,
    pos: placeOfSupply(doc.vendorState),
  };

  /* The design carries two party boxes on a quotation, not three: Bill To
     and Ship To. v1's separate "Quoted To" column repeated the billing
     party verbatim. */
  const parties: PartyModel[] = isPurchaseOrder
    ? [toParty("SUPPLIER", vendorParty as typeof billParty, "bill")]
    : [
        toParty("BILL TO", billParty, "bill"),
        toParty("SHIP TO", shipParty, "ship"),
      ];

  /* WHERE TO INVOICE AND WHERE TO DELIVER, at the foot of a purchase
     order rather than across the top of it.
     Both are needed: a supplier cannot raise an invoice without the
     first or dispatch without the second, and on a drop-ship they are
     different companies in different states. What changed is only where
     they sit — out of the headline row, which belongs to the one party
     the reader does not already know, and down with the terms and the
     signature where a supplier's own eye goes for them. */
  const footerAddresses: PartyModel[] = isPurchaseOrder
    ? [
        toParty("Registered Bill Address", {
          name: c.name ?? "",
          lines: headerAddressLines,
          gstin: c.gstin, pan: c.pan, contact: s.signatoryName, phone: c.phone,
          email: c.email, state: c.state, pos: null,
        } as typeof billParty, "bill"),
        toParty("Delivery Address", (doc.shipSameAsBilling === false
          ? shipParty
          : {
            name: c.name ?? "",
            lines: headerAddressLines,
            gstin: c.gstin, pan: c.pan, contact: s.signatoryName, phone: c.phone,
            email: c.email, state: c.state, pos: null,
          }) as typeof billParty, "ship"),
      ]
    : [];

  /* ---- money ---- */
  const gstPct = t.rows.length ? Number(t.rows[0]?.gst ?? 18) : 18;
  const money = (v: number): string => fmtCurrencyPdf(v, currency);

  const taxRows: TotalRow[] =
    taxType === "gst"
      ? t.intra
        ? [
            { label: "CGST @ " + gstPct / 2 + "%", value: money(t.cgst) },
            { label: "SGST @ " + gstPct / 2 + "%", value: money(t.sgst) },
          ]
        : [{ label: "IGST @ " + gstPct + "%", value: money(t.igst) }]
      : taxType === "none"
        /* NOT an empty list. A document with no tax used to print no tax
           row at all, so Taxable Value sat next to Grand Total and a reader
           could not tell nil-on-purpose from forgotten. `nilTaxRow` says
           which, and only calls it an export when the country agrees. */
        /* AN ARM IS NOT EXPORTING FROM INDIA. "GST (zero-rated
           export)" describes a shipment leaving India under Indian GST
           law. On a document the Ajman company issues to a Dubai
           customer nothing leaves India and no GST is in play at all,
           so naming the Indian tax there is simply a false statement
           about which tax regime the sale sits under. The arm's own
           tax label is used, or a plain "Nil" when it has none. */
        ? [arm
          ? { label: arm.tax.label || "Tax", value: "Nil" }
          : nilTaxRow(billCountry)]
        : [{ label: taxTypeLabel(taxType) + " @ " + gstPct + "%", value: money(t.taxTotal) }];

  /* ---- the discount rows ----
     A document-wide discount gets its OWN row rather than being folded into
     the existing one. The figure a customer agreed to is "ten per cent off
     the total", and a summary that silently adds it to the per-line
     discounts shows them one number they never discussed and cannot check
     against anything.

     THE FIRST ROW IS RENAMED ONLY WHEN THERE IS A SECOND. On its own,
     "Total Discount" is what every document has printed and is what the
     line discounts are; beside a second discount row the same words would
     claim to be the total of both. Documents without an overall discount
     are byte-for-byte what they were. */
  const overallPct = t.overallDiscount > 0 && doc.overallDiscType === "percent"
    ? pctLabel(doc.overallDisc)
    : "";

  const totalRows: TotalRow[] = [
    { label: "Subtotal", value: money(t.gross) },
    { label: t.overallDiscount > 0 ? "Line Discount" : "Total Discount", value: money(t.overallDiscount > 0 ? t.lineDiscount : t.discount) },
    ...(t.overallDiscount > 0
      ? [{ label: "Discount on Total" + (overallPct ? " (" + overallPct + "%)" : ""), value: money(t.overallDiscount) }]
      : []),
    { label: "Taxable Value", value: money(t.taxable) },
    ...taxRows,
    ...(doc.roundOff ? [{ label: "Round Off", value: money(t.roundDiff) }] : []),
  ];

  /* ---- HSN/SAC summary ----
     Every figure here is read from t.hsnGroups / t.taxable / t.taxTotal —
     already-computed, already-rounded totals — never re-derived. The per-row
     CGST/SGST split below is the same halving computeDocument() already does
     for t.cgst/t.sgst, just applied per group instead of once. */
  const hsnSummary =
    taxType === "gst" && t.hsnGroups.length
      ? {
          columns: ["HSN / SAC", "Taxable Value", "Rate", ...(t.intra ? ["CGST", "SGST"] : ["IGST"]), "Total Tax"],
          rows: t.hsnGroups.map((g) => [
            g.hsn,
            money(g.taxable),
            g.rate + "%",
            ...(t.intra ? [money(g.tax / 2), money(g.tax / 2)] : [money(g.tax)]),
            money(g.tax),
          ]),
          totalRow: [
            "Total",
            money(t.taxable),
            "",
            ...(t.intra ? [money(t.cgst), money(t.sgst)] : [money(t.igst)]),
            money(t.taxTotal),
          ],
        }
      : null;

  /* A saved label reading "Grand Total (INR)" is stale the moment the document
     is quoted in another currency — fall back to the live currency. */
  const staleInrLabel = !!L.grandTotalLabel && L.grandTotalLabel.includes("(INR)") && currency !== "INR";
  const grandLabel = L.grandTotalLabel && !staleInrLabel ? L.grandTotalLabel : "Grand Total (" + currency + ")";

  const advancePercent = Number(doc.advancePercent) || 0;
  const advance =
    isProforma && advancePercent > 0 && advancePercent < 100
      ? { label: "Advance (" + doc.advancePercent + "%)", value: money((t.grand * advancePercent) / 100) }
      : null;

  const bankRows: Pair[] = (
    [
      ["Bank Name", bank.name],
      /* WHOSE ACCOUNT IT IS. Falling back to the group's name put
         "TechZoid Technologies Private Limited" over an AED account on
         an F.Z.E quotation — a payment instruction naming a different
         company from the one invoicing, which is the one line on the
         page a bank actually checks. The account's own name still wins
         when it has been entered; the fallback now matches the issuer. */
      ["Account Name", bank.accountName || (arm ? arm.legalName : c.name)],
      /* NOT WHEN IT IS THE IBAN AGAIN. Until this document had an IBAN
         field, the only way to make a foreign account print was to type
         the IBAN into the account-number box — so accounts carrying it in
         both places exist, and a customer reading the same long string
         twice under two different headings reasonably wonders which one
         to pay. The IBAN wins, because that is what it is. */
      ["Account Number", sameNumber(bank.account, bank.iban) ? "" : bank.account],
      /* Outside India this IS the number the customer pays into, and it
         has to be labelled as an IBAN or the payer's bank reads it as
         something else. Printed only when the account has one. */
      ["IBAN", bank.iban],
      ["IFSC Code", bank.ifsc],
      ["SWIFT Code", bank.swift],
      ["Branch", bank.branch],
      ["Account Type", bank.accountType],
    ] as [string, unknown][]
  )
    .filter(([, v]) => v)
    .map(([k, v]) => [k, String(v)] as Pair);

  /* Bank details print on a quotation too, in their own block below the
     HSN/SAC summary — not only on a proforma, where they instead share the
     terms column since a proforma prints no terms. */
  /* Not on a purchase order. Bank details tell someone where to PAY US —
     on a document where we are the buyer, printing our own account is at
     best noise and at worst an invitation to misdirect a payment. The
     supplier's details go on their invoice, not on our order. */
  const bankBlock =
    !isPurchaseOrder && isOn(SEC.bankDetails) && (bank.name || bank.account || bank.iban)
      ? {
          heading:
            (L.bankHeading || "Bank Details").toUpperCase() +
            (bank.label && bank.label !== bank.name ? " — " + String(bank.label).toUpperCase() : ""),
          rows: bankRows,
          /* `|| null`, not `?? null`: an account whose QR has been removed
             holds an empty string, and "" is not nullish. The renderer
             treats both as absent, so the model should say so too rather
             than carry a string that means nothing. */
          upiQr: bank.upiQr || null,
        }
      : null;

  /*
   * THE SELLER'S NAME IS FILLED IN AT RENDER TIME TOO.
   *
   * It is substituted when the terms are first put on a document, which
   * is where it belongs — but one branch of that did not, and quotations
   * went out reading "{{company}} shall not be held liable" in clause 17.
   * Those documents are filed with the raw token in them, and reprinting
   * one has to print the name rather than the placeholder.
   *
   * Harmless where it has already been done: there is no token left to
   * replace, so this is a no-op on every document raised correctly.
   */
  const storedTerms = isOn(SEC.terms)
    ? forCompany((doc.terms || []).filter(Boolean).map(String), c.name)
    : [];

  /*
   * THE MICROSOFT PRICE REVISION, added to the terms rather than typed
   * into them.
   *
   * Not written into the stored terms of every document: it has a date
   * on it. Added here, it appears on the quotations and proformas it
   * applies to and disappears from them by itself once the new prices
   * are in force — nobody has to go back through a template to take a
   * December deadline out in February. See priceNotice.ts, which holds
   * the dates and the wording.
   *
   * Only a quotation and a proforma. A tax invoice is a record of a
   * supply that has already happened, and a purchase order is addressed
   * to a distributor who set the prices in the first place.
   */
  const priceClause = docType === "quotation" || isProforma
    /* t.rows, not doc.items: a ComputedRow extends LineItem and carries
       the same brand and description, and it is the list the item table
       itself was built from — so a line shown as Microsoft is a line the
       notice covers. */
    ? microsoftPriceClause(t.rows, String(doc.date ?? ""))
    : null;
  const allTerms = priceClause ? [...storedTerms, priceClause] : storedTerms;

  /* WHERE THE TERMS GO, by document.
     A quotation's go on their own last page, beside the acceptance block —
     see termsPage below. A proforma's go under the money block, because
     its column is given to the bank details. A purchase order's and a tax
     invoice's stay in the column, which is where they have always been and
     where there is room for them.
     Taking them out of a quotation's column is what frees it for the bank
     details; drawBankDetails stands down when the column has taken them,
     so they cannot print twice. */
  const isQuotation = docType === "quotation";
  /* A purchase order's twenty-five clauses joined this list, and 176mm of
     6.2pt column under the items table is what pushed the summary, the
     addresses and the signatures onto sheets two and three. They go on an
     annexure of their own now — see termsPage — so the order itself is the
     one page a supplier works from. */
  const terms = isProforma || isQuotation || isPurchaseOrder ? [] : allTerms;

  /* ---- notes and terms, below the money block (proforma only) ----
     TWO BLOCKS, NOT ONE. These used to be a single list with the terms
     appended to the payment instructions, and the whole thing was never
     rendered — the model built it, no renderer read it, and a proforma
     went out carrying neither its terms nor its payment instructions while
     every test passed, because every test asked the model.
     Separating them is also how a proforma should read: "Terms &
     Conditions" under its own heading, not as items 4 to 17 of a note
     about where to pay. */
  /* ---- the quotation's terms-and-acceptance page ---- */
  const docNo = String(doc.number ?? "");
  const issued = fmtDate(doc.date);
  const buyer = (doc.billName || "").trim();
  const splitTerms = partitionClauses(allTerms);
  const annexureTo = isPurchaseOrder ? "Purchase Order" : "Quotation";
  const termsPage: DocumentModel["termsPage"] = (isQuotation || isPurchaseOrder) && allTerms.length
    ? {
        title: (L.termsHeading || "Terms & Conditions").toUpperCase(),
        issuer: c.name || "",
        /* Named as an annexure, and carrying the number and date, so a page
           that arrives on its own can be matched to the offer it belongs
           to. */
        subtitle: `Annexure to ${annexureTo} No. ${docNo} dated ${issued}`,
        clauses: splitTerms.numbered,
        notes: splitTerms.notes,
        acceptance: isPurchaseOrder ? null : {
          heading: "ACCEPTANCE OF QUOTATION",
          /* The amount is named in figures AND words, as on the quotation
             itself: a signature against a figure alone is the easiest
             thing in the world to dispute. */
          statement:
            `${buyer ? buyer + ", having" : "Having"} read and understood the terms and conditions set out above, `
            + `we hereby accept Quotation No. ${docNo} dated ${issued} for a total consideration of `
            + `${money(t.grand)} (${amountInWordsForCurrency(t.grand, currency)}), `
            + "and confirm our order on the terms stated herein.",
          customerName: buyer || "the Customer",
          companyName: arm ? arm.legalName : (c.name || ""),
          fields: ["Name", "Designation", "Date"],
          sealLabel: L.sealLabel || "Company Seal",
        },
        footNote: isPurchaseOrder
          ? `This annexure forms an integral part of Purchase Order No. ${docNo} and is to be read together with it. `
            + "Commencement of supply, acknowledgement, or delivery against the order constitutes acceptance of these terms in full."
          : `This annexure forms an integral part of Quotation No. ${docNo} and is to be read together with it. `
            + "Acceptance may be signified by returning this page signed, or by issuing a purchase order referring to the quotation number above.",
      }
    : null;

  const noteBlocks: DocumentModel["notes"] = [];
  /* FIRST, and before anything conditional on the kind of document. A
     quotation sent as the final price says so on the page as well as in
     the title, because the title is read once and this is the sentence
     the buyer takes to their approver. */
  if (finalOffer) {
    noteBlocks.push({ heading: FINAL_HEADING, lines: finalOfferNote(doc), numbered: false });
  }

  /*
   * THE MICROSOFT PRICE REVISION, on the face of the document.
   *
   * The clause in the terms is the contractual half; this is the half a
   * customer actually reads. A deadline that only appears on the terms
   * annexure is a deadline somebody misses and then rings about in
   * January, and by then there is nothing to be done.
   *
   * Unnumbered, like the final-price note above it: it is a statement
   * about the prices in this document, not a condition of supply.
   */
  const priceNotice = docType === "quotation" || isProforma
    ? microsoftPriceNotice(t.rows, String(doc.date ?? ""))
    : null;
  if (priceNotice) {
    noteBlocks.push({ heading: priceNotice.heading, lines: priceNotice.lines, numbered: false });
  }

  /* ---- what each product actually is ----
     The paragraph that will not fit in the items table, printed across
     the full width where it takes five lines instead of twenty-four.
     Numbered to the table's Sr. No. See productDetails.ts for why it is
     not in the table at all. */
  const detailLines = productDetailLines(t.rows);
  if (detailLines.length) {
    noteBlocks.push({ heading: PRODUCT_DETAILS_HEADING, lines: detailLines, numbered: false });
  }
  if (isProforma) {
    if (isOn(SEC.notes)) {
      noteBlocks.push({
        heading: (L.notesHeading || "Notes").toUpperCase(),
        lines: [
          "Kindly make the payment as per the bank details mentioned.",
          "After payment, the invoice and licence details will be shared.",
          "This is a computer generated document and does not require a signature.",
        ],
      });
    }
    /* The same switch that governs terms everywhere else. A proforma's
       terms do not print in the money column — the bank details have it —
       so they print here, which is the only reason this block exists. */
    const proformaTerms = isOn(SEC.terms) ? (doc.terms || []).filter(Boolean).map(String) : [];
    if (proformaTerms.length) {
      /* Split the same way as the quotation's page. A note saying the GeM
         conditions prevail OVER these terms, numbered as the last of them,
         would be one of the things it overrides — and it would say so on a
         proforma while saying the opposite on the quotation that produced
         it. */
      const split = partitionClauses(proformaTerms);
      noteBlocks.push({
        heading: (L.termsHeading || "Terms & Conditions").toUpperCase(),
        lines: split.numbered,
      });
      if (split.notes.length) noteBlocks.push({ heading: "", lines: split.notes, numbered: false });
    }
  }

  /* ---- signature ---- */
  /* A purchase order ALWAYS carries an acknowledgement box, and it is the
     supplier's — they are the party being asked to accept. Labelling it
     "Customer Acceptance" asked the wrong person to sign, on a document
     they were never party to as a customer. It is not behind the
     customerAcceptance toggle either: that switch is about whether a
     CUSTOMER countersigns a quotation, which has nothing to do with a
     supplier acknowledging an order. */
  const showAcceptance = isPurchaseOrder || (!isProforma && !isInvoice && isOn(SEC.customerAcceptance));
  const signature: DocumentModel["signature"] = {
    /* WHO IS SIGNING. The render showed "For TechZoid Technologies
       Private Limited" at the foot of an F.Z.E quotation — the Indian
       company undertaking to supply on a document the Ajman company
       issued. Nothing in the tests had an opinion about it. */
    forLine: (L.forCompanyPrefix || "For") + " "
      + (arm ? arm.legalName : (c.name || "TechZoid Technologies Private Limited")),
    signatoryName: s.signatoryName || "",
    signatoryDesignation: s.signatoryDesignation || "",
    /* An uploaded stamp wins; otherwise the company's own, which ships
       with the app. Only ever a complete one: without its natural size a
       square seal is drawn as an oval, so a half-configured upload falls
       back rather than printing wrong. */
    /* THE ROUND SEAL IS THE INDIAN COMPANY'S, in artwork: it reads
       "TechZoid Technologies Private Limited" and "New Delhi - 110034,
       India" around its rim. Printed over an F.Z.E signature it is a
       different legal person's seal on this company's undertaking. No
       seal is drawn for an arm until one exists for it — a signature
       with no seal is ordinary; a signature under the wrong company's
       seal is not. */
    stamp: arm
      ? null
      : (c.stamp && c.stampW && c.stampH
        ? { src: String(c.stamp), w: Number(c.stampW), h: Number(c.stampH) }
        : COMPANY_STAMP),
    acceptance: showAcceptance
      ? isPurchaseOrder
        ? {
            heading: "Supplier Acknowledgement",
            fields: ["Name", "Designation", "Signature", "Date"],
            sealLabel: "Company Seal",
          }
        : { heading: L.acceptanceHeading || "Customer Acceptance", fields: ["Name", "Signature", "Date"], sealLabel: L.sealLabel || "Company Seal" }
      : null,
    weAccept:
      /* "We Accept UPI / NEFT" is how WE take money. Meaningless on an order
         where we are the one paying. */
      !showAcceptance && !isProforma && !isPurchaseOrder && (bank.name || bank.account || bank.iban)
        ? { label: (L.weAcceptLabel || "We Accept").toUpperCase(), methods: ["UPI", "NEFT / RTGS", "Bank Transfer"] }
        : null,
  };

  /* ---- strips + footer ---- */
  const toSlots = (list: unknown): LogoSlot[] =>
    (Array.isArray(list) ? list : [])
      .map((x) => {
        const item = x as Record<string, unknown>;
        const text = String(item["label"] ?? item["name"] ?? "").trim();
        const slot: LogoSlot = {
          text,
          src: (item["logo"] as string) ?? (item["data"] as string) ?? null,
          caption: (item["caption"] as string) ?? undefined,
          certNo: (item["certNo"] as string) || undefined,
          w: typeof item["w"] === "number" ? item["w"] : undefined,
          h: typeof item["h"] === "number" ? item["h"] : undefined,
        };
        return slot;
      })
      .filter((slot) => slot.text || slot.src);

  /**
   * Certification marks stored before the badge artwork existed carry a
   * label and no image. A workspace saved its `certLogos` the first time an
   * admin opened Settings, so every LIVE install has those text-only rows
   * and would never see the marks — the new defaults only reach a fresh
   * install.
   *
   * So a stored row with no artwork borrows it from the default of the same
   * name. Matching on the LABEL, not on position: an admin may have
   * reordered them or removed one, and lending the 27001 badge to whatever
   * happens to sit third would be worse than showing no badge at all.
   */
  const withDefaultMarks = (slots: LogoSlot[]): LogoSlot[] =>
    slots.map((slot) => {
      if (slot.src) return slot;
      const known = DEFAULT_CERTIFICATIONS.find((c) => c.label === slot.text);
      return known ? { ...slot, src: known.data, w: known.w, h: known.h } : slot;
    });

  const strips = {
    designations: toSlots(s.partnerDesignations),
    partners: toSlots(s.brandingLogos),
    certifications: withDefaultMarks(toSlots(s.certLogos)),
  };

  const footer = {
    closing: isPurchaseOrder
      /* A quotation thanks the reader for the opportunity. A purchase order
         is issued TO a supplier, so that line thanked them for the chance to
         quote us — on a document telling them what to deliver. */
      ? doc.footer || "This purchase order is subject to the terms and conditions stated herein."
      : isInvoice
        ? doc.footer || ("This is a computer generated "
          + (chargesTax ? "tax invoice" : "invoice")
          + ". Please quote the invoice number with your payment.")
        : isProforma
          /* Same reason as the invoice heading above: for an issuer
             that is not tax-registered there is no Tax Invoice to
             contrast this with, so the line names the document the
             customer is actually waiting for. */
          /* Same reason as the invoice heading above: for an issuer
             that is not tax-registered there is no Tax Invoice to
             contrast this with, so the line names the document the
             customer is actually waiting for.
          
             THE TEMPLATE DEFAULT IS NOT A CUSTOMISATION. It carries the
             same "not a Tax Invoice" wording, so reading it first — as
             the obvious `L.closingProforma || …` does — kept the wrong
             line on every UAE proforma while the invoice heading beside
             it had already been fixed. A value a tenant actually typed
             still wins; the shipped default does not. */
          ? (L.closingProforma !== DEFAULT_LABELS.closingProforma
            && L.closingProforma)
            || (chargesTax
              ? "This is a Proforma Invoice and not a Tax Invoice."
              : "This is a Proforma Invoice and not the final invoice.")
          : doc.footer || L.closingQuote || "Thank you for the opportunity to submit this quotation.",
  };

  return {
    docType,
    isProforma,
    isPurchaseOrder,
    approval: {
      watermark: approvalWatermark(doc as ApprovalFacts, docType === "purchase_order" ? "purchase_order" : docType),
      stamp: approvalStamp(doc as ApprovalFacts),
    },
    isInvoice,
    currency,
    taxType,
    number: doc.number,
    title: isPurchaseOrder ? "PURCHASE ORDER"
      : isInvoice ? invoiceWord
      : isProforma ? "PROFORMA INVOICE"
      : finalOffer ? FINAL_TITLE
      : "QUOTATION",
    finalOffer,
    agent,
    sectionOrder: dt.sectionOrder,
    accentColor: dt.accentColor,
    header: {
      companyName: arm ? arm.legalName : (c.name || ""),
      suppliedArtwork: !arm,
      /* Only an arm asks for them: every other tenant on this CRM has
         no artwork of its own and keeps the plain header it had. */
      typesetBands: !!arm,
      /* Only a logo with its natural size is usable: without both, a
         renderer cannot preserve the aspect ratio and would stretch it. */
      /* THE ARM'S MARK WINS OUTRIGHT, and does not fall back to the
         group's. settings.company.logo is the Indian wordmark — it reads
         "TECHNOLOGIES PRIVATE LIMITED" — and printing it above the words
         "TECHZOID TECHNOLOGIES - F.Z.E" names two different companies on
         one page. The text of that letterhead was corrected weeks ago
         and this was still wrong, because artwork is not proof-read the
         way a line of type is. */
      logo: arm
        ? arm.logo
        : (c.logo && c.logoW && c.logoH
          ? { src: String(c.logo), w: Number(c.logoW), h: Number(c.logoH) }
          : null),
      /* NO TAGLINE UNLESS THE COMPANY WROTE ONE.
       *
       * This read `c.tagline || "Technology Procurement | Licensing |
       * Hardware | Enterprise Solutions"`, which is wrong twice over.
       *
       * It made the field impossible to switch off: clearing it in
       * Settings did not remove the line, it swapped in a different one.
       * A company whose logo already carries its strapline — which is the
       * ordinary case for a designed lockup — had no way to stop the
       * document printing it a second time underneath.
       *
       * And the words are one company's. This product runs more than one
       * company (see the company switcher), and every one of them that
       * never filled the field in has been printing TechZoid's strapline
       * on its own quotations. Same mistake as the signature strip that
       * named a file nobody had uploaded: code supplying a value on the
       * company's behalf and nothing checking whether it was theirs. */
      tagline: String(c.tagline ?? "").trim(),
      addressLines: headerAddressLines, contactLine, registration, uaeOffice, meta,
    },
    details,
    detailsHeading,
    parties,
    footerAddresses,
    references,
    intro: {
      salutation: !isProforma && !isPurchaseOrder && !isInvoice && isOn(SEC.salutation) ? L.salutation || "Dear Sir / Madam," : null,
      body:
        !isProforma && !isPurchaseOrder && !isInvoice && isOn(SEC.salutation)
          ? doc.intro ||
            "Thank you for your interest in our products and services. Please find below our best quotation as per your requirement."
          : null,
      subject: doc.subject || null,
    },
    items: {
      columns: buildItemColumns({ currency, taxType, columns: dt.columns }),
      rowCount: t.rows.length,
    },
    money: {
      rows: totalRows,
      grandLabel,
      grandValue: money(t.grand),
      advance,
      amountInWords: isOn(SEC.amountInWords) ? amountInWordsForCurrency(t.grand, currency) : null,
      terms,
      bank: bankBlock,
      bankBelow: terms.length > 0,
    },
    termsPage,
    /* On every kind of document, not only the ones that are signed: the
       point is to find a piece of paper again, and a delivery challan
       gets lost as readily as a quotation. */
    scan: isOn(SEC.scanCode) && docNo ? { payload: scanPayload(docNo), caption: SCAN_CAPTION } : null,
    notes: noteBlocks,
    hsnSummary,
    signature,
    strips,
    footer,
  };
}

/**
 * Pack partner logos into rows that each fit the content width.
 *
 * Forcing everything onto one line is what pushed the first logo off the page
 * edge once there were six or more. Rows wrap; each row is centred on its own.
 */
export function packLogoRows(cells: LogoCell[], contentWidthMm: number, gapMm = 5.5): LogoCell[][] {
  const rows: LogoCell[][] = [];
  let current: LogoCell[] = [];
  let currentW = 0;
  cells.forEach((cell) => {
    const added = cell.w + (current.length ? gapMm : 0);
    if (current.length && currentW + added > contentWidthMm) {
      rows.push(current);
      current = [cell];
      currentW = cell.w;
    } else {
      current.push(cell);
      currentW += added;
    }
  });
  if (current.length) rows.push(current);
  return rows;
}

/** Width of a packed row, including the dividers between cells. */
export function rowWidth(row: readonly LogoCell[], gapMm = 5.5): number {
  return row.reduce((a, c, i) => a + c.w + (i > 0 ? gapMm : 0), 0);
}

export { stateNameForCode };
