import {
  crmIdForWebsiteDeal, customerFieldsFromEvent, noteFromEvent, normaliseStage, websiteDealId,
} from "./inboundMap.mjs";
import { companyForOwner, withCompany } from "./company.mjs";
import { applyWebsiteTicketEvent } from "./websiteTicketApply.mjs";

/**
 * Applying one website event to the CRM.
 *
 * Shared by the two ways an event arrives: pushed by the website
 * (`webhook-receive`) and collected by the one-minute pull
 * (`website-pull`). Both go through here so that a lead is the same lead
 * however it came — the CRM row id is derived from the website's own id, so
 * the two routes converge on one record instead of making two.
 */

/** Who owns a customer the website created. */
async function ownerId(admin) {
  const { data: settingsRow } = await admin.from("settings").select("data").eq("id", "main").maybeSingle();
  const configured = ((settingsRow?.data ?? {}).webhook ?? {}).inboundOwnerId;
  if (configured) return String(configured);

  /* Nothing chosen yet: fall back to an Admin so a lead is never dropped on
     the floor for want of a setting. A record owned by nobody would be
     invisible to the whole Sales team under the row-level security rules. */
  const { data: admins } = await admin
    .from("profiles").select("id").eq("role", "Admin").order("created_at").limit(1);
  return admins?.[0]?.id ?? null;
}

export async function applyWebsiteEvent(admin, kind, envelope) {
  /* A support ticket is not a deal, and everything below this line is about
     deals — it starts by demanding a deal id, which a ticket has no reason
     to carry. Routed out here so neither path has to know about the other. */
  if (kind === "support.ticket_raised" || kind === "support.ticket_replied") {
    return applyWebsiteTicketEvent(admin, kind, envelope);
  }

  const data = envelope.data ?? envelope.payload ?? {};
  const dealId = websiteDealId(data);
  if (!dealId) return { ok: false, reason: "No deal id in the payload." };

  const id = crmIdForWebsiteDeal(dealId);
  const occurredAtMs = Date.parse(envelope.occurredAt ?? "") || Date.now();

  const { data: existing } = await admin
    .from("customers").select("id, owner_id, data").eq("id", id).maybeSingle();

  const owner = existing?.owner_id ?? (await ownerId(admin));
  if (!owner) return { ok: false, reason: "No owner configured and no Admin to fall back to." };

  const current = existing?.data ?? {};
  const incoming = customerFieldsFromEvent(data);

  /* deal.won / deal.lost carry the outcome in the event kind itself, which
     is more reliable than a stage field that may be spelled anything. */
  if (kind === "deal.won") incoming.stage = "won";
  if (kind === "deal.lost") incoming.stage = "lost";
  if (kind === "deal.stage_changed") {
    const to = normaliseStage(data.toStage ?? data.to_stage ?? data.stage);
    if (to) incoming.stage = to;
  }

  /* An activity event is about a conversation, not the deal's details —
     applying its fields would let a note's author overwrite the company
     name. Only the note itself is taken. */
  const fields = kind === "activity.logged" ? {} : incoming;

  const next = {
    ...current,
    ...fields,
    id,
    ownerId: owner,
    /* Kept so the two systems can always be reconciled by hand, and so a
       field this mapping did not recognise is visible rather than lost. */
    websiteDealId: dealId,
    websitePayload: data,
    updatedAt: Date.now(),
  };
  if (!current.createdAt) next.createdAt = occurredAtMs;
  /* NOBODY HAS SAID WHOSE THIS IS. It has to be owned by somebody the
     moment it is written — a row owned by nobody is invisible to the
     whole team under row-level security — so it lands on the configured
     inbound owner or an Admin, and this flag says that is where it
     landed rather than who is working it. The CRM asks when somebody
     next opens it; see domain/customers/assignment.
     ONLY ON A RECORD THAT WAS NOT THERE BEFORE: an event about a lead
     somebody is already working must not put it back in the queue. */
  if (!existing) next.assignmentPending = true;
  if (!next.stage) next.stage = "lead";
  if (!next.currency) next.currency = "INR";
  if (!next.taxType) next.taxType = "gst";
  if (incoming.stage === "won" && !current.wonAt) next.wonAt = occurredAtMs;

  if (kind === "activity.logged") {
    const note = noteFromEvent(data, String(envelope.id ?? ""), occurredAtMs);
    const notes = Array.isArray(current.notes) ? current.notes : [];
    next.notes = notes.some((n) => n?.id === note.id) ? notes : [...notes, note];
  }

  /* A new lead arrives with what they asked for. It becomes the first note, so
     the salesperson who opens the record reads the requirement without hunting
     for it. Keyed on the website id, so a re-delivery cannot add it twice. */
  if (kind === "deal.created") {
    const asked = typeof data.note === "string" ? data.note.trim() : "";
    const noteId = "web-asked-" + dealId;
    const notes = Array.isArray(next.notes) ? next.notes : [];
    if (asked && !notes.some((n) => n?.id === noteId)) {
      next.notes = [...notes, { id: noteId, ts: occurredAtMs, user: "Website", userId: "", text: asked, type: "Note" }];
    }
    if (data.reference) next.websiteReference = String(data.reference);
  }

  const companyId = existing ? null : await companyForOwner(admin, owner);
  const { error } = await admin.from("customers").upsert(withCompany({
    id,
    owner_id: owner,
    data: next,
    updated_at: new Date().toISOString(),
  }, companyId));
  if (error) throw new Error(error.message);

  return { ok: true };
}

