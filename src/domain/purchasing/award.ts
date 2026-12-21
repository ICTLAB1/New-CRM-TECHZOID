import type { Vendor } from "./vendor";
import {
  sharesOfQuote,
  type LineComparison,
  type Requisition,
  type RequisitionLine,
  type VendorQuote,
} from "./requisition";

/**
 * Turning a buyer's choices into purchase orders.
 *
 * ── ONE ORDER PER SUPPLIER, NOT ONE PER REQUIREMENT ──────────────────
 *
 * A requirement is answered by several suppliers and the cheapest is
 * rarely the same one on every line — the laptops from one distributor
 * and the licences from another is the ordinary outcome, not an edge
 * case. So the award is per line, and what comes out is one order per
 * supplier who won something. An order is a commitment to one company;
 * there is no such thing as a purchase order addressed to three.
 *
 * ── NOTHING IS AWARDED AUTOMATICALLY ─────────────────────────────────
 *
 * `cheapestAwards` is a SUGGESTION the buyer starts from and can change
 * line by line. It is not applied by itself, because lead time, credit
 * and whether a supplier actually delivers do not reduce to a number,
 * and a CRM that quietly picked the cheapest would be making the one
 * decision the buyer is paid to make.
 *
 * ── THE PRICE ON THE ORDER IS THE PRICE THEY QUOTED ──────────────────
 *
 * Not the landed cost. Landed cost is how the comparison ranks
 * suppliers — it folds in freight and duty, apportioned by value, and
 * leaves out the GST this company reclaims. A purchase order has to say
 * what the supplier will invoice, or it will not match their invoice
 * and the three-way match fails on every line.
 *
 * Freight and duty are quoted once for the whole quote, so they go on
 * the order as their own lines rather than hidden inside the rates. When
 * only some of a supplier's lines are awarded, the share that follows
 * is the share of value awarded — the same apportionment the comparison
 * ranked on, so the figure on the order is the figure the buyer was
 * shown. It is stated on the line rather than left to be inferred.
 */

const round2 = (n: number): number => Math.round(n * 100) / 100;

const qtyOf = (line: RequisitionLine | undefined): number => {
  const n = Number(line?.qty);
  return Number.isFinite(n) && n > 0 ? n : 1;
};

/** lineId → the vendor who gets it. A line with no entry is not ordered. */
export type Awards = Record<string, string>;

/**
 * The cheapest landed candidate on every line, as a starting point.
 *
 * A line nobody priced is left out rather than given to whoever
 * answered: not quoting is not the same as quoting nothing.
 */
export function cheapestAwards(rows: readonly LineComparison[]): Awards {
  const out: Awards = {};
  for (const row of rows) if (row.best) out[row.lineId] = row.best.vendorId;
  return out;
}

export interface AwardProblem {
  lineId: string;
  desc: string;
  why: string;
}

export interface OrderLine {
  /** The requirement's line, so an order can be traced back to it. */
  lineId: string;
  desc: string;
  subDesc: string;
  sku: string;
  hsn: string;
  brand: string;
  qty: number;
  unit: string;
  /** Per unit, exactly as the supplier quoted it. */
  rate: number;
  gst: number;
}

export interface DraftOrder {
  vendorId: string;
  vendorName: string;
  currency: string;
  paymentTerms: string;
  /** Working days, the longest of the lines awarded to them. */
  leadDays: number | null;
  lines: OrderLine[];
  /** Freight and duty, apportioned, already included as lines above. */
  extras: { freight: number; duty: number };
  /** The quote row this came out of, so it can be marked awarded. */
  quoteId?: string;
  notes: string;
}

export interface BuiltOrders {
  orders: DraftOrder[];
  /** Lines that were asked for and are not on any order, and why. */
  unordered: AwardProblem[];
}

/**
 * Build the orders.
 *
 * REFUSES RATHER THAN INVENTS. An award naming a supplier who did not
 * price that line, or who marked it as one they cannot supply, does not
 * become an order line at a made-up rate — it comes back in
 * `unordered` with the reason, and the buyer is told before anything is
 * raised. The same for a line nobody was awarded: silence there would
 * mean a requirement that looks fully ordered and is not.
 */
