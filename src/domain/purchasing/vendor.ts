/**
 * A supplier.
 *
 * WHY IT IS A RECORD AND NOT A STRING. Until now a vendor was free text:
 * a name typed onto a purchase order, and a `vendor` field inside a
 * catalog product's price list. So "Ingram", "Ingram Micro" and "INGRAM
 * MICRO INDIA" were three suppliers, and the question "what does Ingram
 * usually charge us" had no answer. Nothing can be compared across
 * requirements until the supplier is one thing with one id.
 *
 * A SUPPLIER IS THE COMPANY'S, NOT A SALESPERSON'S. That is the
 * difference from a customer, and it is in the policies too: every
 * member reads the same list. A distributor everybody buys from, filed
 * privately by whoever first typed it, is how the list fragments.
 */

export interface VendorContact {
  id: string;
  name: string;
  designation?: string;
  email?: string;
  phone?: string;
  /** Where the requirement is sent. More than one may be marked. */
  forQuotes?: boolean;
}

export interface Vendor {
  id: string;
  ownerId: string;
  name: string;
  gstin?: string;
  pan?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
  website?: string;
  contacts?: VendorContact[];
  /** What they actually supply: "Microsoft", "HP", "Networking". Used to
   *  suggest who to ask, never to restrict who may be asked. */
  brands?: string[];
  /** "30 days", "Advance", "Against delivery". Printed on the request so
   *  a vendor quotes against the terms this company actually works to. */
  paymentTerms?: string;
  /** What they quote in. A distributor quoting in dollars is ordinary. */
  currency?: string;
  /** Typical working days to deliver, as experience rather than promise. */
  leadTimeDays?: number;
  notes?: string;
  active?: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export const blankVendor = (ownerId: string, id: string): Vendor => ({
  id, ownerId, name: "", country: "India", currency: "INR",
  contacts: [], brands: [], active: true,
  createdAt: Date.now(), updatedAt: Date.now(),
});

/** What to call them when something must be shown. */
export const vendorLabel = (v: Pick<Vendor, "name">): string =>
  v.name?.trim() || "Unnamed supplier";

/** The addresses a requirement goes to. Falls back to every contact that
 *  has an email, because a supplier with one contact and nobody ticked is
 *  the normal case and refusing to send would be pedantry. */
export function quoteRecipients(v: Vendor): VendorContact[] {
  const withEmail = (v.contacts ?? []).filter((c) => (c.email ?? "").includes("@"));
  const marked = withEmail.filter((c) => c.forQuotes);
  return marked.length ? marked : withEmail;
}

/** Can this supplier be asked at all? */
export const canBeAsked = (v: Vendor): boolean => quoteRecipients(v).length > 0;

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * The suppliers worth suggesting for a requirement, best first.
 *
 * A SUGGESTION, NEVER A FILTER. The brands on a vendor say what they are
 * known for, not what they are allowed to quote — a buyer who wants to
 * ask somebody unexpected must always be able to, because that is how a
 * new supplier gets its first order. Everything active is returned; the
 * ones that match the brands on the requirement come first.
 */
export function suggestVendors(vendors: readonly Vendor[], brands: readonly string[]): Vendor[] {
  const wanted = new Set(brands.map(norm).filter(Boolean));
  const score = (v: Vendor): number => {
    if (!wanted.size) return 0;
    const theirs = (v.brands ?? []).map(norm);
    return theirs.filter((b) => wanted.has(b)).length;
  };
  return vendors
    .filter((v) => v.active !== false && canBeAsked(v))
    .map((v) => ({ v, s: score(v) }))
    .sort((a, b) => b.s - a.s || vendorLabel(a.v).localeCompare(vendorLabel(b.v)))
    .map((x) => x.v);
}

/**
 * Suppliers whose names already appear in the catalog's vendor prices and
 * on past purchase orders, folded by name so that three spellings become
 * one. The import this feeds is how the master starts populated: an empty
 * supplier list on day one means the first requirement cannot be sent.
 */
export function vendorNamesFound(
  products: ReadonlyArray<{ vendorPrices?: ReadonlyArray<{ vendor?: string }> }>,
  purchaseOrders: ReadonlyArray<{ vendorName?: string }>,
): string[] {
  const seen = new Map<string, string>();
  const add = (raw: unknown) => {
    /* Trimmed and with runs of spaces collapsed — "Ingram  Micro" and
       "Ingram Micro" are one supplier, and the double space is somebody's
       typing rather than part of the name. The case is left alone: it is
       how they write it themselves. */
    const name = String(raw ?? "").trim().replace(/\s+/g, " ");
    if (!name) return;
    /* The first spelling seen wins, and the rest fold into it. Somebody
       will tidy the name afterwards; what matters is that there is one
       record to tidy. */
    if (!seen.has(norm(name))) seen.set(norm(name), name);
  };
  for (const p of products) for (const vp of p.vendorPrices ?? []) add(vp.vendor);
  for (const po of purchaseOrders) add(po.vendorName);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
