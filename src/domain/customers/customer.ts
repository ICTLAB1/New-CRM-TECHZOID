import { validateGSTIN } from "../gstin/validate";
import type { StageId } from "../pipeline/stages";
import { currencyForCountry } from "../geo/currencyForCountry";

/** Every field the customer record carries. Legacy rows may have almost
 *  none of them, so nothing here beyond `id` is required. */
export interface Customer {
  id: string;
  ownerId: string;
  /** The customer ID a person reads — CUST-000124 — as opposed to `id`,
   *  which is a database key nobody should ever be shown. Allocated once
   *  when the record is created and never reused; it prints on every
   *  document raised for this customer. */
  code?: string;
  company?: string;
  contact?: string;
  designation?: string;
  email?: string;
  phone?: string;
  gstin?: string;
  pan?: string;
  /**
   * The tax registration number of a customer outside India — a TRN in
   * the Emirates, a VAT number in Europe, an ABN in Australia.
   *
   * SEPARATE FROM `gstin` ON PURPOSE. A GSTIN has a checksum, a register
   * we can look it up in, and a place in the Indian tax computation;
   * none of that is true of a foreign number, and putting both in one
   * field would mean every GSTIN check had to first guess whether the
   * value was one. What it is CALLED is decided by the country, in
   * domain/geo/taxId.ts — never by the field name.
   */
  taxId?: string;

  /* WHAT THE REGISTER SAID, when somebody pressed Verify. Kept beside the
     numbers rather than derived on the fly: a verification is a paid call
     and a point-in-time fact, so re-asking on every render would be both
     expensive and a different question. `gstinVerifiedAt` is what makes the
     answer ageable — a registration active in March may be cancelled by
     September, and the sheet says how old the answer is. */
  /** The name the GSTIN is registered under. What belongs on a tax invoice;
   *  `company` is what people here call them, which is often not the same. */
  legalName?: string;
  tradeName?: string;
  /** "Active", "Cancelled", … exactly as the register put it. */
  gstinStatus?: string;
  gstinTaxpayerType?: string;
  gstinRegisteredOn?: string;
  gstinVerifiedAt?: number;
  /** True only when the register recognised the PAN. */
  panVerified?: boolean;
  panVerifiedAt?: number;
  /** The name the PAN is held in, when it was checked. */
  panName?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  pincode?: string;
  /** A second number, for when the first one does not answer. */
  altPhone?: string;
  /**
   * Who else is copied on this customer's renewal reminders.
   *
   * AS TYPED, not a parsed list: the field is one text input and a record
   * reformatted on every keystroke fights the person filling it in. It is
   * read on the way out, in netlify/lib/renewalCc.mjs, which is what
   * decides who actually receives mail — a warning on the form is a
   * convenience, the server is the rule.
   *
   * THEIR PEOPLE, NOT OURS. These go in the Cc header, where the customer
   * can see them and can reply to all. That suits their purchase manager
   * and not an internal mailbox of ours.
   */
  ccEmails?: string;
  /** Consent to be messaged on WhatsApp. Meta requires opt-in before a
   *  business writes first, so this is a hard gate on the automated
   *  channel — an unticked box is not consent, and neither is a legacy
   *  record that predates the question. */
  whatsappOptIn?: boolean;
  /** Their WhatsApp number, when it is not the one in `phone`. Stored as
   *  typed; normalised to 91XXXXXXXXXX whenever it is used. Empty means
   *  "use the phone on file", because the tick is the consent — see
   *  netlify/lib/whatsappConsent.mjs. */
  whatsappPhone?: string;
  website?: string;

