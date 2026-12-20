import { getDb, hasBackend } from "./backend";
import { vendorLabel, type Vendor } from "../domain/purchasing/vendor";

/**
 * The supplier master, stored.
 *
 * EVERYTHING BUT THE KEYS LIVES IN `data`. supabase/080 gives the table
 * id, owner, company and a jsonb blob — deliberately, because a supplier
 * record grows fields (brands, terms, lead time, more contacts) far
 * faster than a purchase order does, and a migration per field is a
 * migration nobody writes. The shape is owned by domain/purchasing/vendor
 * and the round trip through here is tested rather than assumed.
 *
 * A SUPPLIER IS THE COMPANY'S. Every member reads the whole list — see
 * the policies in 080. `ownerId` records who first entered it, which is
 * useful to ask and is NOT a visibility rule.
 *
 * NOTHING IS DELETED by an ordinary user: the delete policy is
 * privileged-only, and the screen retires a supplier instead. A
 * distributor on three years of purchase orders must not vanish because
 * somebody stopped using them.
 */

const str = (v: unknown): string => String(v ?? "");

interface Row {
  id: string;
  owner_id: string;
  company_id: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

/** The storage contract, exported so it can be tested without a database. */
export function vendorFromRow(r: Record<string, unknown>): Vendor {
  const row = r as unknown as Row;
  const data = (row.data ?? {}) as Record<string, unknown>;
  return {
    /* The keys come from the COLUMNS, never from the blob: a blob that
       disagrees with its own row's id is how a save overwrites the wrong
       supplier. */
    ...(data as Partial<Vendor>),
    id: str(row.id),
    ownerId: str(row.owner_id),
    name: str(data["name"]),
    contacts: Array.isArray(data["contacts"]) ? (data["contacts"] as Vendor["contacts"]) : [],
    brands: Array.isArray(data["brands"]) ? (data["brands"] as string[]).map(str).filter(Boolean) : [],
    active: data["active"] !== false,
    createdAt: Date.parse(str(row.created_at)) || undefined,
    updatedAt: Date.parse(str(row.updated_at)) || undefined,
  };
}

export function vendorToRow(v: Vendor, companyId: string | null): Record<string, unknown> {
  /* The keys are columns and must not be duplicated into the blob, where
     a stale copy would outlive an edit. Everything else goes in. */
  const { id, ownerId, createdAt, updatedAt, ...rest } = v;
  return {
    id,
    owner_id: ownerId,
    ...(companyId ? { company_id: companyId } : {}),
    data: { ...rest, name: str(v.name).trim() },
    updated_at: new Date().toISOString(),
  };
}

/** The demo workspace's own, so a preview shows the screen working. */
let demo: Vendor[] | null = null;

/** Seeded once, from whatever the preview build hands us. */
export function seedDemoVendors(rows: Vendor[]): void {
  if (!hasBackend()) demo = rows.map((v) => ({ ...v }));
}

export const vendorsAvailable = (): boolean => hasBackend();

const byName = (a: Vendor, b: Vendor): number =>
  vendorLabel(a).localeCompare(vendorLabel(b), undefined, { sensitivity: "base" });

/** Every supplier in the company, by name. */
export async function listVendors(companyId: string | null): Promise<Vendor[]> {
  if (!hasBackend()) return (demo ?? []).map((v) => ({ ...v })).sort(byName);
  let q = getDb().from("vendors").select("*").limit(2000);
  if (companyId) q = q.eq("company_id", companyId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data as Record<string, unknown>[] | null) ?? []).map(vendorFromRow).sort(byName);
}

export async function saveVendor(vendor: Vendor, companyId: string | null): Promise<Vendor> {
  const clean: Vendor = { ...vendor, name: str(vendor.name).trim() };
  if (!hasBackend()) {
    demo = demo ?? [];
    const at = demo.findIndex((v) => v.id === clean.id);
    const saved = { ...clean, updatedAt: Date.now() };
    if (at >= 0) demo[at] = saved; else demo.unshift(saved);
    return { ...saved };
  }
  const { data, error } = await getDb()
    .from("vendors")
    .upsert(vendorToRow(clean, companyId))
    .select()
    .single();
  if (error) throw new Error(readableVendorError(error.message));
  return vendorFromRow(data as Record<string, unknown>);
}

/**
 * Retiring a supplier, which is not deleting one.
 *
 * Three years of purchase orders name them. The record stays and stops
 * being offered; the database's delete policy is privileged-only for the
 * same reason, so this is also the only thing most people CAN do.
 */
export async function retireVendor(vendor: Vendor, companyId: string | null): Promise<Vendor> {
  return saveVendor({ ...vendor, active: false }, companyId);
}

export async function reinstateVendor(vendor: Vendor, companyId: string | null): Promise<Vendor> {
  return saveVendor({ ...vendor, active: true }, companyId);
}

/** Postgres speaks in constraint names; people do not. */
function readableVendorError(message: string): string {
  if (/duplicate key|unique/i.test(message)) {
    return "A supplier with that id already exists.";
  }
  if (/row-level security|permission denied/i.test(message)) {
    return "You do not have permission to change the supplier list.";
  }
  return message;
}
