/**
 * An RFC 2045 message, so a reader can be offered the plain text as well
 * as the designed version.
 *
 * ── WHY THIS EXISTS AT ALL ───────────────────────────────────────────
 *
 * Graph's JSON message carries ONE body with ONE contentType. Ask it for
 * HTML and that is what it sends; there is nowhere in that shape to put
 * a second version. Microsoft's own reference says the choice is either
 * JSON or MIME, and that MIME is how you supply your own parts — so a
 * message that offers both has to be built here and posted as MIME.
 *
 * Exchange may well synthesise a plain-text part of its own from the
 * HTML. That is not the same thing: it would be Exchange's reading of
 * our markup, not the text we wrote, and the text we wrote is already
 * built (buildEmailText) and already sent to this server. This puts the
 * one we wrote on the wire.
 *
 * ── THE ORDER OF THE PARTS IS THE MEANING ────────────────────────────
 *
 * In multipart/alternative the LAST part is the one the client should
 * prefer, so plain text goes first and HTML second. Reversing them
 * tells every reader to show the plain text, which would undo the
 * design rather than support it.
 *
 * ── WHAT IT COSTS ────────────────────────────────────────────────────
 *
 * Attachments are base64 inside the MIME, and the whole MIME is base64
 * again for the request — about a third more upload than the JSON route
 * for the same file. Worth knowing because Graph refuses a request over
 * roughly 4 MB, and because Microsoft throttles on bytes uploaded per
 * mailbox.
 */

/** CRLF, everywhere, because a bare LF in a header is a broken message. */
const CRLF = "\r\n";

/** Base64 in 76-character lines, as RFC 2045 asks for. */
function wrap(b64) {
  return (String(b64).replace(/\s+/g, "").match(/.{1,76}/g) ?? []).join(CRLF);
}

const isAscii = (s) => !/[^\x20-\x7E]/.test(String(s));

/**
 * A header value that may carry anything.
 *
 * Anything outside printable ASCII has to be encoded or the header is
 * mangled; RFC 2047's base64 word is the form every client reads. Plain
 * ASCII is left alone so an ordinary subject stays legible on the wire.
 */
function headerWord(value) {
  const v = String(value ?? "");
  if (isAscii(v)) return v;
  return "=?UTF-8?B?" + Buffer.from(v, "utf8").toString("base64") + "?=";
}

/**
 * A boundary that cannot occur inside the parts it separates.
 *
 * Kept short on purpose: it is quoted inside a Content-Type header, and
 * a header line over 78 characters is one some agents fold and others
 * mangle. Ten random characters after the tag is far more than enough
 * to be absent from base64 and from our own markup.
 */
const boundary = (tag) => `=_tz_${tag}_${Math.random().toString(36).slice(2, 12)}`;

/**
 * Build the message.
 *
 * @param {object} m
 * @param {string}   m.to
 * @param {string[]} [m.cc]
 * @param {string}   m.subject
 * @param {string}   m.text   the plain-text version
 * @param {string}   [m.html] the designed version, when there is one
 * @param {string}   [m.replyTo]
 * @param {Array<{name:string, base64:string, mime?:string}>} [m.files]
 * @returns {string} the full MIME message
 */
export function buildMimeMessage({ to, cc = [], subject, text, html = "", replyTo = "", files = [] }) {
  const attachments = (files ?? []).filter((f) => f?.base64 && f?.name);

  /* The body: both versions when there are two, otherwise just the one.
     An alternative part holding a single alternative is pointless
     packaging that some clients render as an attachment. */
  let body;
  if (html) {
    const alt = boundary("alt");
    body =
      `Content-Type: multipart/alternative; boundary="${alt}"${CRLF}${CRLF}`
      + `--${alt}${CRLF}`
      + `Content-Type: text/plain; charset="UTF-8"${CRLF}`
      + `Content-Transfer-Encoding: base64${CRLF}${CRLF}`
      + wrap(Buffer.from(String(text ?? ""), "utf8").toString("base64")) + CRLF + CRLF
      + `--${alt}${CRLF}`
      + `Content-Type: text/html; charset="UTF-8"${CRLF}`
      + `Content-Transfer-Encoding: base64${CRLF}${CRLF}`
      + wrap(Buffer.from(html, "utf8").toString("base64")) + CRLF + CRLF
      + `--${alt}--${CRLF}`;
  } else {
    body =
      `Content-Type: text/plain; charset="UTF-8"${CRLF}`
      + `Content-Transfer-Encoding: base64${CRLF}${CRLF}`
      + wrap(Buffer.from(String(text ?? ""), "utf8").toString("base64")) + CRLF;
  }

  /* The headers. No From: the mailbox this is posted through decides who
     it is from, and a From we invented here would either be ignored or
     refused. */
  const head = [
    "MIME-Version: 1.0",
    `To: ${to}`,
    cc.length ? `Cc: ${cc.join(", ")}` : null,
    replyTo ? `Reply-To: ${replyTo}` : null,
    `Subject: ${headerWord(subject)}`,
  ].filter(Boolean).join(CRLF) + CRLF;

  if (!attachments.length) return head + body;

  const mixed = boundary("mixed");
  const parts = attachments.map((f) =>
    `--${mixed}${CRLF}`
    + `Content-Type: ${f.mime || "application/pdf"}; name="${headerWord(f.name)}"${CRLF}`
    + `Content-Disposition: attachment; filename="${headerWord(f.name)}"${CRLF}`
    + `Content-Transfer-Encoding: base64${CRLF}${CRLF}`
    + wrap(f.base64) + CRLF + CRLF,
  ).join("");

  return head
    + `Content-Type: multipart/mixed; boundary="${mixed}"${CRLF}${CRLF}`
    + `--${mixed}${CRLF}` + body + CRLF
    + parts
    + `--${mixed}--${CRLF}`;
}
