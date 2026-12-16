import type { CatalogProduct } from "./types";
import type { PriceBookHit } from "../../data/priceBook";
import type { LineItem } from "../tax/types";
import { effectiveCost } from "./vendors";
import { featureTextFor, type FeatureNote } from "./featureNotes";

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
 * carries BOTH sides: the price book's minimum, which is the price the
 * line opens at, and the catalog's cost, which is what the margin is
 * worked out from. Dropping either half would quietly break one of them.
 */

export interface ProductSuggestion {
  /** Unique within one list of suggestions — React's key, nothing more. */
  key: string;
  source: "catalog" | "priceBook";
  desc: string;
  /** WHAT GOES IN THE SPECIFICATION BOX beneath the description: the
   *  product's own features where somebody has written them, and a line
   *  composed from the term, billing plan and licence type where nobody
   *  has. Empty when neither list says anything worth printing. */
  specs: string;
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

/**
 * The specification lines a product arrives with.
 *
 * REPORTED: "when i add any product, its description with features
 * automatically updated in the big box." The box beneath the description
 * prints on the document, and it was being typed out by hand for every
 * quotation — the same three lines about the same product, slightly
 * different each time, because they were being remembered rather than
 * looked up.
 *
 * A PRODUCT'S OWN TEXT WINS. That is the catalog product's Specification
 * box, or the feature note this company keeps for products of that name
 * — see featureNotes.ts — and nothing composed can improve on either.
 * Only when there is none is a line put together out of the fields the
 * list does carry — the term, how it is billed, what kind of licence it
 * is — which is thin, but it is true, and it beats an empty box.
 *
 * Duplicates are dropped: a Microsoft row whose licence type and billing
 * plan are both "Annual" should say it once.
 */
export function specLines(own: string, parts: ReadonlyArray<string | null | undefined>): string {
  const written = (own ?? "").trim();
  if (written) return written;
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of parts) {
    const t = (part ?? "").trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    kept.push(t);
  }
  return kept.join(" · ");
}

/** The specification a catalog product carries. ONE DEFINITION, used by
 *  the suggestions and by the catalog picker, because two field lists
 *  that are meant to agree will not stay that way. */
export function catalogSpecs(
  p: Pick<CatalogProduct, "name" | "skuId" | "specs" | "termDuration" | "billingPlan" | "licenseType">,
  notes: readonly FeatureNote[] = [],
): string {
  return specLines(
    clean(p.specs) || featureTextFor(clean(p.name), clean(p.skuId), notes),
    [clean(p.termDuration), clean(p.billingPlan), clean(p.licenseType)],
  );
}

/** The same for a price book row, which carries no written description —
 *  only the shape of the licence, which is still worth printing. */
export function priceBookSpecs(
  h: Pick<PriceBookHit, "productName" | "sku" | "licenceType" | "billingPlan" | "category">,
  notes: readonly FeatureNote[] = [],
): string {
  return specLines(
    featureTextFor(clean(h.productName), clean(h.sku), notes),
    [clean(h.licenceType), clean(h.billingPlan), clean(h.category)],
  );
}

/**
 * The second line of a suggestion: what tells two near-identical products
 * apart, in the order that matters.
 *
 * REPORTED, with a screenshot of five rows all reading "Microsoft 365
 * Business Standard": the term and the billing plan are the only
 * difference between them, and they were last in the line, behind the
 * brand and a twenty-four character part number — so they were the first
 * thing the ellipsis ate. They go first now. The brand is dropped when
 * the product name already begins with it, because "Microsoft ·
 * Microsoft 365 Business Standard" spends the width twice.
 */
export function suggestionHint(desc: string, brand: string, parts: ReadonlyArray<string | null | undefined>): string {
  const lead = brand && !desc.toLowerCase().startsWith(brand.toLowerCase()) ? [brand] : [];
  return [...lead, ...parts].map((p) => (p ?? "").trim()).filter(Boolean).join(" · ");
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
  notes: readonly FeatureNote[] = [],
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
        specs: catalogSpecs(p, notes),
        brand: clean(p.publisher),
        sku,
        hsn: clean(p.hsn) || DEFAULT_HSN,
        unit: clean(p.unit) || "License",
        rate: Number(p.sellPrice) > 0 ? Number(p.sellPrice) : "",
        cost,
        hint: suggestionHint(name, clean(p.publisher), [
          clean(p.termDuration), clean(p.licenseType), sku,
        ]),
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
export function priceBookSuggestions(
  hits: readonly PriceBookHit[],
  notes: readonly FeatureNote[] = [],
): ProductSuggestion[] {
  return hits.map((h) => ({
    key: `price-book:${h.itemId}`,
    source: "priceBook" as const,
    desc: clean(h.productName),
    specs: priceBookSpecs(h, notes),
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
    /* Term and billing plan first: on the price book they are the whole
       difference between five rows of the same product name. */
    hint: suggestionHint(clean(h.productName), clean(h.oem), [
      clean(h.licenceType), clean(h.billingPlan), clean(h.sku),
    ]),
  }));
}

/**
 * One list out of the two.
 *
 * A product on both lists appears ONCE, as its price book entry — that is
 * the entry priced from the month's list in force, which is the number
 * somebody quoting today should open at. What the catalog knew and the
 * price book does not — the cost, the real HSN/SAC — is carried across
 * rather than lost.
 *
 * Price book rows lead, because this month's list beats a list price
 * typed into the catalog at some point in the past.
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
      /* The catalog is where somebody WROTE the features; the price book
         only knows the shape of the licence. Keep the better of the two
         for the same reason the cost is kept. */
      specs: twin.specs || p.specs,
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
 * belong to the old product: its minimum, its cost, and any price approved
 * for it long ago. Left in place, the line would show a minimum from a
 * product it was never quoted for, and the margin report would state a
 * profit taken from the wrong cost.
 *
 * Quantity, discount and tax rate are the salesperson's, not the product's,
 * and are left exactly as typed.
 */
export function lineFromSuggestion(line: LineItem, s: ProductSuggestion): LineItem {
  /* THE SPECIFICATION BOX IS THE SALESPERSON'S THE MOMENT THEY TYPE IN
     IT. A product's features fill it while it is empty, and replace what
     an earlier choice on this same line put there — but text somebody
     wrote is never overwritten by a product, because they wrote it for a
     reason and a quotation is theirs to word. */
  const ownText = (line.subDesc ?? "").trim() !== "" && !line.specsAuto;
  const specs = ownText ? (line.subDesc ?? "") : s.specs;

  return {
    ...line,
    desc: s.desc,
    subDesc: specs,
    specsAuto: ownText ? line.specsAuto : specs !== "" || undefined,
    /* Whatever the last product's draft was, it is not this product's. */
    specsAi: ownText ? line.specsAi : undefined,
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
