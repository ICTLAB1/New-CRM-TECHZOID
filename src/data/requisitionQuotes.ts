import { getDb, hasBackend } from "./backend";
import type { VendorQuote } from "../domain/purchasing/requisition";

/**
 * What the suppliers answered, read back for the comparison.
 *
 * ── THE LATEST REVISION WINS, AND ONLY THE LATEST ────────────────────
 *
 * A supplier may answer twice: a correction, a sharpened price after a
 * phone call. Every revision stays on the table, because "they quoted
 * higher on Tuesday" is a fact somebody will want — but comparing an
 * old revision against a new one from somebody else would compare two
 * different conversations. One row per supplier reaches the matrix, and
 * it is their newest.
 *
 * ── WHO MAY READ THEM ────────────────────────────────────────────────
 *
 * These are costs. The table's policy is Admin and Manager only, the
 * same rule as the costed price book and the margin reports, so a
 * salesperson's read comes back empty rather than wrong. Nothing in this
 * module tries to soften that.
 */

const str = (v: unknown): string => String(v ?? "");

export interface StoredQuote extends VendorQuote {
  /** The row, so an award can be written against it. */
  id: string;
  revision: number;
  /** It came in after the reply-by date, and says so on screen. */
  late: boolean;
  /** Who signed it, as they typed it. */
  contactName?: string;
  awardedAt?: string;
}

interface Row {
  id: string;
  vendor_id: string;
  data: Record<string, unknown> | null;
  revision: number;
  awarded_at: string | null;
  submitted_at: string;
}

export const quotesAvailable = (): boolean => hasBackend();

function fromRow(r: Row): StoredQuote {
  const data = (r.data ?? {}) as Partial<VendorQuote> & { late?: boolean; contactName?: string };
  return {
    ...data,
    id: str(r.id),
    vendorId: str(r.vendor_id),
    vendorName: str(data.vendorName) || str(r.vendor_id),
    revision: Number(r.revision) || 1,
    late: data.late === true,
    contactName: data.contactName ? str(data.contactName) : undefined,
    awardedAt: r.awarded_at ?? undefined,
    lines: Array.isArray(data.lines) ? data.lines : [],
    submittedAt: Date.parse(str(r.submitted_at)) || undefined,
  };
}

/**
 * Every supplier's newest answer to one requirement.
 *
 * Ordered newest first by the database and reduced here, rather than
 * asked for with a window function: the number of suppliers on one
 * requirement is small, and the rule stays where it can be read.
 */
export async function quotesFor(requisitionId: string): Promise<StoredQuote[]> {
  if (!hasBackend()) return [];
  const { data, error } = await getDb()
    .from("requisition_quotes")
    .select("id, vendor_id, data, revision, awarded_at, submitted_at")
    .eq("requisition_id", requisitionId)
    .order("revision", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);

  const best = new Map<string, StoredQuote>();
  for (const row of ((data as Row[] | null) ?? [])) {
    const quote = fromRow(row);
    const seen = best.get(quote.vendorId);
    if (!seen || quote.revision > seen.revision) best.set(quote.vendorId, quote);
  }
  return [...best.values()].sort((a, b) => a.vendorName!.localeCompare(b.vendorName!));
}

/**
 * Mark the quotes a purchase order came out of.
 *
 * WRITTEN AFTER THE ORDERS EXIST, never before. The order is the thing
 * that commits this company to the money; the mark is a record of why
 * it was raised. Marking first and failing to raise would leave a
 * requirement that says it was awarded with nothing to show for it.
 *
 * A targeted update, and it throws when no row comes back — row-level
 * security refusing the write is silent otherwise, and a silent refusal
 * here means the comparison goes on offering an award that was already
 * made.
 */
export async function markQuotesAwarded(ids: readonly string[], userId: string): Promise<void> {
  const wanted = [...new Set(ids.map((i) => str(i).trim()).filter(Boolean))];
  if (!hasBackend() || wanted.length === 0) return;
  const { data, error } = await getDb()
    .from("requisition_quotes")
    .update({ awarded_at: new Date().toISOString(), awarded_by: userId })
    .in("id", wanted)
    .select("id");
  if (error) throw new Error(error.message);
  const back = ((data as { id: string }[] | null) ?? []).length;
  if (back < wanted.length) {
    throw new Error("The purchase orders were raised, but the quotes could not be marked as awarded.");
  }
}
