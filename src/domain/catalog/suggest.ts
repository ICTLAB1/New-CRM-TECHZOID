import type { CatalogProduct } from "./types";
import type { PriceBookHit } from "../../data/priceBook";
import type { LineItem } from "../tax/types";
import { effectiveCost } from "./vendors";

/**
 * Product suggestions as a line is typed.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * REPORTED: "here product automatically must come when we start typing,
 * and its part number must automatically updated from pricelist."
 *
 * Both product lists were behind buttons — "Add from catalog" and "Add
 * from price book" — each opening a dialog that appends a NEW line. So
 * the only way to get a product onto the line you are already looking at
 * was to type its name, then find its part number somewhere else and type
 * that too. Part numbers are fifteen characters of mixed case and hyphens
 * (CFQ7TTC0LH18:0001), and a mistyped one is a wrong SKU on a purchase
 * order — the distributor ships the wrong thing, or nothing.
 *
 * The dialogs stay. They are how you browse. This is how you fill in the
 * line in front of you.
 *
 * ── TWO LISTS, ONE DROPDOWN ──────────────────────────────────────────
 *
 * The catalog is this company's own product list, with cost on it. The
 * price book is the OEM's monthly list, with a minimum selling price and
 * no cost at all. A product can be on both. When it is, the suggestion
 * carries BOTH sides: the price book's floor (which is what the database's
 * send-lock reads) and the catalog's cost (which is what the margin is
 * worked out from). Dropping either half would quietly break one of them.
 */

export interface ProductSuggestion {
  /** Unique within one list of suggestions — React's key, nothing more. */
  key: string;
  source: "catalog" | "priceBook";
  desc: string;
  brand: string;
  sku: string;
  hsn: string;
  unit: string;
  /** The opening rate. "" where the list carries no price, which is
   *  "quote on request" and not "free". */
  rate: number | "";
  /** Set when this product is in the price book: the row's id, its floor,
   *  and the month's list it came from. */
  priceBookItemId?: string;
  minPrice?: number;
  period?: string;
  /** The price book quotes in its own currency; shown, never converted. */
  currency?: string;
  /** The cost snapshot, from the catalog's cheapest live vendor price.
   *  Internal — it never reaches a document a customer sees. */
  cost?: number;
  /** The second line in the dropdown: whatever tells two near-identical
   *  product names apart. */
  hint: string;
}

/** What goes on a line when nothing else says otherwise. The same default
 *  the two pickers have always used: a service SAC code, because almost
 *  everything on these documents is a licence. */
export const DEFAULT_HSN = "997331";

const clean = (v: string | null | undefined): string => (v ?? "").trim();

/** The words a query has to match, lowercased. */
const words = (query: string): string[] =>
  query.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * How well a product answers the query, lower being better; -1 for no
 * match at all. EVERY word must appear somewhere, so "microsoft e3" finds
 * "Microsoft 365 E3" without finding every Microsoft product on the list.
 */
export function matchScore(name: string, sku: string, extra: string, query: string): number {
  const terms = words(query);
  if (!terms.length) return -1;
  const n = name.toLowerCase();
  const s = sku.toLowerCase();
  const hay = `${n} ${s} ${extra.toLowerCase()}`;
  if (!terms.every((w) => hay.includes(w))) return -1;

  const q = terms.join(" ");
  /* A part number typed in full is not a guess — it is the answer, and it
     goes to the top however long the product name is. */
  if (s && s === q) return 0;
  if (s && s.startsWith(q)) return 1;
  if (n.startsWith(q)) return 2;
  /* The query starting a word inside the name — "e3" in "Microsoft 365
     E3" — beats it merely appearing somewhere. */
  if (new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(n)) return 3;
  return 4;
}

interface Scored { score: number; suggestion: ProductSuggestion }

const byScoreThenName = (a: Scored, b: Scored): number =>
  a.score - b.score
  || a.suggestion.desc.length - b.suggestion.desc.length
  || a.suggestion.desc.localeCompare(b.suggestion.desc);

/**
 * Matches from this company's own catalog. Instant: the catalog is already
 * in the browser, so these appear on the first keystroke while the price
 * book's search is still in flight.
 */
