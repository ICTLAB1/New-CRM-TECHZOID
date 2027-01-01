import { docLinkFor, mintDocToken } from "./waDocLink.mjs";

/**
 * Park a PDF where Meta can fetch it, and return the link.
 *
 * ── WHY A SEND CALLS THIS ────────────────────────────────────────────
 *
 * The relay's document header is { link, filename } — a URL Meta fetches
 * itself. Four of the five document templates render their PDF in the
 * browser and have nowhere to point at. This gives them one.
 *
 * ── REFUSING IS PART OF THE JOB ──────────────────────────────────────
 *
 * A document template sent without its document arrives as a message
 * about a PDF that is not there, over the company's name. So every way
 * this can fail returns a reason instead of a link, and the caller does
 * not send:
 *
 *   no bytes          nothing to park
 *   too large         Meta refuses it at the far end
 *   no JWT_SECRET     the token cannot be signed, so the link cannot be
 *                     verified when Meta arrives with it
 *   no CRM_PUBLIC_URL there is no public address to send Meta to
 *   the insert fails  the row Meta would read does not exist
 *
 * The last two were the original tax-invoice bug, which returned 500 at
 * a guard before any request was made: no Meta response, no error code
 * and no wamid, because nothing ever left the building.
 */

/** WhatsApp's own document ceiling is higher, but a CRM PDF that is
 *  larger than this is a mistake rather than a document. */
export const MAX_DOC_BYTES = 16 * 1024 * 1024;

export async function parkDocument(admin, {
  companyId, filename, bytes, mime = "application/pdf", env = process.env,
} = {}) {
  const name = String(filename ?? "").trim() || "document.pdf";

  let buffer;
  try {
    buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? "", "base64");
  } catch {
    return { ok: false, error: "That PDF could not be read." };
  }
  if (!buffer?.byteLength) {
    return { ok: false, error: "There is no PDF to send with this message." };
  }
  if (buffer.byteLength > MAX_DOC_BYTES) {
    return {
      ok: false,
      error: `That PDF is ${Math.round(buffer.byteLength / (1024 * 1024))} MB, which is too large to send on WhatsApp.`,
    };
  }

  /* THE SECRET IS CHECKED BEFORE THE ROW IS WRITTEN. Writing it first
     and failing here would leave a copy of a customer's document parked
     for two days for a message that was never sent. */
  if (!String(env?.JWT_SECRET ?? "").trim()) {
    return {
      ok: false,
      error: "The server cannot sign document links. An admin needs to set JWT_SECRET.",
    };
  }
  if (!docLinkFor("probe", env)) {
    return {
      ok: false,
      error: "The server does not know its own public address. An admin needs to set CRM_PUBLIC_URL to https://crm.ttpldelhi.com.",
    };
  }

  /* On the way past, not on a schedule. A job that sweeps this table is
     a job somebody has to remember exists; purge_wa_documents() only
     ever deletes rows that have already expired, so it cannot touch the
     one being written here. */
  try {
    await admin.rpc("purge_wa_documents");
  } catch {
    /* A failed sweep is untidy, never a reason not to send. */
  }

  let id;
  try {
    const { data, error } = await admin
      .from("wa_documents")
      .insert({
        company_id: companyId,
        filename: name,
        mime,
        bytes: buffer.byteLength,
        content: buffer.toString("base64"),
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    id = data?.id;
  } catch (err) {
    return { ok: false, error: `That PDF could not be stored for sending: ${err?.message ?? err}` };
  }
  if (!id) return { ok: false, error: "That PDF could not be stored for sending." };

  const link = docLinkFor(mintDocToken(id, env), env);
  if (!link) return { ok: false, error: "That PDF could not be given a public link." };

  return { ok: true, link, filename: name, id, bytes: buffer.byteLength };
}
