import { irpConfigured } from "../lib/clearIrp.mjs";
import { fail, guard, json } from "../lib/http.mjs";
import { signedInUser } from "../lib/auth.mjs";
import { credentialsPresent as verificationConfigured } from "../lib/sandbox.mjs";

/**
 * Which integrations are switched on.
 *
 * Booleans only — whether a key is set, never any part of its value. That is
 * deliberately less than the Microsoft diagnostics endpoint offers: this one
 * answers "is it connected", which is the question people are actually stuck
 * on, and answering it needs nothing sensitive.
 *
 * WHY IT EXISTS. Environment variables live in Netlify and the app has no
 * way to see them, so every integration panel could only ever describe what
 * to do and never whether it had been done. The result was an admin setting
 * a key, seeing no change anywhere, and having no way to tell a key that had
 * not been picked up from a key that was never needed. Two WhatsApp channels
 * with two different variables made that worse: the panel described one of
 * them, and somebody who set up the other could not tell from any screen
 * that they had.
 */
export async function handler(event) {
  const stop = guard(event, "GET", "GET, OPTIONS");
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.", null, "GET, OPTIONS");

  return json(event, 200, {
    /* ── THE THREE THAT DECIDE WHETHER WHATSAPP WORKS ────────────────
       Every message now goes through the Sender relay, so these are the
       answer to "is WhatsApp set up". The two below them are the old
       transports, switched off behind the relay — they were the only
       thing this endpoint reported, which meant that after the move a
       correctly configured CRM read as not set up, and a CRM with both
       old keys and no relay key read as ready. */
    whatsappRelay: !!String(process.env.WA_SENDER_API_KEY ?? "").trim(),
    /* Both are needed to mint the 48-hour link a document header
       carries. Without either, a quotation, proforma, receipt, tax
       invoice or company profile is refused before it goes out — which
       is right, but it is not obvious from any screen, so it is here. */
    whatsappDocLinks: !!(
      String(process.env.JWT_SECRET ?? "").trim()
      && String(process.env.CRM_PUBLIC_URL ?? process.env.APP_URL ?? process.env.URL ?? "")
        .trim().startsWith("https://")
    ),

    /* ── the old transports, kept visible while they are still here ── */
    /* Free-text "Send now", through a QR-linked provider. No longer on
       any send path: whatsapp-send.mjs relays. */
    /* GSTIN lookup runs on TechZoid's own Clear IRP login, which is seven
       settings rather than one key. All or nothing: six of seven cannot
       authenticate, so reporting "partly set up" would be reporting
       "not working" in a reassuring voice. */
    gstinRegister: irpConfigured(),
    whatsappDirect: !!process.env.WHATSAPP_API_TOKEN,
    /* Approved templates for automatic follow-ups, through Interakt.
       No longer on any send path either. */
    whatsappTemplates: !!process.env.INTERAKT_API_KEY,
    verification: verificationConfigured(),
    email: !!(process.env.SMTP_HOST || process.env.MS_CLIENT_ID),
  }, "GET, OPTIONS");
}
