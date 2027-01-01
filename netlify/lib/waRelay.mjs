import { str } from "./validate.mjs";

/**
 * The one way a WhatsApp message leaves this CRM.
 *
 * ── WHY EVERYTHING GOES THROUGH THE RELAY ────────────────────────────
 *
 * Stated by the company, and it is the whole point of this module:
 *
 *   "The Sender logs every outbound message into the admin's chat panel,
 *    and a direct send would bypass that."
 *
 * A message that reaches the customer and appears nowhere internally is
 * one nobody can answer for — the salesperson cannot see what was
 * promised, the admin cannot see what was said, and a customer replying
 * to it is replying to something no one in the building has read. That
 * is worse than a message that fails loudly.
 *
 * Four back-ends used to send: Meta Graph directly, Interakt, whapi.cloud
 * and this relay. Only the relay logs. The other three now call this
 * function instead of their own service — see docs/whatsapp-backends.md
 * for what each was and what is left unused.
 *
 * ── WHAT COUNTS AS A FAILURE ─────────────────────────────────────────
 *
 * Three things, and any one of them alone:
 *
 *   a non-2xx status          the relay refused it
 *   an {error} in the body    the relay refused it while answering 200
 *   no wamid                  nothing Meta will ever report back on
 *
 * The last is the one worth spelling out. A send with no wamid cannot be
 * matched to a delivery webhook, so it can never become "delivered" or
 * "failed" on any row — it would sit as "sent" forever, which reads as
 * success. Treating it as a failure is what stops a message that never
 * happened from being reported as one that did.
 *
 * ── THE KEY IS READ HERE AND NEVER RETURNED ──────────────────────────
 *
 * WA_SENDER_API_KEY is read from the environment at the moment of the
 * send, goes into one header, and appears in no return value, no log
 * line and no error text. A key that passes through a value a caller can
 * print is a key that ends up in a log file or a test fixture.
 */

/** Where the Sender lives. Overridable so a test never reaches the net. */
export const RELAY_URL = "https://wa.techzoidtechnologies.com/api/v1/send";

/** Meta's language for every template here. Never en_US or en_GB. */
export const RELAY_LANGUAGE = "en";

/** Long enough for the relay's own hop to Meta, short enough that a
 *  function host does not cut the request off mid-flight. */
const TIMEOUT_MS = 20_000;

/** Is there a key to send with at all? */
export const relayConfigured = (env = process.env) =>
  !!String(env?.WA_SENDER_API_KEY ?? "").trim();

export const NO_KEY =
  "The WhatsApp Sender key is not set on the server. An admin needs to add WA_SENDER_API_KEY.";

/**
 * Send one message through the relay.
 *
 * `body` is the relay's own shape, already built and already checked by
 * whatsappTemplates.mjs — this function does not inspect it, because a
 * second opinion about what Meta accepts is how two rules drift apart.
 * It is either the template shape:
 *
 *   { to, name, template, language, variables: [...in blank order],
 *     header: { link, filename },            // document templates only
 *     button_variables: { "0": "..." },      // dynamic URL buttons only
 *     source: "CRM <what it is>" }
 *
 * or, inside the 24-hour window, the free-text shape:
 *
 *   { to, text, source }
 *
 * Returns { ok: true, wamid } or { ok: false, error } — never throws, so
 * a caller in the middle of a loop over two hundred recipients records
 * the failure and carries on rather than taking the whole run down.
 */
export async function relaySend(body, { fetchImpl = fetch, env = process.env } = {}) {
  const key = String(env?.WA_SENDER_API_KEY ?? "").trim();
  if (!key) return { ok: false, error: NO_KEY };

  let status = 0;
  let answer = {};
  try {
    const response = await fetchImpl(RELAY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    answer = await response.json().catch(() => ({}));
  } catch (err) {
    /* A TIMEOUT IS NOT A SUCCESS AND NOT A RETRY EITHER. The relay may
       well have sent it; sending again would be the customer's second
       copy. The caller records the failure and a person decides. */
    return {
      ok: false,
      error: `The WhatsApp Sender could not be reached: ${str(err?.message, 200) || "no answer"}.`,
    };
  }

  const wamid = str(answer?.wamid, 200);

  if (status < 200 || status >= 300 || answer?.error || !wamid) {
    return {
      ok: false,
      error: str(answer?.error, 300)
        || (status && (status < 200 || status >= 300)
          ? `The WhatsApp Sender refused that message (${status}).`
          : "The WhatsApp Sender did not accept that message."),
    };
  }

  return { ok: true, wamid };
}

/**
 * The relay's body for a template send.
 *
 * `variables` is a flat array in blank order. `header` and
 * `button_variables` are present ONLY when the template declares them:
 * sending Meta a component a template does not declare is refused
 * outright, the same rule that governs any undeclared component.
 */
export function templateBody({
  to, templateName, values = [], source,
  link = "", filename = "", buttonVariables = null,
}) {
  const body = {
    to,
    /* The Sender shows this as the contact's name in the chat panel. The
       first blank is the customer's name on every template here. */
    name: values[0] ?? "",
    template: templateName,
    language: RELAY_LANGUAGE,
    variables: values,
    source,
  };
  if (link) body.header = { link, filename };
  if (buttonVariables && Object.keys(buttonVariables).length) {
    body.button_variables = buttonVariables;
  }
  return body;
}

/** The relay's body for a free-text reply inside the 24-hour window. */
export function textBody({ to, text, source }) {
  return { to, text, source };
}
