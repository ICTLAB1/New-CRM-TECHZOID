import { getDb, hasBackend } from "./backend";
import { fnPath, fnToken } from "./functions";

/**
 * The price book, as the browser is allowed to see it.
 *
 * WHAT IS NOT IN THIS FILE, and cannot be: the reseller price, the buying
 * price, the distributor discount and the margin. For a Sales user those
 * are not hidden here — they never arrive. `price_book_search` has no cost
 * column in its return type at all, and the table that holds the cost
 * admits only Admin and Manager (supabase/056_price_book.sql). This module
 * reads what those functions return and renames the columns; it has no
 * opinion about who may see what, because that decision is not the
 * browser's to make.
 *
 * The one call that does carry cost is `searchWithCost`, and it is for the
 * approvals screen. It raises for anybody who may not have it, which is
 * why the error is shown rather than swallowed: a Manager seeing "cost
 * prices are for Admin and Manager only" has learned something true, and a
 * silent empty list would have told them the price book was empty.
 */

export interface PriceBookHit {
  itemId: string;
  oem: string;
  sku: string;
  productName: string;
  category: string | null;
  licenceType: string | null;
  /** Annual, Monthly, Triennial — how the term is paid for, which is a
   *  different axis from the term itself and a different price. */
  billingPlan: string | null;
  unit: string | null;
  currency: string;
  /** The lowest price this person may quote. The only price they get. */
  minPrice: number;
  /** 'YYYY-MM' — which month's list this came from. */
  period: string;
}

/** The same with the cost picture, for Admin and Manager only. */
export interface CostedHit extends PriceBookHit {
  resellerPrice: number;
  /** The distributor transfer price — what we buy at, as the price list
   *  states it. Null when that list carried no such column, and the
   *  negotiated distributor discount answers instead. COST: this type is
   *  only ever filled from the costed search, which refuses anyone but an
   *  Admin or a Manager. */
  dtp: number | null;
  buyingPrice: number;
  minMarginPct: number;
}

export interface PriceListRow {
  id: string;
  oem: string;
  period: string;
  status: "draft" | "active" | "archived";
  rowCount: number;
  sourceName: string | null;
  activatedAt: string | null;
  createdAt: string | null;
}

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const orNull = (v: unknown): string | null => {
  const s = text(v).trim();
  return s ? s : null;
};

/** One row of price_book_search, renamed. Exported for its own test. */
export function toHit(row: Record<string, unknown>): PriceBookHit {
  return {
    itemId: text(row.item_id),
    oem: text(row.oem),
    sku: text(row.sku),
    productName: text(row.product_name),
    category: orNull(row.category),
    licenceType: orNull(row.licence_type),
    billingPlan: orNull(row.billing_plan),
    unit: orNull(row.unit),
    currency: text(row.currency) || "INR",
    minPrice: num(row.min_price),
    period: text(row.period),
  };
}

export function toCostedHit(row: Record<string, unknown>): CostedHit {
  return {
    ...toHit(row),
    resellerPrice: num(row.reseller_price),
    dtp: row.dtp === null || row.dtp === undefined ? null : num(row.dtp),
    buyingPrice: num(row.buying_price),
    minMarginPct: num(row.min_margin_pct),
  };
}

export function toListRow(row: Record<string, unknown>): PriceListRow {
  const status = text(row.status);
  return {
    id: text(row.id),
    oem: text(row.oem),
    period: text(row.period),
    status: status === "active" || status === "archived" ? status : "draft",
    rowCount: num(row.row_count),
    sourceName: orNull(row.source_name),
    activatedAt: orNull(row.activated_at),
    createdAt: orNull(row.created_at),
  };
}

const rows = (data: unknown): Record<string, unknown>[] =>
  Array.isArray(data) ? (data as Record<string, unknown>[]) : [];

/**
 * The three axes one product varies on, and the price with it.
 *
 * A Microsoft product is sold on a term (one month, one year, three
 * years), on a billing plan (paid monthly, annually, once) and to a
 * segment (Commercial, Education, Charity) — nine or more lines for one
 * product, each a different floor. Empty means "any".
 */
