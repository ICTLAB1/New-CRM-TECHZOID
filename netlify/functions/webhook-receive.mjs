import { corsHeaders } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { isValidEventKind, verifySignature } from "../lib/webhookSign.mjs";
import { ingestWebsiteEvent } from "../lib/websiteApply.mjs";

/**
 * Receives events from the company's own website.
 *
 * THE OTHER HALF OF THE SYNC. `webhook-deliver-background.mjs` sends what
 * happens in the CRM out to the website; this accepts what happens on the
 * website into the CRM.
 *
 * NO BEARER TOKEN. This endpoint is called by a server, not a signed-in
 * person, so there is no session to check. What authenticates a caller is
 * the `x-techzoid-signature` header: an HMAC over the timestamp and the
 * exact body, using a secret only the two systems hold. A request without a
 * valid one is refused before anything is read out of it.
 *
 * NO LOOP BACK OUT. Writes here go straight to Postgres. The browser learns
 * about them through the realtime subscription, which flows into
 * `useWorkspace.reload()` — a path that never calls the outbound dispatcher.
 * Only a person editing in the CRM sends an event back to the website, which
 * is what makes a two-way sync terminate instead of ping-ponging.
 */

const MAX_BODY_BYTES = 100_000;

/** Same answer for every rejection: a caller learns nothing from which
 *  check failed, and a legitimate sender's retry logic only needs the code. */
const REFUSED = "Invalid signature.";

export async function handler(event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(event), body: "" };
  }
  if (event.httpMethod !== "POST") {
    return respond(event, 405, { error: "Method not allowed" });
  }

  const raw = event.body || "";
  if (raw.length > MAX_BODY_BYTES) return respond(event, 413, { error: "Payload too large." });

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    console.error("webhook-receive not configured:", err?.message ?? err);
    /* 500, not 4xx: this is our fault, and the sender SHOULD retry. */
    return respond(event, 500, { error: "Not configured." });
  }

  const { data: secretRow } = await admin
    .from("webhook_secrets").select("secret").eq("id", "inbound").maybeSingle();
  const secret = secretRow?.secret ?? "";

  const header = event.headers?.["x-techzoid-signature"] || event.headers?.["X-Techzoid-Signature"] || "";
  const verdict = verifySignature(raw, header, secret);
  if (!verdict.ok) {
    console.warn("webhook-receive refused a delivery:", verdict.reason);
    /* An unconfigured secret is OUR fault, so it earns a retryable 500 —
       answering 401 would have the sender give up on eight deliveries that
       would have worked a minute after an admin pressed Generate. */
    if (verdict.reason === "unconfigured") return respond(event, 500, { error: "Not configured." });
    return respond(event, 401, { error: REFUSED });
  }

  let envelope;
  try {
    envelope = JSON.parse(raw || "{}");
  } catch {
    return respond(event, 400, { error: "Body was not valid JSON." });
  }

  const eventId = String(
    event.headers?.["x-techzoid-event-id"] || event.headers?.["X-Techzoid-Event-Id"] || envelope.id || "",
  ).trim();
  if (!eventId) return respond(event, 400, { error: "Missing event id." });

  const result = await ingestWebsiteEvent(admin, envelope, eventId, isValidEventKind);
  switch (result.outcome) {
    case "applied":
      return respond(event, 200, { ok: true });
    case "duplicate":
      return respond(event, 200, { ok: true, duplicate: true });
    case "ignored":
      return respond(event, 200, { ok: true, ignored: true, reason: result.reason });
    case "failed":
      /* 500 so the sender retries; the ledger row says `failed`, which lets the
         retry finish the job instead of being waved through as a duplicate. */
      return respond(event, 500, { error: "Could not apply the event." });
    default:
      return respond(event, 500, { error: "Could not record the event." });
  }
}

function respond(event, statusCode, payload) {
  return { statusCode, headers: corsHeaders(event), body: JSON.stringify(payload) };
}
