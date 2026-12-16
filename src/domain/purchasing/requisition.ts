import { round2 } from "../money";

/**
 * A requirement, and the quotes that answer it.
 *
 * ── WHAT A REQUIREMENT IS ────────────────────────────────────────────
 *
 * What this company needs to buy: lines, quantities, a date by which an
 * answer is useful. It is sent to several suppliers at once and each
 * answers separately. It is NOT a purchase order and it promises nobody
 * anything — which is why the document says "Request for Quotation" in
 * as many words, and why the terms printed on it are conditions of
 * quoting, not of purchase.
 *
 * ── WHY THE COMPARISON IS THE HARD PART ──────────────────────────────
 *
 * Two quotes for the same line are almost never comparable as typed. One
 * is ex-works and one is delivered; one includes GST and one does not;
 * one is in dollars; one is two weeks sooner, which is worth money when
 * the customer has a deadline. Picking the smallest number in that mess
 * is how a buyer talks themselves into the dearer quote.
 *
 * So everything is reduced to ONE number per line — the landed cost per
 * unit, in the company's own currency, tax excluded — and that is what
 * is compared and what is written back onto the catalog as the cost. The
 * parts that cannot be reduced to money (lead time, warranty, who the
 * buyer trusts) are shown beside it and left to a person, because they
 * are a judgement and not an arithmetic.
 */

export type RequisitionState = "draft" | "sent" | "closed" | "awarded" | "cancelled";

export interface RequisitionLine {
  id: string;
  desc: string;
  /** What the buyer knows: a part number, or nothing at all. */
  sku?: string;
  brand?: string;
  hsn?: string;
  qty: number | string;
  unit?: string;
  /** Anything a vendor needs to quote properly that is not in the name. */
  notes?: string;
  /** The catalog product this came from, so an accepted price can be
   *  written back against it. Absent for a line typed by hand. */
  productId?: string;
}

export interface Requisition {
  id: string;
  ownerId: string;
  number?: string;
  state?: RequisitionState;
  date?: string;
  /** The last day an answer is useful. Printed on the request. */
  closesAt?: string;
  /** The enquiry being bought for, when there is one. */
  customerId?: string | null;
  customerName?: string;
  /** Shown to the vendor: "for a government tender", "urgent". Never the
   *  customer's name — see requisitionForVendor. */
  notes?: string;
  /** Internal, never sent: what the buyer wants to remember. */
  privateNotes?: string;
  lines: RequisitionLine[];
  currency?: string;
  deliverTo?: string;
  createdAt?: number;
  updatedAt?: number;
}

/** One line of one vendor's answer. */
export interface QuoteLine {
  lineId: string;
  /** Per unit, in the quote's currency, before tax. */
  price?: number | string;
  /** Per cent. Collected because a vendor who forgets it has quoted a
   *  different number from the one who did not. */
  gst?: number | string;
  /** Working days. */
  leadDays?: number | string;
  warranty?: string;
  /** "No stock", "price for 50+", "ships from Singapore". */
  remarks?: string;
  /** Set when the vendor cannot supply this line at all. */
  unable?: boolean;
}

export interface VendorQuote {
  vendorId: string;
  vendorName?: string;
  currency?: string;
  /** Charged once for the whole quote, not per line. */
  freight?: number | string;
  /** Customs and clearing, for anything imported. */
  duty?: number | string;
  /** "30 days", "Advance". Affects what the money is worth, which is why
   *  it is shown beside the price rather than folded into it. */
  paymentTerms?: string;
  /** How long the vendor will hold these prices. */
  validUntil?: string;
  notes?: string;
  lines: QuoteLine[];
  submittedAt?: number;
}

/* ── what the vendor is allowed to see ─────────────────────────────── */

/**
 * The requirement as it goes out — WITH THE CUSTOMER TAKEN OFF IT.
 *
 * A distributor who can see that these fifty laptops are for a named
 * customer of this company has been handed the one thing a reseller
 * sells: who its customers are. Some of them sell direct. So the
 * customer's name, the customer id and the buyer's private notes do not
 * travel, and the vendor is not told who else was asked.
 */
export function requisitionForVendor(req: Requisition): Omit<Requisition, "customerId" | "customerName" | "privateNotes"> {
  const { customerId: _c, customerName: _n, privateNotes: _p, ...rest } = req;
  return rest;
}

/* ── the comparison ────────────────────────────────────────────────── */

export interface LandedInput {
  /** The quote's own line. */
  line: QuoteLine;
  /** Quantity from the requirement, not from the vendor. */
  qty: number;
  /** The whole quote, for the charges that apply once. */
  quote: VendorQuote;
  /** The share of this quote's lines this one is, by value, for
   *  apportioning freight and duty. */
  shareOfQuote: number;
  /** What one unit of the quote's currency is worth in the company's. 1
   *  when they are the same. NOT guessed: see rateFor. */
  fx: number;
}

/**
 * The landed cost of ONE UNIT, in the company's currency, tax excluded.
 *
 * TAX IS EXCLUDED because this company reclaims the GST it pays on a
 * purchase; including it would make a vendor who charges it look dearer
 * than one who does not, when the difference costs nothing. Freight and
 * duty are included because they do not come back.
 *
 * Freight is charged once per quote and apportioned across the lines by
 * value — not divided equally, because the laptop carries more of the
 * freight than the licence that ships by email.
 */