export interface VariantFilter {
  term?: string | null;
  billing?: string | null;
  segment?: string | null;
}

/** EMPTY MEANS ANY, and is sent as null rather than "". The function reads
 *  an empty string the same way, but sending null keeps the intent plain
 *  in a log and does not depend on that. */
const variantArgs = (v: VariantFilter) => ({
  p_term: v.term?.trim() ? v.term.trim() : null,
  p_billing: v.billing?.trim() ? v.billing.trim() : null,
  p_segment: v.segment?.trim() ? v.segment.trim() : null,
});

/** A value a filter can offer, and how many rows carry it. */
export interface Facet {
  kind: "term" | "billing" | "segment";
  value: string;
  n: number;
}

/**
 * What the filters should offer, read from the price book itself.
 *
 * NOT A LIST IN THE CODE. A hardcoded set of terms is wrong the first
 * time an OEM ships a P2Y, and wrong silently — the filter simply never
 * offers it and nobody learns those rows are unreachable.
 */
export async function priceBookFacets(company: string, oem?: string | null): Promise<Facet[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("price_book_facets", {
    p_company: company,
    p_oem: oem?.trim() ? oem.trim() : null,
  });
  if (error) throw new Error(error.message ?? "The price book filters could not be read.");
  return rows(data)
    .map((r) => ({ kind: text(r.kind) as Facet["kind"], value: text(r.value), n: num(r.n) }))
    .filter((f) => f.value);
}

/**
 * How a licence term reads to a person.
 *
 * Microsoft writes ISO 8601 durations — P1Y, P1M, P3Y — and a price book
 * row saying "P1Y" is a row a salesperson has to decode. Anything not
 * recognised is passed through unchanged rather than mangled: a
 * distributor who writes "Annual" already said it in words.
 */
