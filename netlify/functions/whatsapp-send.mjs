import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { normalisePhone } from "../lib/validate.mjs";
import { relayConfigured, relaySend, textBody } from "../lib/waRelay.mjs";
import { companyForOwner } from "../lib/company.mjs";

/**
 * Send a WhatsApp message, through the Sender relay.
 *
 * ── THIS USED TO BE THE FOURTH BACK-END ──────────────────────────────
 *
 * It posted to Whapi.Cloud, a QR-linked service, keyed by
 * WHATSAPP_API_TOKEN — one letter away from the WHATSAPP_TOKEN that the
 * Graph path read, which is a trap docs/whatsapp-backends.md spells out.
 * It now goes through the relay like every other send, because the
 * Sender logs every outbound message into the admin's chat panel and a
 * direct send appears nowhere internally.
 *
 * This is the one a PERSON types: the message box on a customer's
 * WhatsApp panel. It was also the one least visible internally, since
 * whapi.cloud's log is not a place anybody at this company looks.
 *
 * `deliverViaWhapiUnused` below is kept and called by nothing, as this
 * repo's note requires.
 *
 * The app always offers "Open in WhatsApp instead" as well, which needs no
 * setup and always works — so this failing is an inconvenience, never a dead
 * end. The messages below say that, because a salesperson standing in front
 * of a customer needs the next step, not a diagnosis.
 */

const MAX_MESSAGE = 4000;

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.");

  const phone = normalisePhone(body.to);
  const message = String(body.message ?? "");

  if (!phone || !message) return fail(event, 400, "A phone number and a message are both required.");
  if (!/^\d{10,15}$/.test(phone)) {
    return fail(event, 400, "That doesn't look like a phone number. Include the country code, for example +91 98100 12345.");
  }
  if (message.length > MAX_MESSAGE) {
    return fail(event, 400, `WhatsApp messages are limited to ${MAX_MESSAGE.toLocaleString("en-IN")} characters.`);
  }

  if (!relayConfigured()) {
    return fail(event, 400,
      "WhatsApp isn't connected yet. Use “Open in WhatsApp instead” — it needs no setup — or ask an admin to add WA_SENDER_API_KEY.");
  }

  /* A failing limiter must not block a send; it is logged instead. */
  try {
    const rl = await consume(adminClient(), "whatsapp-send", user.id);
    if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));
  } catch (err) {
    console.error("rate limit unavailable:", err?.message ?? err);
  }

  const out = await relaySend(textBody({ to: phone, text: message, source: "CRM message" }));

  /* ── WRITTEN DOWN EITHER WAY ───────────────────────────────────────
     This endpoint used to record nothing at all: a salesperson typed a
     message, it went to whapi.cloud, and the only trace was in a log
     nobody at this company reads. Both outcomes now land in
     whatsapp_messages — the failure so somebody can see why it did not
     go, and the success with its wamid, which is the row the delivery
     webhook moves on to delivered, read or failed.

     The write never decides the answer: a send that reached the customer
     must not be reported as failed because the log was unreachable. */
  await record(user, { phone, message, out });

  if (!out.ok) {
    console.error("whatsapp relay refused:", out.error);
    return fail(event, 400, `WhatsApp refused to send that. ${out.error} Use “Open in WhatsApp instead” to send it yourself.`);
  }
  return json(event, 200, { success: true, id: out.wamid });
}

async function record(user, { phone, message, out }) {
  try {
    const admin = adminClient();
    /* THE COMPANY IS RESOLVED SERVER-SIDE, from this user's membership.
       The browser does not name it: whatsapp_messages is company-scoped,
       and a company id taken from the request is a company id somebody
       can change. */
    const companyId = await companyForOwner(admin, user.id);
    if (!companyId) throw new Error("no company for this user");

    await admin.from("whatsapp_messages").insert({
      company_id: companyId,
      direction: "out",
      phone,
      body: message,
      wa_message_id: out.ok ? out.wamid : null,
      status: out.ok ? "sent" : "failed",
      error: out.ok ? "" : String(out.error ?? "").slice(0, 500),
      trigger: "manual",
      sent_by: user.id ?? null,
    });
  } catch (err) {
    console.error("whatsapp-send: could not log the message —", err?.message ?? err);
  }
}

/**
 * The old whapi.cloud send. KEPT, AND NOTHING CALLS IT.
 *
 * Here as the record of how a typed message used to leave the building,
 * per docs/whatsapp-backends.md. Wiring it back up would put a message
 * in front of a customer that appears in no internal log.
 */
export async function deliverViaWhapiUnused(event, { token, phone, message }) {
  try {
    const resp = await fetch("https://gate.whapi.cloud/messages/text", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ to: phone, body: message }),
    });
    const result = await resp.json().catch(() => ({}));

    if (!resp.ok) {
      /* The provider's own wording tends to be internal ("bad_request:
         channel not authorized"). Log it; tell the sender what to do. */
      console.error("whatsapp provider refused:", resp.status, result?.error?.code ?? result?.error?.message);
      return fail(event, 400, "WhatsApp refused to send that. Use “Open in WhatsApp instead” to send it yourself.");
    }
    return json(event, 200, { success: true, id: result?.message?.id ?? result?.id ?? null });
  } catch (err) {
    return fail(event, 502, "Could not reach WhatsApp. Use “Open in WhatsApp instead” to send it yourself.", err?.message);
  }
}
