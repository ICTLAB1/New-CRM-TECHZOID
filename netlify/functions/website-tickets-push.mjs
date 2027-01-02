import { adminClient } from "../lib/auth.mjs";
import { signBody } from "../lib/webhookSign.mjs";
import { ticketPushPayload } from "../lib/websiteTickets.mjs";

/**
 * Tells techzoidtechnologies.com what this desk has done with the tickets
 * its customers raised there. Once a minute.
 *
 * A customer raises a ticket in their website account; it lands here (see
 * websiteTicketApply.mjs) and the team works it here. Without this push the
 * customer would watch a ticket that never changed — we would be replying
 * into a system they cannot see.
 *
 * ── WHAT IS SENT, AND WHAT IS NOT ────────────────────────────────────
 *
 * Sent: status, priority, the SLA clocks, and replies the team wrote for
 * the customer to read.
 *
 * NOT sent: internal notes, assignment, resolution notes, or anything the
 * customer wrote themselves. `ticketPushPayload` is where that filtering
 * lives and where its tests are — the rule is one line of code and a
 * serious mistake if it is ever wrong, so it is kept somewhere pure.
 *
 * Only tickets that came FROM the website are pushed. A ticket raised by
 * phone belongs to this desk alone; publishing it into an account area the
 * caller may not even have would be a surprise, not a feature.
 *
 * Marked as pushed only when the website answers 2xx, so a failure is
 * retried on the next run.
 *
 * THE SCHEDULE IS IN netlify.toml, not here (see followups-run.mjs).
 */

const BATCH = 40;
const CANDIDATES = 600;

function inboundUrl(webhook) {
  try {
    const url = new URL(String(webhook?.endpointUrl ?? "").trim());
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

async function post(url, secret, eventId, payload, occurredAt) {
  const body = JSON.stringify({
    version: 1,
    id: eventId,
    kind: payload.kind,
    occurredAt: new Date(occurredAt).toISOString(),
    data: payload.data,
  });
  const response = await fetch(url.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-techzoid-event-id": eventId,
      "x-techzoid-signature": signBody(body, secret),
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return response.ok;
}

export async function handler() {
  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    console.error("website-tickets-push: no service credentials —", err?.message ?? err);
    return { statusCode: 500, body: "not configured" };
  }

  const [{ data: settingsRow }, { data: secretRow }] = await Promise.all([
    admin.from("settings").select("data").eq("id", "main").maybeSingle(),
    admin.from("webhook_secrets").select("secret").eq("id", "main").maybeSingle(),
  ]);
  const webhook = (settingsRow?.data ?? {}).webhook ?? {};
  const url = inboundUrl(webhook);
  const secret = secretRow?.secret ?? "";
  if (!webhook.enabled || !url || !secret) return { statusCode: 200, body: "not connected" };

  /* Only tickets that came FROM the website. A ticket raised by phone
     belongs to this desk alone. */
  const [{ data: candidates }, { data: synced }] = await Promise.all([
    admin.from("support_tickets")
      .select("id, reference, website_ref, status, priority, updated_at, created_at, first_response_at, resolved_at, respond_by, resolve_by")
      .not("website_ref", "is", null)
      .order("updated_at", { ascending: true })
      .limit(CANDIDATES),
    admin.from("website_ticket_sync").select("ticket_id, synced_stamp"),
  ]);

  const syncedStamp = new Map((synced ?? []).map((r) => [r.ticket_id, Number(r.synced_stamp)]));
  const stampOf = (t) => Date.parse(t.updated_at ?? t.created_at ?? "") || 0;

  /* Changed since we last said anything, or never told at all. */
  const tickets = (candidates ?? [])
    .filter((t) => syncedStamp.get(t.id) !== stampOf(t))
    .slice(0, BATCH);

  if (!tickets.length) return { statusCode: 200, body: JSON.stringify({ sent: 0, failed: 0 }) };

  /* The replies for this batch in one query rather than one per ticket. */
  const { data: events } = await admin
    .from("support_ticket_events")
    .select("id, ticket_id, kind, internal, by_customer, body, author_name, created_at")
    .in("ticket_id", tickets.map((t) => t.id))
    .order("created_at", { ascending: true });

  const byTicket = new Map();
  for (const e of events ?? []) {
    if (!byTicket.has(e.ticket_id)) byTicket.set(e.ticket_id, []);
    byTicket.get(e.ticket_id).push(e);
  }

  let sent = 0;
  let failed = 0;

  for (const ticket of tickets) {
    try {
      const payload = ticketPushPayload(ticket, byTicket.get(ticket.id) ?? []);

      /* The event id carries the ticket and the moment, so a redelivery of
         the same state is recognisable as the same event rather than as
         news. */
      const stamp = stampOf(ticket);
      const ok = await post(url, secret, `ticket-${ticket.id}-${stamp}`, payload, stamp || Date.now());
      if (!ok) { failed += 1; continue; }

      /* Recorded against the ticket's OWN stamp, in a table of its own.
         Writing this onto the ticket would fire 095's touch trigger, which
         sets updated_at — so the row would be stale the moment it was
         marked fresh, and every website ticket would resend every minute
         for ever. See 097 for the proof. */
      await admin.from("website_ticket_sync")
        .upsert({ ticket_id: ticket.id, synced_stamp: stamp, synced_at: new Date().toISOString() });
      sent += 1;
    } catch (err) {
      failed += 1;
      console.warn("website-tickets-push:", ticket.reference, err?.message ?? err);
    }
  }

  return { statusCode: 200, body: JSON.stringify({ sent, failed }) };
}