/** Writes the outcome of an event into the exactly-once ledger. */
async function recordOutcome(admin, eventId, kind, status, detail, update = false) {
  try {
    const row = { event_id: eventId, event_kind: kind, status, detail: detail ?? null };
    if (update) await admin.from("webhook_received").update(row).eq("event_id", eventId);
    else await admin.from("webhook_received").insert(row);
  } catch (err) {
    console.error("could not record inbound event outcome:", err?.message ?? err);
  }
}

/**
 * One event, claimed, applied and recorded — exactly once.
 *
 * The ledger insert is the lock, and it is written as `failed` ("not finished")
 * until the work is done, so a function that dies half way leaves a row a retry
 * will finish rather than one that says it already happened.
 *
 * The ledger insert is the lock. If the id is already there, an earlier delivery
 * dealt with it and this one is a duplicate — EXCEPT when that earlier attempt
 * ended in `failed`: the ledger row is then an unfinished job, not a finished
 * one, and a retry must be allowed to finish it. (Treating every existing row as
 * "done" would turn one transient database error into a lead that is lost for
 * good, which is the worst thing this link can do.)
 *
 * Returns `{ outcome }`: `applied`, `duplicate`, `ignored`, `failed` (retry
 * later) or `error` (could not even record it — retry later).
 */
export async function ingestWebsiteEvent(admin, envelope, eventId, isValidKind) {
  const kind = String(envelope.kind ?? envelope.type ?? "");
  if (!isValidKind(kind)) {
    await recordOutcome(admin, eventId, kind || "unknown", "ignored", "Unrecognised event kind.");
    return { outcome: "ignored", reason: "Unrecognised event kind." };
  }

  const { error: claimError } = await admin
    .from("webhook_received").insert({ event_id: eventId, event_kind: kind, status: "failed", detail: "Not finished." });
  if (claimError) {
    if (claimError.code !== "23505") {
      console.error("could not record inbound event:", claimError.message);
      return { outcome: "error" };
    }
    const { data: earlier } = await admin
      .from("webhook_received").select("status").eq("event_id", eventId).maybeSingle();
    if (earlier?.status !== "failed") return { outcome: "duplicate" };
  }

  try {
    const applied = await applyWebsiteEvent(admin, kind, envelope);
    if (!applied.ok) {
      await recordOutcome(admin, eventId, kind, "ignored", applied.reason, true);
      return { outcome: "ignored", reason: applied.reason };
    }
    await recordOutcome(admin, eventId, kind, "applied", null, true);
    return { outcome: "applied" };
  } catch (err) {
    console.error("applying inbound event failed:", err?.message ?? err);
    await recordOutcome(admin, eventId, kind, "failed", String(err?.message ?? err).slice(0, 300), true);
    return { outcome: "failed" };
  }
}