  /* WHERE THE GOODS GO, which is not always where the invoice goes: a head
     office in Delhi buying for a plant in Bhiwadi is the ordinary case, not
     the exception. Held on the customer so it is asked once and carried onto
     every document, rather than typed again on each one — which is how a
     delivery ends up at the billing address. */
  shipSame?: boolean;
  shipAddress?: string;
  shipCity?: string;
  shipState?: string;
  shipPincode?: string;
  shipContact?: string;
  shipPhone?: string;
  segment?: string;
  source?: string;
  /** The enquiry reference the website filed this lead under, when it came
   *  from there. Written by netlify/lib/websiteApply.mjs; declared here so
   *  the Customers search can match on it — pasting a reference from the
   *  website admin is the obvious way to look a lead up, and it found
   *  nothing until this was searchable. */
  websiteReference?: string;
  stage?: StageId;
  value?: number | string;
  nextFollowUp?: string;
  currency?: string;
  taxType?: string;
  notes?: CustomerNote[];
  customFields?: Record<string, string>;
  wonAt?: number;
  /** What the deal was worth when it was won, snapshotted so that quoting
   *  this customer again cannot rewrite last quarter's revenue. */
  wonValue?: number;
  /** When the deal was last marked Lost. A quotation raised after this date
   *  is a revival, and puts the customer back on the board. */
  lostAt?: number;
  lostReason?: string;
  lostCompetitor?: string;
  lostNotes?: string;
  /** Set by the server when a WEBSITE event created this record and
   *  nobody has said whose it is yet. The owner it landed on is a place
   *  to keep it, not a decision — see domain/customers/assignment. */
  assignmentPending?: boolean;
  /** When somebody answered that question, whichever way. */
  assignedAt?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface CustomerNote {
  id: string;
  ts: number;
  user: string;
  userId: string;
  text: string;
  type: string;
  outcome?: string;
  nextAction?: string;
}

/** `code` is deliberately absent: it is allocated when the record is first
 *  SAVED, not when a blank form is opened, so cancelling out of "New
 *  customer" does not burn a number and leave a gap in the sequence. */
/**
 * What a new customer starts as, for the fields that are never empty.
 *
 * These are placeholders, not answers. A form asking "has somebody chosen
 * this?" must compare against these rather than against the empty string,
 * or every brand-new record looks like one where the segment was decided —
 * which is how a progressive-disclosure group that should be shut opened
 * itself on every new customer.
 */
export const DEFAULT_SEGMENT = "SMB";
export const DEFAULT_SOURCE = "Inbound Call";

export function blankCustomer(ownerId: string, id: string): Customer {
  return {
    id, ownerId,
    company: "", contact: "", designation: "", email: "", phone: "",
    gstin: "", pan: "", address: "", city: "", state: "Delhi",
    country: "India", pincode: "", altPhone: "", website: "", whatsappOptIn: false, whatsappPhone: "",
    shipSame: true, shipAddress: "", shipCity: "", shipState: "",
    shipPincode: "", shipContact: "", shipPhone: "",
    segment: DEFAULT_SEGMENT, source: DEFAULT_SOURCE, stage: "lead",
    value: "", nextFollowUp: "",
    currency: "INR", taxType: "gst",
    notes: [], customFields: {},
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

/**
 * A GSTIN carries two pieces of real data: the state code (first two digits)
 * and the holder's PAN (characters 3–12). A valid one fills both in.
 *
 * It NEVER overwrites a PAN already typed. Someone who has entered a PAN by
 * hand has a reason — possibly the GSTIN is the one that is wrong — and
 * silently replacing it loses their input with no way to notice.
 */
export function applyGstin(customer: Customer, raw: string): Customer {
  const next: Customer = { ...customer, gstin: raw };
  const result = validateGSTIN(raw);
  if (!result.valid) return next;
  return {
    ...next,
    gstin: result.clean,
    state: result.stateName || customer.state,
    pan: customer.pan || result.pan,
    /* A GSTIN only exists for an Indian registration. */
    country: "India",
  };
}

/**
 * Changing the country clears the state.
 *
 * Leaving "Delhi" selected on a customer in the UAE put an Indian state onto
 * export documents and, worse, made the tax engine treat the sale as
 * intra-state. The state field means something different outside India, so
 * carrying the old value over is never right.
 *
 * Moving off India also drops GST, since GST cannot apply to an export.
 */
export function applyCountry(customer: Customer, country: string): Customer {
  const isIndia = country === "India";
  /* THE CURRENCY MOVES WITH THE COUNTRY, but only while it is still the one
     the last country chose. Somebody who has deliberately set a customer in
     Germany to be billed in dollars — which plenty of this trade is — must
     not have that undone by correcting their address afterwards. */
  const suggested = currencyForCountry(customer.country);
  const currency = !customer.currency || customer.currency === suggested
    ? currencyForCountry(country)
    : customer.currency;
  return {
    ...customer,
    country,
    state: isIndia ? "Delhi" : "",
    currency,
    taxType: !isIndia && customer.taxType === "gst" ? "none" : customer.taxType,
  };
}

/**
 * Display name for a customer.
 *
 * FALLS BACK TO THE CONTACT before giving up, and that is not cosmetic. A
 * lead arriving from the website often carries a person and no company —
 * somebody filling in an enquiry form types their name. This used to show
 * such a record as "Untitled customer" everywhere: the Customers table,
 * the pipeline card, the won/lost dialogs.
 *
 * Meanwhile the new-lead popup has always said `company || contact`, so a
 * website enquiry announced itself as "New website lead — Pratik Kumar"
 * and then sat in the table as "Untitled customer". The first real test
 * enquiry was reported as a lead that arrived and could not be found; it
 * was there all along, under a name nobody was looking for.
 *
 * The two now agree, which is the point — see `label` in
 * domain/notifications/events.ts.
 */
export const customerLabel = (c: Customer): string =>
  c.company?.trim() || c.contact?.trim() || "Untitled customer";

/**
 * Put a saved customer back into the list, wherever it belongs.
 *
 * WHY THIS IS NOT `[c, ...list]`. That is right for a customer being
 * created and wrong for one being corrected: a document screen can now
 * open the account of the customer it names and fix a GSTIN there, and
 * prepending the result would leave TWO rows with the same id — the
 * corrected one at the top and the stale one further down. Every screen
 * reading the list by id would then get whichever it happened to find
 * first, which is how a document prints the GSTIN somebody just fixed.
 *
 * A customer not already present is prepended, so this still serves the
 * create path and there is one rule rather than two.
 */
export function upsertCustomer(list: readonly Customer[], saved: Customer): Customer[] {
  const at = list.findIndex((c) => c.id === saved.id);
  if (at === -1) return [saved, ...list];
  const next = [...list];
  next[at] = saved;
  return next;
}