export function termLabel(term: string | null | undefined): string {
  const t = (term ?? "").trim();
  const m = /^P(\d+)([YM])$/i.exec(t);
  if (!m) return t;
  const n = Number(m[1]);
  const unit = m[2]!.toUpperCase() === "Y" ? "year" : "month";
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * Search the active price lists.
 *
 * Returns [] when there is no backend — the preview build has none — rather
 * than throwing, because a picker that cannot search should be empty, not
 * broken.
 */
export async function searchPriceBook(
  company: string,
  query: string,
  oem?: string | null,
  limit = 50,
  narrow: VariantFilter = {},
): Promise<PriceBookHit[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("price_book_search", {
    p_company: company,
    p_query: query?.trim() ? query.trim() : null,
    p_oem: oem?.trim() ? oem.trim() : null,
    p_limit: limit,
    ...variantArgs(narrow),
  });
  if (error) throw new Error(error.message ?? "The price book could not be searched.");
  return rows(data).map(toHit);
}

/** The same search with cost, for Admin and Manager. Throws for anybody else. */
export async function searchWithCost(
  company: string,
  query: string,
  oem: string | null,
  distributorDiscountPct: number,
  limit = 50,
  narrow: VariantFilter = {},
): Promise<CostedHit[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("price_book_search_costed", {
    p_company: company,
    p_query: query?.trim() ? query.trim() : null,
    p_oem: oem?.trim() ? oem.trim() : null,
    p_limit: limit,
    p_distributor_pct: Number.isFinite(distributorDiscountPct) ? distributorDiscountPct : 0,
    ...variantArgs(narrow),
  });
  if (error) throw new Error(error.message ?? "The cost picture could not be read.");
  return rows(data).map(toCostedHit);
}

/** Every month on file, newest first. No cost in any of it. */
export async function priceListHistory(company: string, oem?: string | null): Promise<PriceListRow[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("price_list_history", {
    p_company: company,
    p_oem: oem?.trim() ? oem.trim() : null,
  });
  if (error) throw new Error(error.message ?? "The price list history could not be read.");
  return rows(data).map(toListRow);
}

/** Make one month the live list for its OEM. Admin only, in the database. */
export async function activatePriceList(listId: string): Promise<void> {
  const { error } = await getDb().rpc("price_list_activate", { p_list: listId });
  if (error) throw new Error(error.message ?? "That list could not be made active.");
}

/* ── loading a month ─────────────────────────────────────────────────────
   The workbook goes to the server and is parsed there. The browser sends
   the file and renders the answer; it has no copy of the rules about what a
   price list row is. See api/lib/priceListSheet.mjs. */

export interface ColumnMapping {
  [field: string]: number;
}

export interface ParsedRow {
  sku: string;
  productName: string;
  category: string | null;
  licenceType: string | null;
  unit: string | null;
  resellerPrice: number;
  /** What the list says we actually pay, when it carried a DTP column.
   *  Null is not zero: it means the file did not say, and the typed
   *  distributor discount answers for that line instead. */
  dtp: number | null;
  currency: string;
  row: number;
}

export interface RowProblem {
  row: number;
  sku: string;
  productName: string;
  problem: string;
}

export interface PriceChange {
  change: "added" | "removed" | "changed";
  sku: string;
  product_name: string;
  was: number | null;
  now_is: number | null;
  change_pct: number | null;
}

/**
 * "Every sheet in the workbook", as the server expects it to be asked for.
 *
 * A sheet can be called anything, so the value meaning "all of them" has
 * to be one Excel will not allow as a sheet name. It forbids : \\ / ? * [ ]
 */
export const ALL_SHEETS = "*";

/** What one sheet contributed to a merged load. */
export interface SheetTally {
  name: string;
  itemCount: number;
  errorCount: number;
  mappingFrom?: string;
  skuFromLabels?: string[];
}

export interface UploadResult {
  /** mapping: say which column is which. preview: here is what I found.
   *  confirm: there are bad rows, say whether to go on. loaded: done. */
  stage: "mapping" | "preview" | "confirm" | "loaded";
  sheets?: string[];
  sheet?: string;
  headerRow?: number;
  headers?: string[];
  mapping?: ColumnMapping;
  /** Where the mapping came from: you, a past upload, or the headings. */
  mappingFrom?: string;
  /** Which mapped fields the SKU was built from. One of them normally; more
   *  when the SKU column alone does not tell two rows apart — a Microsoft
   *  list repeats its SkuId for every term the product is sold on. */
  skuFrom?: string[];
  /** The same, spelled as the headings in the file, for showing a person. */
  skuFromLabels?: string[];
  /** What each sheet contributed to a merged load. */
  perSheet?: SheetTally[];
  /** Sheets left out of a merged load, each with the reason. */
  skipped?: { name: string; why: string }[];
  /** True when two sheets named a SKU the same way and every SKU in the
   *  list therefore carries its sheet name in front of it. */
  qualifiedBySheet?: boolean;
  /** True when this load read every sheet rather than one. */
  allSheets?: boolean;
  missing?: string[];
  message?: string;
  itemCount?: number;
  errorCount?: number;
  truncated?: boolean;
  items?: ParsedRow[];
  errors?: RowProblem[];
  changes?: PriceChange[];
  changeCount?: number;
  changesUnavailable?: string | null;
  listId?: string | null;
  itemsLoaded?: number;
  replaced?: boolean;
  activated?: boolean;
}

export interface UploadRequest {
  company: string;
  oem: string;
  year: number;
  month: number;
  fileName: string;
  fileBase64: string;
  sheet?: string;
  headerRow?: number;
  mapping?: ColumnMapping;
  commit?: boolean;
  acceptErrors?: boolean;
  activate?: boolean;
}

/**
 * Send a workbook to be read, or to be loaded.
 *
 * The same call does both: without `commit` the answer is what the server
 * found, with it the rows are written. The file is re-sent on the commit
 * rather than held on the server between the two, so there is no
 * half-finished upload to expire, and the rows that get loaded are read
 * from the file the Admin is looking at.
 */
export async function uploadPriceList(req: UploadRequest): Promise<UploadResult> {
  if (!hasBackend()) throw new Error("Loading a price list needs the server. This preview has no backend.");
  const token = await fnToken();
  const resp = await fetch(fnPath("price-list-upload"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(req),
  });
  const body = (await resp.json().catch(() => ({}))) as UploadResult & { error?: string };

  /* 409 is not a failure: it is the server asking whether to go ahead with
     the rows it could read. */
  if (resp.status === 409 && body?.stage === "confirm") return body;
  if (!resp.ok) throw new Error(body?.error || `The server said ${resp.status}.`);
  return body;
}

/** A file as base64, without the data: prefix the reader puts on it. */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("That file could not be read."));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.replace(/^data:[^,]*,/, ""));
    };
    reader.readAsDataURL(file);
  });
}

