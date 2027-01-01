import { corsHeaders, fail, guard } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { readDocToken } from "../lib/waDocLink.mjs";
import { str } from "../lib/validate.mjs";

/**
 * A parked WhatsApp header document, for Meta to download.
 *
 * ── WHO THIS IS FOR ──────────────────────────────────────────────────
 *
 * Not a person. The relay takes a document header as { link, filename },
 * and Meta fetches that URL from its own servers after the send is
 * accepted — minutes later, sometimes hours, with no cookie and no
 * sign-in. So this is a public endpoint, and the token in the query
 * string is the whole of its authority.
 *
 * It is the sibling of invoice-pdf.mjs. That one serves the file filed
 * against a bill; this one serves a copy parked by the send itself, for
 * the four templates whose PDF is rendered in the browser and exists
 * nowhere else — quotation, proforma, receipt voucher, company profile.
 *
 * ── WHAT THE TOKEN BUYS ──────────────────────────────────────────────
 *
 * One row in wa_documents, for two days. It is signed with a key derived
 * from the server's own secret (waDocLink.mjs), so it cannot be forged,
 * cannot be edited to name another company's document, and every one of
 * them can be revoked at once by rotating that secret.
 *
 * ── ONE ANSWER FOR EVERY KIND OF NO ──────────────────────────────────
 *
 * Expired, forged, swept, never existed: all 404, in the same words.
 * Telling them apart tells somebody probing which guesses are getting
 * warmer — and the only legitimate caller here is Meta, which has a
 * valid token or has no business being here.
 */

const MAX_BYTES = 16 * 1024 * 1024;

const headers = (event, extra = {}) => ({ ...corsHeaders(event, "GET, OPTIONS"), ...extra });

const notFound = (event) =>
  fail(event, 404, "This link is not valid, or it has expired.", null, "GET, OPTIONS");

export async function handler(event) {
  const stop = guard(event, "GET", "GET, OPTIONS");
  if (stop) return stop;

  const token = str(event.queryStringParameters?.t, 900);
  const claim = token ? readDocToken(token) : null;
  if (!claim) return notFound(event);

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Documents are not configured on the server.", err?.message, "GET, OPTIONS");
  }

  let row;
  try {
    const { data, error } = await admin
      .from("wa_documents")
      .select("filename, mime, content, expires_at")
      .eq("id", claim.docId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    row = data ?? null;
  } catch (err) {
    return fail(event, 500, "That document could not be read.", err?.message, "GET, OPTIONS");
  }
  if (!row?.content) return notFound(event);

  /* THE ROW'S OWN EXPIRY IS CHECKED TOO, not just the token's. They are
     minted together and should agree, but the row is the thing that
     actually holds the customer's document — so if the sweep has not
     run yet, an expired row is still not served. */
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return notFound(event);

  let bytes;
  try {
    bytes = Buffer.from(row.content, "base64");
  } catch {
    return fail(event, 500, "That document could not be read.", null, "GET, OPTIONS");
  }
  if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) return notFound(event);

  const filename = String(row.filename ?? "document.pdf").replace(/[^A-Za-z0-9._ -]/g, "") || "document.pdf";

  return {
    statusCode: 200,
    headers: headers(event, {
      /* META CHECKS THE TYPE. Whatever the row says it is, what we serve
         is what the template was promised: a PDF. A mismatch here is
         Meta error 131053, the commonest document-template failure. */
      "content-type": "application/pdf",
      "content-length": String(bytes.byteLength),
      "content-disposition": `inline; filename="${filename}"`,
      /* Meta may fetch it more than once, and a customer's WhatsApp
         keeps its own copy. No proxy should hold it beyond its life. */
      "cache-control": "private, max-age=3600",
    }),
    body: bytes.toString("base64"),
    isBase64Encoded: true,
  };
}
