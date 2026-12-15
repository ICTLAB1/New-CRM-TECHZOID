import { getDb, hasBackend } from "./backend";
import { fnPath, fnToken } from "./functions";
import type { PoApprovalState } from "../domain/purchasing/poApproval";

/**
 * Asking for, and deciding, approval on a purchase order.
 *
 * THIN ON PURPOSE. Every rule — who may ask, who may decide, whether the
 * order changed since it was read — is in the three database functions
 * this calls, because that is the only place a browser cannot argue with
 * them. See supabase/077_po_approval.sql. What is here is the shape of
 * the rows and the sentences a person reads when the database says no.
 */

const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

const rows = (data: unknown): Record<string, unknown>[] =>
  Array.isArray(data) ? (data as Record<string, unknown>[]) : [];

export interface PoApprovalRow {
  id: string;
  poId: string;
  poNumber: string;
  requestedBy: string;
  requestedAt: string;
  requestNote: string;
  state: "pending" | "approved" | "rejected" | "withdrawn";
  decidedBy: string;
  decidedAt: string;
  decisionNote: string;
}

const COLUMNS =
  "id, po_id, po_number, requested_by, requested_at, request_note, state, "
  + "decided_by, decided_at, decision_note";

function toRow(row: Record<string, unknown>): PoApprovalRow {
  const state = text(row["state"]);
  return {
    id: text(row["id"]),
    poId: text(row["po_id"]),
    poNumber: text(row["po_number"]),
    requestedBy: text(row["requested_by"]),
    requestedAt: text(row["requested_at"]),
    requestNote: text(row["request_note"]),
    state: state === "approved" || state === "rejected" || state === "withdrawn"
      ? state : "pending",
    decidedBy: text(row["decided_by"]),
    decidedAt: text(row["decided_at"]),
    decisionNote: text(row["decision_note"]),
  };
}

/**
 * Send a purchase order to an Admin.
 *
 * NO AMOUNT IS SENT. The function reads the order out of the table and
 * fingerprints it itself — an amount supplied by the browser is an
 * amount the browser chose, and a request reading "₹10,000" against an
 * order for ₹10,00,000 is the exact thing this feature exists to stop.
 *
 * Returns the request's id. When the person asking is an Admin it comes
 * back already approved, under their own name: they are the approving
 * authority, and a single-Admin company that had to wait for a second
 * Admin could never issue a purchase order at all.
 */
export async function requestPoApproval(poId: string, note?: string | null): Promise<string> {
  if (!hasBackend()) throw new Error("Sending for approval needs the server. This preview has no backend.");
  const { data, error } = await getDb().rpc("request_po_approval", {
    p_po: poId,
    p_note: note ?? null,
  });
  if (error) throw new Error(error.message || "That purchase order could not be sent for approval.");
  return text(data);
}

/** Approve or reject. A rejection has to say why — the server insists too. */
export async function decidePoApproval(
  approvalId: string,
  decision: "approved" | "rejected",
  note?: string | null,
): Promise<void> {
  const { error } = await getDb().rpc("decide_po_approval", {
    p_approval: approvalId,
    p_decision: decision,
    p_note: note ?? null,
  });
  if (error) throw new Error(error.message || "That decision could not be recorded.");
}

/** Take a request back off the Admin's desk. The order returns to a draft. */
export async function withdrawPoApproval(approvalId: string): Promise<void> {
  const { error } = await getDb().rpc("withdraw_po_approval", { p_approval: approvalId });
  if (error) throw new Error(error.message || "That request could not be withdrawn.");
}

/**
 * The requests this person may see.
 *
 * One query for everybody, and the policy decides what comes back: a
 * salesperson sees their own, an Admin or Manager sees the company's.
 * Writing two queries and choosing between them in the browser would
 * mean the browser deciding who sees what, which it does not get to do.
 */
export async function poApprovalQueue(
  company: string,
  state: "pending" | "all" = "pending",
): Promise<PoApprovalRow[]> {
  if (!hasBackend() || !company) return [];
  let q = getDb().from("purchase_order_approvals").select(COLUMNS).eq("company_id", company);
  if (state === "pending") q = q.eq("state", "pending");
  const { data, error } = await q.order("requested_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message || "The approvals could not be read.");
  return rows(data).map(toRow);
}

/**
 * The requests against ONE order, newest first.
 *
 * Not a filter over the company's queue. That query is capped — it has
 * to be — so on a company with a few hundred approvals behind it the
 * request belonging to an older order simply is not in the page that
 * came back, and the screen then shows no Withdraw button on a pending
 * order and no reason on a rejected one. Asking the database for the
 * order's own rows cannot go quietly wrong that way, and it is the
 * cheaper question.
 */
export async function poRequestsFor(poId: string): Promise<PoApprovalRow[]> {
  if (!hasBackend() || !poId) return [];
  const { data, error } = await getDb()
    .from("purchase_order_approvals")
    .select(COLUMNS)
    .eq("po_id", poId)
    .order("requested_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message || "The approvals could not be read.");
  return rows(data).map(toRow);
}

/** How many are waiting, for the badge on the menu. */
export async function pendingPoApprovalCount(company: string): Promise<number> {
  try {
    return (await poApprovalQueue(company, "pending")).length;
  } catch {
    /* A badge is not worth an error page. */
    return 0;
  }
}

/**
 * Tell the people who should hear.
 *
 * THE SERVER PICKS THE RECIPIENTS, from the approval's own id — a
 * browser that could name the addresses could email anybody on the
 * company's mailbox. All this hands over is which request it is.
 *
 * NEVER THROWS. The approval is recorded either way: an email that will
 * not send is worth reporting and is not worth undoing a decision over.
 */
export async function notifyPoApproval(approvalId: string): Promise<{ sent: number; reason?: string }> {
  if (!hasBackend()) return { sent: 0, reason: "no backend" };
  try {
    const token = await fnToken();
    const resp = await fetch(fnPath("po-approval-notify"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ approvalId }),
    });
    const body = (await resp.json().catch(() => ({}))) as { sent?: number; reason?: string; error?: string };
    if (!resp.ok) return { sent: 0, reason: body?.error || `the server said ${resp.status}` };
    return { sent: Number(body?.sent ?? 0), reason: body?.reason };
  } catch (e) {
    return { sent: 0, reason: (e as Error)?.message || "the notification could not be sent" };
  }
}