/* ── the minimum margins ─────────────────────────────────────────────────
   Rules are read and written through the ordinary table endpoint, because
   the policies on oem_margin_rules already say who may: Admin and Manager
   can read, only an Admin can write. A margin rule is a cost secret — it
   is the other half of the arithmetic — which is why a Sales user asking
   for these gets an empty list rather than a redacted one. */

export interface MarginRuleRow {
  id: string;
  companyId: string;
  /** '*' means the company-wide default. */
  oem: string;
  category: string | null;
  sku: string | null;
  minMarginPct: number;
  updatedAt: string | null;
}

export function toMarginRule(row: Record<string, unknown>): MarginRuleRow {
  return {
    id: text(row.id),
    companyId: text(row.company_id),
    oem: text(row.oem),
    category: orNull(row.category),
    sku: orNull(row.sku),
    minMarginPct: num(row.min_margin_pct),
    updatedAt: orNull(row.updated_at),
  };
}

export async function marginRules(company: string): Promise<MarginRuleRow[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb()
    .from("oem_margin_rules")
    .select("id, company_id, oem, category, sku, min_margin_pct, updated_at")
    .eq("company_id", company);
  if (error) throw new Error(error.message ?? "The minimum margins could not be read.");
  /* Most specific first, which is the order they take effect in. */
  return rows(data)
    .map(toMarginRule)
    .sort((a, b) => rank(b) - rank(a) || a.oem.localeCompare(b.oem) || (a.category ?? "").localeCompare(b.category ?? ""));
}

const rank = (r: MarginRuleRow): number =>
  (r.sku ? 4 : 0) + (r.category ? 2 : 0) + (r.oem !== "*" ? 1 : 0);

export async function saveMarginRule(rule: {
  id?: string;
  company: string;
  oem: string;
  category?: string | null;
  sku?: string | null;
  minMarginPct: number;
}): Promise<void> {
  const row = {
    company_id: rule.company,
    oem: rule.oem.trim() || "*",
    category: rule.category?.trim() ? rule.category.trim() : null,
    sku: rule.sku?.trim() ? rule.sku.trim() : null,
    min_margin_pct: rule.minMarginPct,
    updated_at: new Date().toISOString(),
  };
  const db = getDb();
  const { error } = rule.id
    ? await db.from("oem_margin_rules").update(row).eq("id", rule.id)
    : await db.from("oem_margin_rules").insert(row);
  if (error) {
    /* The unique index is on (company, oem, category, sku), so the one
       collision worth naming is a rule that already exists. */
    const message = String(error.message ?? "");
    throw new Error(
      /duplicate key|unique/i.test(message)
        ? "There is already a rule for that OEM, category and SKU. Edit that one instead."
        : message || "That rule could not be saved.",
    );
  }
}

export async function deleteMarginRule(id: string): Promise<void> {
  const { error } = await getDb().from("oem_margin_rules").delete().eq("id", id);
  if (error) throw new Error(error.message ?? "That rule could not be removed.");
}

/* THE DISCOUNT APPROVAL CALLS WERE HERE — asking for one, listing them,
   deciding, withdrawing, and the mail that told the salesperson the
   answer. Removed on instruction, with the screens that called them. The
   database functions behind them are dropped in
   supabase/079_drop_discount_approval.sql, and the records they wrote are
   kept. The price book itself, its minimums and its reports are
   untouched. */