export function landedUnitCost(input: LandedInput): number | null {
  const price = Number(input.line.price);
  if (!Number.isFinite(price) || price <= 0 || input.line.unable) return null;

  const qty = Number(input.qty) > 0 ? Number(input.qty) : 1;
  const fx = Number(input.fx) > 0 ? Number(input.fx) : 1;

  const extras = (Number(input.quote.freight) || 0) + (Number(input.quote.duty) || 0);
  const share = Number(input.shareOfQuote);
  const mine = extras * (Number.isFinite(share) && share > 0 ? share : 0);

  return round2((price * qty * fx + mine * fx) / qty);
}

/** Each line's share of its quote, by value — what freight is split on. */
export function sharesOfQuote(quote: VendorQuote, qtyOf: (lineId: string) => number): Map<string, number> {
  const values = new Map<string, number>();
  let total = 0;
  for (const l of quote.lines ?? []) {
    const v = (Number(l.price) || 0) * (qtyOf(l.lineId) || 0);
    if (v > 0 && !l.unable) {
      values.set(l.lineId, v);
      total += v;
    }
  }
  const shares = new Map<string, number>();
  for (const [id, v] of values) shares.set(id, total > 0 ? v / total : 0);
  return shares;
}

export interface Candidate {
  vendorId: string;
  vendorName: string;
  /** Null when they could not supply it or did not price it. */
  landed: number | null;
  /** As quoted, for showing what the vendor actually said. */
  price: number | null;
  currency: string;
  leadDays: number | null;
  warranty: string;
  remarks: string;
  unable: boolean;
}

export interface LineComparison {
  lineId: string;
  desc: string;
  qty: number;
  candidates: Candidate[];
  /** The cheapest landed cost, or null when nobody has priced it. */
  best: Candidate | null;
  /** What the second cheapest costs over the best, per unit. Null when
   *  only one vendor priced it — which is itself worth knowing, because a
   *  single quote is not a comparison. */
  nextBestGap: number | null;
}

/**
 * The matrix: one row per line of the requirement, one candidate per
 * vendor that answered.
 *
 * NOBODY IS INVENTED. A vendor who did not answer is absent rather than
 * shown at zero, and a line a vendor could not supply says so rather
 * than quietly becoming the dearest. The cheapest is marked, and nothing
 * is chosen automatically: a buyer awards, because lead time and trust
 * do not reduce to a number.
 */
export function compareQuotes(
  req: Requisition,
  quotes: readonly VendorQuote[],
  rateFor: (currency: string) => number = () => 1,
): LineComparison[] {
  const qtyOf = (lineId: string): number => {
    const line = req.lines.find((l) => l.id === lineId);
    return Number(line?.qty) > 0 ? Number(line?.qty) : 1;
  };
  const shares = new Map(quotes.map((q) => [q.vendorId, sharesOfQuote(q, qtyOf)]));

  return req.lines.map((line) => {
    const qty = qtyOf(line.id);
    const candidates: Candidate[] = [];

    for (const quote of quotes) {
      const ql = (quote.lines ?? []).find((l) => l.lineId === line.id);
      if (!ql) continue;
      const currency = quote.currency || req.currency || "INR";
      const landed = landedUnitCost({
        line: ql,
        qty,
        quote,
        shareOfQuote: shares.get(quote.vendorId)?.get(line.id) ?? 0,
        fx: rateFor(currency),
      });
      candidates.push({
        vendorId: quote.vendorId,
        vendorName: quote.vendorName ?? quote.vendorId,
        landed,
        price: Number.isFinite(Number(ql.price)) && Number(ql.price) > 0 ? Number(ql.price) : null,
        currency,
        leadDays: Number.isFinite(Number(ql.leadDays)) ? Number(ql.leadDays) : null,
        warranty: ql.warranty ?? "",
        remarks: ql.remarks ?? "",
        unable: ql.unable === true,
      });
    }

    const priced = candidates
      .filter((c) => c.landed !== null)
      .sort((a, b) => (a.landed as number) - (b.landed as number));

    return {
      lineId: line.id,
      desc: line.desc,
      qty,
      candidates,
      best: priced[0] ?? null,
      nextBestGap: priced.length > 1
        ? round2((priced[1]!.landed as number) - (priced[0]!.landed as number))
        : null,
    };
  });
}

/** Has this requirement been answered by enough people to be a choice? */
export const isAComparison = (rows: readonly LineComparison[]): boolean =>
  rows.some((r) => r.candidates.filter((c) => c.landed !== null).length > 1);

/* ── the state of a requirement ────────────────────────────────────── */

/** Past its reply-by date. Closed to answers unless somebody reopens it. */
export function hasClosed(req: Pick<Requisition, "closesAt">, today: string): boolean {
  const by = String(req.closesAt ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(by)) return false;
  return today.slice(0, 10) > by;
}

/**
 * Whether a vendor may still answer.
 *
 * LATE IS NOT REFUSED OUTRIGHT. A vendor who answers the morning after
 * the date is still telling this company something true, and refusing it
 * means the buyer never sees a price that may be the best one. The quote
 * is taken and marked late; the buyer decides whether that is fair to
 * the vendors who were on time.
 */
export function mayStillAnswer(req: Pick<Requisition, "state">): boolean {
  return req.state === "sent" || req.state === "closed";
}
