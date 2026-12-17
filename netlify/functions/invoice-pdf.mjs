import { corsHeaders, fail, guard } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { readInvoiceToken } from "../lib/invoicePdfLink.mjs";
import { str } from "../lib/validate.mjs";

/**
 * The invoice PDF, for Meta to download.
 *
 * ── WHO THIS IS FOR ──────────────────────────────────────────────────
 *
 * Not a person. The WhatsApp template's header is a DOCUMENT, and Meta
 * fetches it from its own servers after the send is accepted — minutes
 * later, sometimes hours, with no cookie and no sign-in. So this is a
 * public endpoint, and the token in the query string is the whole of its
 * authority.
 *
 * ── WHAT THE TOKEN BUYS ──────────────────────────────────────────────
 *
 * One bill, for two days. It is signed with a key derived from the
 * server's own secret (see invoicePdfLink.mjs), so it cannot be forged,
 * cannot be edited to name another company's bill, and every one of them
 * can be revoked at once by rotating that secret.
 *
 * ── THE FILE IS WHAT WAS UPLOADED ────────────────────────────────────
 *
 * The invoice is raised in Tally and filed here. That file is what goes;
 * nothing is rendered. A bill with no invoice filed against it answers
 * 404 rather than something else's PDF.
 *
 * ── THE STORAGE CREDENTIAL NEVER LEAVES ──────────────────────────────
 *
 * A short SAS is minted here, used here, and dropped. What travels is
 * this endpoint's address, never the storage account's.
 */

/** Long enough to read one file into memory, short enough to be useless if logged. */
const READ_SECONDS = 5 * 60;

/** A tax invoice is a few hundred kilobytes. This is a sanity bound. */
const MAX_BYTES = 16 * 1024 * 1024;

const headers = (event, extra = {}) => ({ ...corsHeaders(event, "GET, OPTIONS"), ...extra });

export async function handler(event) {
  const stop = guard(event, "GET", "GET, OPTIONS");
  if (stop) return stop;

  const token = str(event.queryStringParameters?.t, 500);
  const claim = token ? readInvoiceToken(token) : null;
  if (!claim) {
    /* ONE ANSWER FOR EXPIRED, FORGED AND UNKNOWN. Telling them apart
       tells somebody probing which guesses are getting warmer. */
    return fail(event, 404, "This link is not valid, or it has expired.", null, "GET, OPTIONS");
  }

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Attachments are not configured on the server.", err?.message, "GET, OPTIONS");
  }

  let row;
  try {
    const { data, error } = await admin
      .from("attachments")
      .select("path, name, mime")
      .eq("record_type", "payment_bill")
      .eq("record_id", claim.billId)
      .eq("kind", "Invoice")
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    row = (data ?? [])[0] ?? null;
  } catch (err) {
    return fail(event, 500, "That invoice could not be read.", err?.message, "GET, OPTIONS");
  }
  if (!row?.path) {
    return fail(event, 404, "No invoice file is filed against this bill.", null, "GET, OPTIONS");
  }

  let bytes;
  try {
    /* Imported here, not at module scope: this is the one line that needs
       the storage SDK, and a deployment without attachments configured
       must still load every other handler. */
    const { getBlobs } = await import("../../lib/azureBlob.mjs");
    const blobs = await getBlobs();
    if (!blobs) throw new Error("storage is not configured");

    const url = await blobs.sign(row.path, "r", READ_SECONDS);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`storage answered ${response.status}`);

    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.byteLength || buffer.byteLength > MAX_BYTES) {
      throw new Error(`unexpected size ${buffer.byteLength}`);
    }
    bytes = buffer;
  } catch (err) {
    console.error("invoice-pdf: could not read the file —", err?.message ?? err);
    return fail(event, 502, "That invoice could not be fetched.", null, "GET, OPTIONS");
  }

  return {
    statusCode: 200,
    headers: headers(event, {
      /* Meta checks the type. Whatever the row says it is, what we serve
         is what we promised the template: a PDF. */
      "content-type": "application/pdf",
      "content-length": String(bytes.byteLength),
      "content-disposition": `inline; filename="${String(row.name ?? "invoice.pdf").replace(/[^A-Za-z0-9._-]/g, "-")}"`,
      /* A signed, expiring link to a tax invoice should not be sitting in
         anybody's shared cache. */
      "cache-control": "private, max-age=600",
      "x-content-type-options": "nosniff",
    }),
    body: bytes,
  };
}