/**
 * The approval columns of one order, read back.
 *
 * The editor holds its own copy of the document, so after a decision it
 * has to be told what the row now says. Reading it back rather than
 * assuming the decision took is the honest version: if the database
 * refused for a reason the browser did not anticipate, the screen shows
 * what is actually recorded.
 */
export async function readPoApproval(poId: string): Promise<{
  approvalState: string;
  approvedAt: string | null;
  approvalRef: string | null;
  approvedByName: string | null;
}> {
  const { data, error } = await getDb()
    .from("purchase_orders")
    .select("approval_state, approved_at, approval_ref, approved_by_name")
    .eq("id", poId)
    .maybeSingle();
  if (error) throw new Error(error.message || "That purchase order could not be read.");
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    approvalState: text(row["approval_state"]) || "draft",
    approvedAt: row["approved_at"] ? text(row["approved_at"]) : null,
    approvalRef: row["approval_ref"] ? text(row["approval_ref"]) : null,
    approvedByName: row["approved_by_name"] ? text(row["approved_by_name"]) : null,
  };
}

/**
 * The orders behind a queue of requests.
 *
 * The approval row deliberately carries no amount — see
 * requestPoApproval — so the Admin's screen reads the live purchase
 * order and totals it with the same arithmetic the editor used. One
 * query for the lot rather than one per row.
 */
export async function readPurchaseOrders(
  ids: readonly string[],
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!hasBackend() || !ids.length) return out;
  const { data, error } = await getDb()
    .from("purchase_orders")
    .select("id, owner_id, data")
    .in("id", [...new Set(ids)]);
  if (error) throw new Error(error.message || "Those purchase orders could not be read.");
  for (const row of rows(data)) {
    out.set(text(row["id"]), (row["data"] ?? {}) as Record<string, unknown>);
  }
  return out;
}

/**
 * The orders that were already out when approval was introduced.
 *
 * ONE SWEEP, ONCE, AND IT CANNOT COME BACK. The cut-off was fixed when
 * migration 078 ran: an order raised a minute afterwards is outside it
 * for ever, so this is not a bulk approve button wearing a different
 * label. It takes only orders whose status says they went to a supplier
 * — a draft from before the cut-off is still a draft nobody committed
 * to — and every row it writes says on its face that it was authorised
 * in bulk and not reviewed one by one.
 *
 * It runs as the Admin who presses it, so the name on the record is the
 * person who gave the instruction.
 */
export async function legacyPoCount(): Promise<number> {
  if (!hasBackend()) return 0;
  const { data, error } = await getDb().rpc("legacy_po_count");
  if (error) return 0;
  return Number(data ?? 0);
}

export async function grandfatherPoApprovals(): Promise<number> {
  const { data, error } = await getDb().rpc("grandfather_po_approvals");
  if (error) throw new Error(error.message || "Those orders could not be authorised.");
  return Number(data ?? 0);
}

/** The live request against one order, if there is one. */
export function openRequestFor(queue: readonly PoApprovalRow[], poId: string): PoApprovalRow | null {
  return queue.find((r) => r.poId === poId && r.state === "pending") ?? null;
}

/**
 * What the database's refusal should say on screen.
 *
 * Postgres raises these in lower case with no full stop, which reads as
 * a crash rather than as an answer. The ones a person can actually hit
 * are rewritten; anything else is passed through, because inventing a
 * friendly sentence for an error nobody predicted hides what happened.
 */
export function approvalErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const said = raw.toLowerCase();

  if (said.includes("only an admin")) {
    return "Only an Admin can approve a purchase order.";
  }
  if (said.includes("changed after it was sent")) {
    return "This purchase order changed after it was sent for approval, so it can't be approved as it stands. Ask for approval again.";
  }
  if (said.includes("already with an admin")) {
    return "This purchase order is already with an Admin.";
  }
  if (said.includes("already approved")) {
    return "This purchase order is already approved.";
  }
  if (said.includes("not your purchase order")) {
    return "That purchase order belongs to somebody else.";
  }
  if (said.includes("no lines")) {
    return "Add at least one line before sending this for approval.";
  }
  if (said.includes("who the supplier is")) {
    return "Fill in the supplier before sending this for approval.";
  }
  if (said.includes("say why it is rejected")) {
    return "Say why you're rejecting it, so it can be put right.";
  }
  return raw || "That didn't work.";
}

export type { PoApprovalState };