/* ── the reports ─────────────────────────────────────────────────────────
   All three refuse anybody but Admin and Manager, in the function. Three
   of their four columns are statements about the cost. */

export interface SellerRow {
  ownerId: string;
  seller: string;
  quotes: number;
  quotedValue: number;
  approvalsRequested: number;
  approvalsApproved: number;
  approvalsRejected: number;
}

export interface OemMarginRow {
  oem: string;
  lines: number;
  quotes: number;
  revenue: number;
  cost: number;
  /** Of the sale — what the CRM's other margin figures mean. */
  marginPct: number | null;
  /** Over the cost — what the minimum margin means. */
  markupPct: number | null;
}

export interface ThinDealRow {
  quoteId: string;
  quoteNumber: string | null;
  customer: string | null;
  seller: string;
  revenue: number;
  cost: number;
  marginPct: number | null;
  status: string | null;
}

export interface RepriceRow {
  quoteId: string;
  quoteNumber: string | null;
  ownerId: string;
  period: string;
  status: string | null;
  pricedUntil: string | null;
}

const maybeNum = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));

export async function sellerReport(company: string, from?: string | null, to?: string | null): Promise<SellerRow[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("report_quotes_by_seller", {
    p_company: company, p_from: from ?? null, p_to: to ?? null,
  });
  if (error) throw new Error(error.message ?? "That report could not be read.");
  return rows(data).map((r) => ({
    ownerId: text(r.owner_id),
    seller: text(r.seller),
    quotes: num(r.quotes),
    quotedValue: num(r.quoted_value),
    approvalsRequested: num(r.approvals_requested),
    approvalsApproved: num(r.approvals_approved),
    approvalsRejected: num(r.approvals_rejected),
  }));
}

export async function oemMarginReport(
  company: string, distributorPct: number, from?: string | null, to?: string | null,
): Promise<OemMarginRow[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("report_margin_by_oem", {
    p_company: company, p_from: from ?? null, p_to: to ?? null,
    p_distributor_pct: Number.isFinite(distributorPct) ? distributorPct : 0,
  });
  if (error) throw new Error(error.message ?? "That report could not be read.");
  return rows(data).map((r) => ({
    oem: text(r.oem),
    lines: num(r.lines),
    quotes: num(r.quotes),
    revenue: num(r.revenue),
    cost: num(r.cost),
    marginPct: maybeNum(r.margin_pct),
    markupPct: maybeNum(r.markup_pct),
  }));
}

export async function thinnestDeals(
  company: string, distributorPct: number, from?: string | null, to?: string | null, limit = 20,
): Promise<ThinDealRow[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("report_thinnest_deals", {
    p_company: company, p_from: from ?? null, p_to: to ?? null,
    p_distributor_pct: Number.isFinite(distributorPct) ? distributorPct : 0,
    p_limit: limit,
  });
  if (error) throw new Error(error.message ?? "That report could not be read.");
  return rows(data).map((r) => ({
    quoteId: text(r.quote_id),
    quoteNumber: orNull(r.quote_number),
    customer: orNull(r.customer),
    seller: text(r.seller),
    revenue: num(r.revenue),
    cost: num(r.cost),
    marginPct: maybeNum(r.margin_pct),
    status: orNull(r.status),
  }));
}

/**
 * Quotations still priced from a month that has ended.
 *
 * Members, not just the privileged: it names documents and months and
 * carries no cost, and the person who has to reprice one is the
 * salesperson who raised it.
 */
export async function quotesNeedingReprice(company: string, today: string): Promise<RepriceRow[]> {
  if (!hasBackend() || !company) return [];
  const { data, error } = await getDb().rpc("quotes_needing_reprice", {
    p_company: company, p_today: today,
  });
  if (error) throw new Error(error.message ?? "That could not be read.");
  return rows(data).map((r) => ({
    quoteId: text(r.quote_id),
    quoteNumber: orNull(r.quote_number),
    ownerId: text(r.owner_id),
    period: text(r.period),
    status: orNull(r.status),
    pricedUntil: orNull(r.priced_until),
  }));
}
