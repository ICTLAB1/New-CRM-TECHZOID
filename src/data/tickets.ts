import { hasBackend } from "./backend";
import { fnPath, fnToken } from "./functions";
import type { QueueTicket, TicketChange } from "../domain/support/queue";

/**
 * Reading and working the support queue.
 *
 * SIGNED IN ONLY, and the server checks it. Everything here carries what
 * the customer's own portal deliberately does not: the priority we set,
 * who it is assigned to, and the contact details. The portal's allowlist
 * (netlify/lib/portalTickets.mjs) exists to keep those apart, so nothing
 * in this file should ever be reached for when building a customer-facing
 * screen.
 */

export interface TicketPerson { id: string; name: string }

export type TicketLoad =
  | { state: "ok"; tickets: QueueTicket[]; people: TicketPerson[]; note?: string }
  | { state: "error"; error: string };

export type TicketSave =
  | { state: "ok"; ticket: QueueTicket }
  | { state: "error"; error: string };

/** The server sends snake_case on a save; the queue is camelCase. */
function fromRow(row: Record<string, unknown>, fallback?: QueueTicket): QueueTicket {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    id: s(row.id),
    reference: s(row.reference),
    subject: s(row.subject),
    body: s(row.body),
    category: s(row.category) || "other",
    status: s(row.status) || "open",
    priority: s(row.priority) || "normal",
    customerId: s(row.customer_id),
    /* The update reply carries ids, not names — resolving them costs two
       more queries for one row. Keeping the names already on screen is
       correct: changing a ticket's status does not rename its customer. */
    customerName: fallback?.customerName ?? "",
    contactName: s(row.contact_name),
    contactEmail: s(row.contact_email),
    assignedTo: typeof row.assigned_to === "string" ? row.assigned_to : null,
    assigneeName: "",
    createdAt: s(row.created_at),
    updatedAt: s(row.updated_at),
    resolvedAt: typeof row.resolved_at === "string" ? row.resolved_at : null,
  };
}

async function ask(path: string, init?: RequestInit) {
  const token = fnToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(fnPath(path), { ...init, headers });
  const body = await res.json().catch(() => ({}));
  return { res, body };
}

export async function loadTickets(): Promise<TicketLoad> {
  if (!hasBackend()) {
    /* No backend configured — a demo build. An empty queue is the honest
       answer; an error would suggest something is broken. */
    return { state: "ok", tickets: [], people: [] };
  }
  try {
    const { res, body } = await ask("support-tickets");
    if (!res.ok) {
      return {
        state: "error",
        error: String(body?.error || "We couldn't read the support queue."),
      };
    }
    const people: TicketPerson[] = Array.isArray(body?.people)
      ? body.people.map((p: Record<string, unknown>) => ({
          id: String(p.id ?? ""), name: String(p.name ?? ""),
        }))
      : [];
    return {
      state: "ok",
      tickets: Array.isArray(body?.tickets) ? (body.tickets as QueueTicket[]) : [],
      people,
      note: typeof body?.note === "string" ? body.note : undefined,
    };
  } catch {
    return { state: "error", error: "We couldn't reach the server. Check your connection." };
  }
}

/**
 * Raise a ticket for a customer, from inside the CRM.
 *
 * Somebody rings and the person who answers needs it on the record
 * before the call ends. The contact details are NOT sent: the server
 * reads them from the customer record, so a ticket cannot carry a name
 * and an email belonging to nobody.
 */
export async function raiseTicket(
  customerId: string,
  draft: { subject: string; body: string; category: string; priority?: string },
): Promise<TicketSave> {
  if (!hasBackend()) {
    return { state: "error", error: "This build has no server to save to." };
  }
  try {
    const { res, body } = await ask("support-tickets", {
      method: "POST",
      body: JSON.stringify({ create: true, customerId, ...draft }),
    });
    if (!res.ok || !body?.ticket) {
      return { state: "error", error: String(body?.error || "We couldn't raise that.") };
    }
    return { state: "ok", ticket: fromRow(body.ticket) };
  } catch {
    return { state: "error", error: "We couldn't reach the server. Check your connection." };
  }
}

export async function changeTicket(
  id: string,
  change: TicketChange,
  previous?: QueueTicket,
): Promise<TicketSave> {
  if (!hasBackend()) {
    return { state: "error", error: "This build has no server to save to." };
  }
  try {
    const { res, body } = await ask("support-tickets", {
      method: "POST",
      body: JSON.stringify({ id, ...change }),
    });
    if (!res.ok || !body?.ticket) {
      return { state: "error", error: String(body?.error || "We couldn't save that.") };
    }
    return { state: "ok", ticket: fromRow(body.ticket, previous) };
  } catch {
    return { state: "error", error: "We couldn't reach the server. Check your connection." };
  }
}
