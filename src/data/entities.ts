/** The per-record tables. Each row is owned by one salesperson (owner_id);
 *  all business fields live in a `data` jsonb column, in the same camelCase
 *  shape the app uses. */
export const ENTITY_TABLES = [
  "customers", "quotes", "orders", "challans", "proformas", "subscriptions",
  "purchase_orders", "invoices",
] as const;

export type EntityTable = (typeof ENTITY_TABLES)[number];

/** Every stored record carries at least these. */
export interface EntityBase {
  id: string;
  ownerId: string;
  customerId?: string | null;
  quoteId?: string | null;
  orderId?: string | null;
}

/** Columns promoted out of the jsonb blob into real columns, per table, so
 *  Postgres can index and join on them. Must match the live schema exactly. */
export const ENTITY_EXTRA_COLS: Record<EntityTable, (it: EntityBase) => Record<string, string | null>> = {
  customers: () => ({}),
  quotes: (it) => ({ customer_id: it.customerId || null }),
  orders: (it) => ({ customer_id: it.customerId || null, quote_id: it.quoteId || null }),
  challans: (it) => ({ order_id: it.orderId || null }),
  proformas: (it) => ({ customer_id: it.customerId || null, quote_id: it.quoteId || null }),
  subscriptions: (it) => ({ customer_id: it.customerId || null, order_id: it.orderId || null }),
  /* customer_id means the DROP-SHIP destination here, not the counterparty:
     it is set only when goods go straight to an end customer. */
  purchase_orders: (it) => ({ customer_id: it.customerId || null }),
  /* quote_id carries the proforma or quotation this invoice was raised
     from, so a query about a figure traces back to what was agreed. */
  invoices: (it) => ({ customer_id: it.customerId || null, quote_id: it.quoteId || null }),
};

/**
 * Columns to SELECT beyond the usual three, per table.
 *
 * A purchase order's approval lives in real columns rather than in the
 * jsonb, and it has to: `authenticated` is granted no privilege on them,
 * so a browser cannot write itself an approval — see 077. The blob is
 * the one thing the browser does write, which is exactly why the
 * approval is not kept there.
 */
export const ENTITY_READ_COLS: Partial<Record<EntityTable, readonly string[]>> = {
  purchase_orders: [
    "approval_state", "approved_at", "approval_ref", "approved_by_name",
  ],
};

/** The item fields those columns become, and which `data` must never carry. */
export const APPROVAL_FIELDS = [
  "approvalState", "approvedAt", "approvalRef", "approvedByName",
] as const;

export function selectFor(table: EntityTable): string {
  return ["id", "owner_id", "data", ...(ENTITY_READ_COLS[table] ?? [])].join(", ");
}

export interface EntityRow {
  id: string;
  owner_id: string;
  data: Record<string, unknown>;
  approval_state?: string | null;
  approved_at?: string | null;
  approval_ref?: string | null;
  approved_by_name?: string | null;
}

export function rowToItem<T extends EntityBase>(row: EntityRow): T {
  const item: Record<string, unknown> = { ...row.data, id: row.id, ownerId: row.owner_id };
  /* Only when the row actually carried them: every other table selects
     three columns and must not grow four undefined keys, which would
     make every record differ from the copy held in memory and rewrite
     the whole table on the next save. */
  if ("approval_state" in row) {
    item.approvalState = row.approval_state ?? "draft";
    item.approvedAt = row.approved_at ?? null;
    item.approvalRef = row.approval_ref ?? null;
    item.approvedByName = row.approved_by_name ?? null;
  }
  return item as T;
}

/**
 * The blob to save, with the approval fields taken back out.
 *
 * They arrive on the item because rowToItem put them there for the
 * screens to read. Writing them back into `data` would leave a second,
 * browser-writable copy of "this was approved" sitting beside the real
 * one — which is the whole thing 077 exists to prevent. The columns are
 * not in the UPDATE grant either, so this is belt as well as braces.
 */
export function dataToSave(item: Record<string, unknown>): Record<string, unknown> {
  const out = { ...item };
  for (const field of APPROVAL_FIELDS) delete out[field];
  return out;
}
