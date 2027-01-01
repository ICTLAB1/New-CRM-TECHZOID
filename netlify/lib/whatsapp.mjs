/**
 * Sending one approved WhatsApp template through Interakt.
 *
 * Interakt fronts the WhatsApp Business Cloud API. Everything this file
 * sends is a TEMPLATE, because an automatic follow-up arrives days after
 * the last contact and so falls outside Meta's 24-hour customer-service
 * window — out there, only templates approved in advance may be sent. A
 * free-form message to a cold thread is refused, and no amount of retrying
 * changes that.
 *
 * WHAT IS DECIDED ELSEWHERE. Which template, what goes in its placeholders,
 * and how a phone number splits into a country code and a national number
 * are all settled when the follow-up is queued — in
 * src/domain/integrations/interakt.ts, which is tested. This file posts what
 * it is given. That is deliberate: a mis-split number does not fail loudly,
 * it delivers a customer's quotation reminder to a stranger, so the rule
 * lives in one place with tests rather than in two.
 *
 * `to` arrives as "<country code> <national number>", e.g. "+91 9810012345",
 * already split by the code that queued it. Splitting on the space keeps
 * this file free of any opinion about phone numbers at all.
 */

import { askAdminToAdd, whereSettingsLive } from "./whereSettingsLive.mjs";
import { sendTemplate as sendViaMeta } from "./whatsappMeta.mjs";

const ENDPOINT = "https://api.interakt.ai/v1/public/message/";

/**
 * @returns {{ok: true, id: string|null} | {ok: false, error: string, retryable?: boolean}}
 */
export async function sendWhatsAppTemplate({ to, templateName, bodyValues, languageCode = "en", callbackData = "" }) {
  /* ── EVERY FOLLOW-UP GOES THROUGH THE SENDER RELAY ────────────────
     Unconditionally, and that is the change. sendTemplate now posts to
     the WhatsApp Sender rather than to Meta, because the Sender logs
     every outbound message into the admin's chat panel and a direct send
     appears nowhere internally.

     THE CONDITION THAT USED TO BE HERE WAS THE HOLE. It read
     `if (metaConfigured())`, so a deployment missing WHATSAPP_TOKEN fell
     through to the Interakt post below — a live, direct send to a
     service that does no such logging. The fall-through was written as a
     kindness to an old deployment and became the one way an automatic
     chaser could reach a customer unseen.

     The Interakt code below is kept, not deleted, as this repo's note in
     docs/whatsapp-backends.md requires. Nothing reaches it. */
  const out = await sendViaMeta({
    to,
    templateName,
    values: bodyValues ?? [],
    languageCode,
    source: "CRM follow-up",
  });
  return out.ok
    ? { ok: true, id: out.id }
    : { ok: false, error: out.error, retryable: out.retryable };
}

/**
 * The old Interakt send. KEPT, AND NOTHING CALLS IT.
 *
 * docs/whatsapp-backends.md: "Nothing here has been deleted. This note
 * says what is live so the decision to remove anything is a deliberate
 * one, taken by a person." So it stays, exported for nobody, as the
 * record of how follow-ups used to go out.
 *
 * It must not be wired back up without a way to get its message into the
 * admin's chat panel, which is the whole reason for the relay.
 */
export async function sendViaInteraktUnused({ to, templateName, bodyValues, languageCode = "en", callbackData = "" }) {
  const key = process.env.INTERAKT_API_KEY;
  if (!key) {
    return {
      ok: false,
      error: "WhatsApp isn't connected. " + askAdminToAdd("INTERAKT_API_KEY"),
    };
  }

  const [countryCode, phoneNumber] = String(to ?? "").trim().split(/\s+/);
  if (!countryCode || !phoneNumber) {
    return { ok: false, error: "That follow-up has no usable phone number on it." };
  }
  if (!templateName) {
    return { ok: false, error: "No WhatsApp template name is set for this follow-up." };
  }

  try {
    const resp = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        /* Interakt's dashboard hands out a key that is already base64 —
           it goes into the header as-is, NOT re-encoded. */
        Authorization: "Basic " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        countryCode,
        phoneNumber,
        callbackData: String(callbackData ?? "").slice(0, 200),
        type: "Template",
        template: {
          name: templateName,
          languageCode,
          bodyValues: (bodyValues ?? []).map((v) => String(v ?? "")),
        },
      }),
    });

    const result = await resp.json().catch(() => ({}));

    if (!resp.ok || result?.result === false) {
      /* Interakt's own wording is aimed at a developer ("template not found
         in the waba"). Logged in full; what comes back is what a
         salesperson can act on. */
      console.error("interakt refused:", resp.status, JSON.stringify(result).slice(0, 400));
      return {
        ok: false,
        error: whyRefused(resp.status, result),
      };
    }

    /* ACCEPTED, NOT DELIVERED. Interakt answers as soon as it has taken the
       message; whether WhatsApp actually delivered it arrives later on a
       webhook. Recording this as "sent" is therefore honest about exactly
       what is known — the message left this company. */
    return { ok: true, id: result?.id ?? null };
  } catch (err) {
    /* Nothing was handed over, so trying again tomorrow cannot deliver it
       twice. */
    return { ok: false, retryable: true, error: "Could not reach WhatsApp. " + (err?.message ?? "") };
  }
}

/** Something a person can do something about, from something they cannot. */
function whyRefused(status, result) {
  const detail = String(result?.message ?? result?.error ?? "").toLowerCase();
  if (status === 401 || status === 403) {
    return `WhatsApp rejected the account key. Check INTERAKT_API_KEY in ${whereSettingsLive()} against the key in Interakt.`;
  }
  if (detail.includes("template")) {
    return "WhatsApp does not have a template by that name approved. Check the template names in Settings → Follow-ups against Interakt.";
  }
  if (detail.includes("opt") || detail.includes("block")) {
    return "This customer's number cannot be messaged — they may have blocked the business or never opted in.";
  }
  return "WhatsApp refused that message. Interakt's log will say why.";
}
