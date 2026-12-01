import { randomUUID } from "node:crypto";
import { adminClient } from "../lib/auth.mjs";
import { signBody } from "../lib/webhookSign.mjs";
import { quotationPayload, shouldShow, stampOf, withdrawnPayload } from "../lib/websiteQuotes.mjs";

/**
 * Keeps the website's copy of every sent quotation current, once a minute.
 *
 * THE WEBSITE MIRRORS; THE CRM DECIDES. A quotation is made, priced and sent
 * here. The website only shows it — to its own staff, and to the customer in
 * their account — so it is sent one way and never edited there.
 *
 * WHAT IS SENT: every quotation a customer may see (sent, accepted, rejected,
 * expired — never a draft) whose last-changed stamp differs from the one last
 * delivered. A quotation that stops being visible (taken back to draft, deleted)
 * is sent as withdrawn, once, so the website stops showing it.
 *
 * Recorded as delivered only when the website answers 2xx, so a failure — the
 * site restarting, a wrong secret — is retried on the next run automatically.
 * Bounded per run so a first sync of a large history spreads over a few minutes
 * instead of timing out.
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

async function post(url, secret, kind, eventId, data, occurredAt) {
  const body = JSON.stringify({ version: 1, id: eventId, kind, occurredAt: new Date(occurredAt).toISOString(), data });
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
    console.error("website-quotes-push: no service credentials —", err?.message ?? err);
    return { statusCode: 500, body: "not configured" };
  }

  const [{ data: settingsRow }, { data: secretRow }] = await Promise.all([
    admin.from("settings").select("data").eq("id", "main").maybeSingle(),
    admin.from("webhook_secrets").select("secret").eq("id", "main").maybeSingle(),
  ]);
  const settings = settingsRow?.data ?? {};
  const webhook = settings.webhook ?? {};
  const url = inboundUrl(webhook);
  const secret = secretRow?.secret ?? "";
  if (!webhook.enabled || !url || !secret) return { statusCode: 200, body: "not connected" };

  const sellerState = settings.company?.state ?? "Delhi";

  const [{ data: quotes }, { data: synced }] = await Promise.all([
    admin.from("quotes").select("id, customer_id, data, updated_at")
      .order("updated_at", { ascending: false }).limit(CANDIDATES),
    admin.from("website_quote_sync").select("quote_id, synced_stamp"),
  ]);

  const syncedStamp = new Map((synced ?? []).map((r) => [r.quote_id, Number(r.synced_stamp)]));
  const present = new Set((quotes ?? []).map((q) => q.id));

  const due = (quotes ?? []).filter((row) => shouldShow(row) && syncedStamp.get(row.id) !== stampOf(row));
  const withdrawn = [...syncedStamp.keys()].filter((id) => {
    if (!present.has(id)) return true;
    const row = quotes.find((q) => q.id === id);
    return !shouldShow(row);
  });

  let sent = 0;
  let failed = 0;
  const customerIds = [...new Set(due.slice(0, BATCH).map((q) => q.customer_id).filter(Boolean))];
  const { data: customers } = customerIds.length
    ? await admin.from("customers").select("id, data").in("id", customerIds)
    : { data: [] };
  const byId = new Map((customers ?? []).map((c) => [c.id, c]));

  for (const row of due.slice(0, BATCH)) {
    const stamp = stampOf(row);
    try {
      const payload = quotationPayload(row, byId.get(row.customer_id), sellerState);
      const ok = await post(url, secret, "quotation.upsert", `quote-${row.id}-${stamp}`, payload, stamp || Date.now());
      if (!ok) { failed += 1; continue; }
      await admin.from("website_quote_sync").upsert({ quote_id: row.id, synced_stamp: stamp, synced_at: new Date().toISOString() });
      sent += 1;
    } catch (err) {
      failed += 1;
      console.warn("website-quotes-push:", row.id, err?.message ?? err);
    }
  }

  for (const id of withdrawn.slice(0, BATCH)) {
    try {
      const now = Date.now();
      const ok = await post(url, secret, "quotation.upsert", `quote-${id}-withdrawn-${randomUUID()}`, withdrawnPayload(id, now), now);
      if (!ok) { failed += 1; continue; }
      await admin.from("website_quote_sync").delete().eq("quote_id", id);
      sent += 1;
    } catch (err) {
      failed += 1;
      console.warn("website-quotes-push (withdraw):", id, err?.message ?? err);
    }
  }

  return { statusCode: 200, body: JSON.stringify({ sent, failed, pending: Math.max(0, due.length - BATCH) }) };
}
