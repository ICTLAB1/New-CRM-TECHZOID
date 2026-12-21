import { getDb, hasBackend } from "./backend";
import { supabaseToken } from "./apiClient";
import type { Requisition, RequisitionState } from "../domain/purchasing/requisition";

/**
 * Requirements, stored.
 *
 * The lines live in the row's `data` blob and the things that get
 * queried — state, the reply-by date, the customer — are columns, as
 * supabase/080 lays it out.
 *
 * SENDING IS NOT DONE FROM HERE. Each vendor's link carries a secret
 * that is minted and hashed server-side, so the send goes through
 * /api/requisition-send. This module raises, reads and edits; it never
 * writes requisition_vendors.
 */

const str = (v: unknown): string => String(v ?? "");

interface Row {
  id: string;
  owner_id: string;
  company_id: string | null;
  number: string | null;
  state: string;
  customer_id: string | null;
  data: Record<string, unknown> | null;
  closes_at: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

const STATES = new Set<RequisitionState>(["draft", "sent", "closed", "awarded", "cancelled"]);

export function reqFromRow(r: Record<string, unknown>): Requisition {
  const row = r as unknown as Row;
  const data = (row.data ?? {}) as Record<string, unknown>;
  const state = str(row.state) as RequisitionState;
  return {
    ...(data as Partial<Requisition>),
    id: str(row.id),
    ownerId: str(row.owner_id),
    number: str(row.number),
    state: STATES.has(state) ? state : "draft",
    customerId: row.customer_id ? str(row.customer_id) : null,
    closesAt: row.closes_at ? str(row.closes_at).slice(0, 10) : "",
    lines: Array.isArray(data["lines"]) ? (data["lines"] as Requisition["lines"]) : [],
    createdAt: Date.parse(str(row.created_at)) || undefined,
    updatedAt: Date.parse(str(row.updated_at)) || undefined,
  };
}

export function reqToRow(req: Requisition, companyId: string | null): Record<string, unknown> {
  const { id, ownerId, number, state, customerId, closesAt, createdAt, updatedAt, ...rest } = req;
  return {
    id,
    owner_id: ownerId,
    ...(companyId ? { company_id: companyId } : {}),
    number: str(number).trim() || null,
    state: STATES.has(state as RequisitionState) ? state : "draft",
    customer_id: customerId || null,
    closes_at: /^\d{4}-\d{2}-\d{2}$/.test(str(closesAt)) ? closesAt : null,
    data: { ...rest, lines: req.lines ?? [] },
    updated_at: new Date().toISOString(),
  };
}

/** The demo workspace's own, so a preview shows the screen working. */
let demo: Requisition[] | null = null;

export const requisitionsAvailable = (): boolean => hasBackend();

export function blankRequisition(ownerId: string, id: string, today: string): Requisition {
  return {
    id, ownerId, state: "draft", date: today, closesAt: "",
    lines: [], currency: "INR", notes: "", privateNotes: "",
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

export async function listRequisitions(companyId: string | null): Promise<Requisition[]> {
  if (!hasBackend()) return (demo ?? []).map((r) => ({ ...r }));
  let q = getDb().from("requisitions").select("*").order("created_at", { ascending: false }).limit(500);
  if (companyId) q = q.eq("company_id", companyId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data as Record<string, unknown>[] | null) ?? []).map(reqFromRow);
}

export async function saveRequisition(req: Requisition, companyId: string | null): Promise<Requisition> {
  if (!hasBackend()) {
    demo = demo ?? [];
    const at = demo.findIndex((r) => r.id === req.id);
    const saved = { ...req, updatedAt: Date.now() };
    if (at >= 0) demo[at] = saved; else demo.unshift(saved);
    return { ...saved };
  }
  const { data, error } = await getDb()
    .from("requisitions").upsert(reqToRow(req, companyId)).select().single();
  if (error) throw new Error(error.message);
  return reqFromRow(data as Record<string, unknown>);
}

/** Who has been asked, and whether they have answered. */
export interface Invite {
  vendorId: string;
  sentTo?: string;
  sentAt?: string;
  openedAt?: string;
  respondedAt?: string;
}

export async function invitesFor(requisitionId: string): Promise<Invite[]> {
  if (!hasBackend()) return [];
  const { data, error } = await getDb()
    .from("requisition_vendors")
    .select("vendor_id, sent_to, sent_at, opened_at, responded_at")
    .eq("requisition_id", requisitionId);
  if (error) throw new Error(error.message);
  type R = { vendor_id: string; sent_to: string | null; sent_at: string | null; opened_at: string | null; responded_at: string | null };
  return ((data as R[] | null) ?? []).map((r) => ({
    vendorId: str(r.vendor_id),
    sentTo: r.sent_to ?? undefined,
    sentAt: r.sent_at ?? undefined,
    openedAt: r.opened_at ?? undefined,
    respondedAt: r.responded_at ?? undefined,
  }));
}

export interface SentResult {
  vendorId: string;
  vendorName: string;
  emailed: string[];
  reached: boolean;
  problems: string[];
}

export interface SendOutcome {
  summary: string;
  results: SentResult[];
  unreachable: string[];
  whatsapp: { vendorId: string; vendorName: string; phone: string; text: string; link: string }[];
  linksWorked: boolean;
}

/**
 * Send it. The server mints each vendor's link, so this is a call and
 * not a write — see netlify/functions/requisition-send.mjs.
 */
export async function sendRequisition(args: {
  requisitionId: string;
  vendorIds: string[];
  companyName: string;
  buyerName?: string;
  buyerPhone?: string;
}): Promise<SendOutcome> {
  /* The caller's own session, read here rather than passed in: a token
     handed through three components is a token somebody logs. */
  const token = await supabaseToken();
  if (!token) throw new Error("Sign in again — your session has expired.");
  const res = await fetch("/api/requisition-send", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      requisitionId: args.requisitionId,
      vendorIds: args.vendorIds,
      companyName: args.companyName,
      buyerName: args.buyerName ?? "",
      buyerPhone: args.buyerPhone ?? "",
    }),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<SendOutcome> & { error?: string };
  if (!res.ok) throw new Error(body.error || "The requirement could not be sent.");
  return {
    summary: str(body.summary),
    results: body.results ?? [],
    unreachable: body.unreachable ?? [],
    whatsapp: body.whatsapp ?? [],
    linksWorked: body.linksWorked !== false,
  };
}