export function catalogSuggestions(
  products: readonly CatalogProduct[],
  query: string,
  today: string,
  limit = 8,
): ProductSuggestion[] {
  const scored: Scored[] = [];
  for (const p of products) {
    /* Inactive products are off the list on purpose — see CatalogProduct:
       a product with no price stays active, so this only hides what
       somebody has actually retired. */
    if (p.active === false) continue;
    const name = clean(p.name);
    if (!name) continue;
    const sku = clean(p.skuId);
    const score = matchScore(name, sku, `${clean(p.publisher)} ${clean(p.productId)}`, query);
    if (score < 0) continue;
    const cost = effectiveCost(p, today).cost || undefined;
    scored.push({
      score,
      suggestion: {
        key: `catalog:${p.id}`,
        source: "catalog",
        desc: name,
        brand: clean(p.publisher),
        sku,
        hsn: clean(p.hsn) || DEFAULT_HSN,
        unit: clean(p.unit) || "License",
        rate: Number(p.sellPrice) > 0 ? Number(p.sellPrice) : "",
        cost,
        hint: [clean(p.publisher), sku, clean(p.licenseType) || clean(p.termDuration)]
          .filter(Boolean).join(" · "),
      },
    });
  }
  return scored.sort(byScoreThenName).slice(0, limit).map((s) => s.suggestion);
}

/**
 * The same shape, from the price book's own search. The server has already
 * matched; the order it answered in is kept, because it ranked against the
 * whole month's list and this only sees the page it sent back.
 *
 * THE RATE IS THE MINIMUM SELLING PRICE, exactly as the price book picker
 * has always put it on a line: it is a floor and not a target, and it is
 * the only price this person has.
 */
export function priceBookSuggestions(hits: readonly PriceBookHit[]): ProductSuggestion[] {
  return hits.map((h) => ({
    key: `price-book:${h.itemId}`,
    source: "priceBook" as const,
    desc: clean(h.productName),
    brand: clean(h.oem),
    /* The price book carries no HSN/SAC of its own. */
    hsn: DEFAULT_HSN,
    sku: clean(h.sku),
    unit: clean(h.unit) || "License",
    rate: h.minPrice,
    priceBookItemId: h.itemId,
    minPrice: h.minPrice,
    period: h.period,
    currency: h.currency,
    hint: [clean(h.oem), clean(h.sku), clean(h.licenceType), clean(h.billingPlan)]
      .filter(Boolean).join(" · "),
  }));
}

/**
 * One list out of the two.
 *
 * A product on both lists appears ONCE, as its price book entry — that is
 * the entry that carries the floor, and a line quoted under the floor
 * without one is a line the send-lock never sees. What the catalog knew
 * and the price book does not — the cost, the real HSN/SAC — is carried
 * across rather than lost.
 *
 * Price book rows lead, because a floor that applies is worth more than a
 * list price that does not.
 */
export function mergeSuggestions(
  fromCatalog: readonly ProductSuggestion[],
  fromPriceBook: readonly ProductSuggestion[],
  limit = 8,
): ProductSuggestion[] {
  const catalogBySku = new Map<string, ProductSuggestion>();
  for (const c of fromCatalog) {
    if (c.sku) catalogBySku.set(c.sku.toLowerCase(), c);
  }

  const merged = fromPriceBook.map((p) => {
    const twin = p.sku ? catalogBySku.get(p.sku.toLowerCase()) : undefined;
    if (!twin) return p;
    return {
      ...p,
      cost: twin.cost,
      hsn: twin.hsn !== DEFAULT_HSN ? twin.hsn : p.hsn,
      hint: p.hint,
    };
  });

  const taken = new Set(merged.map((p) => p.sku.toLowerCase()).filter(Boolean));
  for (const c of fromCatalog) {
    if (c.sku && taken.has(c.sku.toLowerCase())) continue;
    merged.push(c);
  }
  return merged.slice(0, limit);
}

/**
 * What a chosen suggestion puts on the line.
 *
 * WHAT IT CLEARS MATTERS AS MUCH AS WHAT IT SETS. Changing the product on
 * a line that already came from somewhere leaves three numbers behind that
 * belong to the old product: its floor, its cost, and any price an Admin
 * approved for it. Left in place, the floor would be enforced against a
 * product it was never quoted for, the margin report would state a profit
 * taken from the wrong cost, and an approval granted for one product would
 * silently licence a discount on another.
 *
 * Quantity, discount and tax rate are the salesperson's, not the product's,
 * and are left exactly as typed.
 */
export function lineFromSuggestion(line: LineItem, s: ProductSuggestion): LineItem {
  return {
    ...line,
    desc: s.desc,
    brand: s.brand || line.brand,
    sku: s.sku || line.sku,
    hsn: s.hsn || line.hsn || DEFAULT_HSN,
    unit: s.unit || line.unit,
    /* A list with no price leaves the rate alone — overwriting a typed
       rate with a blank is worse than leaving it to be typed. */
    rate: s.rate === "" ? line.rate : s.rate,
    priceBookItemId: s.priceBookItemId,
    minPrice: s.minPrice,
    cost: s.cost,
    approvedPrice: undefined,
  };
}
