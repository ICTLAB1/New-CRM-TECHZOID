import { getDb, hasBackend } from "./backend";
import type { LineCost } from "../domain/margin/costs";

/**
 * What a document's lines cost us.
 *
 * ADMIN ONLY, AND NOT BECAUSE THIS FILE SAYS SO. The policy on
 * `line_costs` serves an Admin of the company and nobody else — see
 * supabase/086_line_costs.sql and the proof beside it, which checks the
 * refusal as the salesperson who owns the document. So there is no role
 * check in this file at all: a non-Admin's query is answered with an
 * empty list by the database itself, and an empty list is exactly what
 * the margin code already knows how to report honestly.
 *
 * That is deliberate. A role check written here would be a SECOND place
 * that decides who may see cost, and the moment there are two they can
 * disagree — usually by one of them being relaxed for a reason that made
 * sense at the time. There is one gate, it is in the database, and this
 * file is only a way of knocking on it.
 */

export type CostDocType = "quote" | "proforma" | "order" | "invoice";

interface CostRow {
  doc_type: string;
  doc_id: string;
  line_id: string;
  unit_cost: number | string;
  currency: string | null;
}

const toCost = (r: CostRow): LineCost => ({
  lineId: String(r.line_id),
  unitCost: Number(r.unit_cost) || 0,
  currency: String(r.currency ?? "INR"),
});

/**
 * The costs on one document.
 *
 * Returns [] for a user the database will not serve, which is
 * indistinguishable — on purpose — from a document nobody has costed.
 * Neither case is an error and neither should look like one on screen.
 */
export async function loadLineCosts(
  docType: CostDocType,
  docId: string,
): Promise<LineCost[]> {
  if (!hasBackend() || !docId) return [];
  const { data, error } = await getDb()
    .from("line_costs")
    .select("doc_type, doc_id, line_id, unit_cost, currency")
    .eq("doc_type", docType)
    .eq("doc_id", docId);

  /* A REFUSAL IS NOT A CRASH. Row-level security answers a forbidden
     select with no rows rather than an error, but a misconfigured grant
     can still come back as one — and a salesperson meeting a red error
     box on a quotation they are allowed to edit would be told, loudly,
     that there is something here they are not allowed to see. That is
     the opposite of keeping it quiet. */
  if (error) return [];
  return ((data as CostRow[] | null) ?? []).map(toCost);
}

/**
 * Set or clear what one line cost.
 *
 * A blank clears the row rather than storing a zero: zero is a price, and
 * a line that genuinely cost nothing is a different claim from a line
 * nobody has costed. The margin domain draws that distinction and this
 * keeps it drawable from the UI.
 *
 * Throws on refusal, unlike the read. Here somebody has typed a figure
 * and pressed something, and silently discarding it would leave them
 * looking at a number that is not stored anywhere.
 */
export async function setLineCost(
  docType: CostDocType,
  docId: string,
  lineId: string,
  unitCost: number | null,
  currency: string,
): Promise<void> {
  if (!hasBackend() || !docId || !lineId) return;

  if (unitCost === null) {
    const { error } = await getDb()
      .from("line_costs")
      .delete()
      .eq("doc_type", docType)
      .eq("doc_id", docId)
      .eq("line_id", lineId);
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await getDb()
    .from("line_costs")
    .upsert({
      doc_type: docType,
      doc_id: docId,
      line_id: lineId,
      unit_cost: unitCost,
      currency,
      updated_at: new Date().toISOString(),
    }, { onConflict: "doc_type,doc_id,line_id" });
  if (error) throw new Error(error.message);
}

/**
 * The costs on many documents at once, for the profit report.
 *
 * One query rather than one per document: a year of won deals is a few
 * hundred documents, and a few hundred round trips is a report nobody
 * waits for.
 */
export async function loadCostsForDocuments(
  docType: CostDocType,
  docIds: readonly string[],
): Promise<Map<string, LineCost[]>> {
  const out = new Map<string, LineCost[]>();
  const ids = [...new Set(docIds.filter(Boolean))];
  if (!hasBackend() || ids.length === 0) return out;

  const { data, error } = await getDb()
    .from("line_costs")
    .select("doc_type, doc_id, line_id, unit_cost, currency")
    .eq("doc_type", docType)
    .in("doc_id", ids);
  if (error) return out;

  for (const row of (data as CostRow[] | null) ?? []) {
    const key = String(row.doc_id);
    const list = out.get(key) ?? [];
    list.push(toCost(row));
    out.set(key, list);
  }
  return out;
}