export function ordersFromAwards(args: {
  req: Requisition;
  quotes: readonly (VendorQuote & { id?: string })[];
  awards: Awards;
  vendors?: readonly Vendor[];
}): BuiltOrders {
  const { req, quotes, awards } = args;
  const byVendor = new Map(quotes.map((q) => [q.vendorId, q]));
  const vendorRecord = new Map((args.vendors ?? []).map((v) => [v.id, v]));
  const unordered: AwardProblem[] = [];

  /* Value awarded per supplier, for apportioning the charges that are
     quoted once. Built from the same rule the comparison ranked on. */
  const shares = new Map(
    quotes.map((q) => [
      q.vendorId,
      sharesOfQuote(q, (lineId) => qtyOf(req.lines.find((l) => l.id === lineId))),
    ]),
  );

  const picked = new Map<string, OrderLine[]>();

  for (const line of req.lines) {
    const vendorId = awards[line.id];
    if (!vendorId) {
      unordered.push({ lineId: line.id, desc: line.desc, why: "Nobody has been awarded this line." });
      continue;
    }
    const quote = byVendor.get(vendorId);
    if (!quote) {
      unordered.push({ lineId: line.id, desc: line.desc, why: "That supplier has not answered this requirement." });
      continue;
    }
    const ql = (quote.lines ?? []).find((l) => l.lineId === line.id);
    if (!ql) {
      unordered.push({ lineId: line.id, desc: line.desc, why: `${quote.vendorName ?? vendorId} did not price this line.` });
      continue;
    }
    if (ql.unable) {
      unordered.push({ lineId: line.id, desc: line.desc, why: `${quote.vendorName ?? vendorId} said they cannot supply this.` });
      continue;
    }
    const rate = Number(ql.price);
    if (!Number.isFinite(rate) || rate <= 0) {
      unordered.push({ lineId: line.id, desc: line.desc, why: `${quote.vendorName ?? vendorId} left the price blank.` });
      continue;
    }

    const got = picked.get(vendorId) ?? [];
    got.push({
      lineId: line.id,
      desc: line.desc,
      /* What the supplier said about this line travels onto the order.
         A remark like "ships from Singapore" is the reason somebody
         chose them, and it belongs where goods inwards can read it. */
      subDesc: [line.notes, ql.remarks].map((s) => String(s ?? "").trim()).filter(Boolean).join(" · "),
      sku: String(line.sku ?? ""),
      hsn: String(line.hsn ?? ""),
      brand: String(line.brand ?? ""),
      qty: qtyOf(line),
      unit: String(line.unit ?? "Nos"),
      rate: round2(rate),
      gst: Number.isFinite(Number(ql.gst)) && Number(ql.gst) >= 0 ? Number(ql.gst) : 18,
    });
    picked.set(vendorId, got);
  }

  const orders: DraftOrder[] = [];
  for (const [vendorId, lines] of picked) {
    const quote = byVendor.get(vendorId)!;
    const vendor = vendorRecord.get(vendorId);
    const share = shares.get(vendorId);
    /* The share of this supplier's quote that was actually awarded. All
       of it is the ordinary case, and then this is 1. */
    const won = lines.reduce((sum, l) => sum + (share?.get(l.lineId) ?? 0), 0);

    const freight = round2((Number(quote.freight) || 0) * won);
    const duty = round2((Number(quote.duty) || 0) * won);
    const whole = won >= 0.9999;

    const withExtras = [...lines];
    if (freight > 0) {
      withExtras.push({
        lineId: "", desc: whole ? "Freight, as quoted" : "Freight, the share of this order",
        subDesc: whole ? "" : `${Math.round(won * 100)}% of the freight quoted for the whole requirement.`,
        sku: "", hsn: "", brand: "", qty: 1, unit: "Lot", rate: freight, gst: 18,
      });
    }
    if (duty > 0) {
      withExtras.push({
        lineId: "", desc: whole ? "Duty and clearing, as quoted" : "Duty and clearing, the share of this order",
        subDesc: whole ? "" : `${Math.round(won * 100)}% of the duty quoted for the whole requirement.`,
        sku: "", hsn: "", brand: "", qty: 1, unit: "Lot", rate: duty, gst: 18,
      });
    }

    const leads = lines
      .map((l) => Number((quote.lines ?? []).find((q) => q.lineId === l.lineId)?.leadDays))
      .filter((n) => Number.isFinite(n) && n > 0);

    orders.push({
      vendorId,
      vendorName: quote.vendorName ?? vendor?.name ?? vendorId,
      currency: quote.currency || req.currency || "INR",
      paymentTerms: String(quote.paymentTerms ?? "").trim() || String(vendor?.paymentTerms ?? "").trim(),
      /* THE LONGEST, not the average. The order is complete when the
         last line arrives. */
      leadDays: leads.length ? Math.max(...leads) : null,
      lines: withExtras,
      extras: { freight, duty },
      quoteId: (quote as { id?: string }).id,
      notes: [
        req.number ? `Against our requirement ${req.number}.` : "",
        quote.validUntil ? `Prices held until ${quote.validUntil}.` : "",
        String(quote.notes ?? "").trim(),
      ].filter(Boolean).join(" "),
    });
  }

  return { orders, unordered };
}

/**
 * What one draft order comes to, before tax.
 *
 * For the confirmation the buyer reads before anything is raised — the
 * document's own totals are computed by computeDocument once it exists,
 * and this never tries to be a second opinion on those.
 */
export const orderSubtotal = (order: DraftOrder): number =>
  round2(order.lines.reduce((sum, l) => sum + l.rate * l.qty, 0));
