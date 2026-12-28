/**
 * The files somebody filed against a document, sent with it.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * Asked for directly: "this document when attached with quotation must be
 * send along with the quotation to customer." A purchase order, a signed
 * approval, a datasheet — whatever was attached on the Files tab — the
 * customer should receive beside the quotation, not be told about.
 *
 * ── WHAT IT IS NOT ───────────────────────────────────────────────────
 *
 * NOT A SECOND PERMISSION SYSTEM. The caller has already established who
 * is sending and that they may send this document. This reads the files
 * filed against one record id and nothing else: it never takes a path, a
 * bucket name or a URL from the request, so there is no way to ask it for
 * a file belonging to a record the sender could not already open.
 *
 * ── AND IT NEVER SILENTLY DROPS ONE ──────────────────────────────────
 *
 * This is the whole difference between these and the company profile. The
 * profile is ours and may go missing without anybody minding — see
 * companyProfileAttachment, which returns null and logs. A file somebody
 * attached by hand is a deliberate act, and a customer receiving a
 * quotation without the purchase order that was meant to be clipped to it
 * is a worse outcome than a visible refusal. So every file that cannot go
 * comes back by name, with the reason, for the caller to put on screen.
 */

/**
 * How much room the attached files may take between them.
 *
 * Microsoft rejects a message whose parts total more than about 4 MB on
 * this API. The quotation PDF is already counted against that by the
 * caller, and the company profile is offered whatever is left AFTER these
 * — deliberately that way round: the profile is marketing, these were
 * asked for.
 */
export const MAX_TOTAL_BYTES = 3 * 1024 * 1024;

/** How long the read link needs to live. Seconds, and it is used at once. */
const READ_SECONDS = 120;

/** Belt and braces against a single absurd row. */
const MAX_ONE_BYTES = 3 * 1024 * 1024;

const mib = (n) => `${Math.round((n / 1048576) * 10) / 10} MB`;

/**
 * @param admin       service-role client
 * @param recordType  "quotation" | "proforma" | "invoice" | ...
 * @param recordId    the document's id
 * @param usedBytes   what the document's own PDF already takes
 * @returns {{ files: Array, skipped: Array<{name: string, reason: string}> }}
 */
export async function documentAttachments(
  admin, { recordType, recordId, usedBytes = 0 } = {},
) {
  const none = { files: [], skipped: [] };
  if (!admin || !recordType || !recordId) return none;

  let rows;
  try {
    const { data, error } = await admin
      .from("attachments")
      .select("path, name, mime, size")
      .eq("record_type", recordType)
      .eq("record_id", recordId)
      /* Oldest first, so the order a customer sees is the order they were
         filed in rather than whatever the database felt like. */
      .order("created_at", { ascending: true })
      .limit(20);
    if (error) throw new Error(error.message);
    rows = data ?? [];
  } catch (err) {
    console.warn("documentAttachments: could not list the files —", err?.message ?? err);
    /* The listing failed, so we do not know what we are missing and cannot
       name it. Say so as one line rather than pretending there was
       nothing filed. */
    return { files: [], skipped: [{ name: "", reason: "the attached files could not be read" }] };
  }
  if (!rows.length) return none;

  let blobs = null;
  try {
    /* Imported here, not at module scope: a deployment with no storage
       configured must still be able to send a quotation. */
    const { getBlobs } = await import("../../lib/azureBlob.mjs");
    blobs = await getBlobs();
  } catch (err) {
    console.warn("documentAttachments: storage is unavailable —", err?.message ?? err);
  }
  if (!blobs) {
    return {
      files: [],
      skipped: rows.map((r) => ({ name: str(r.name), reason: "storage is not reachable" })),
    };
  }

  const files = [];
  const skipped = [];
  let used = Number(usedBytes) || 0;

  for (const row of rows) {
    const name = str(row.name) || "attachment";
    const claimed = Number(row.size) || 0;

    /* Checked BEFORE the download, on the size the row claims, so an
       oversized file is not pulled across the wire to be thrown away. The
       real length is checked again below — the row is a record of what was
       uploaded, not proof of it. */
    if (claimed > MAX_ONE_BYTES) {
      skipped.push({ name, reason: `it is ${mib(claimed)}, too large to email` });
      continue;
    }
    if (used + claimed > MAX_TOTAL_BYTES) {
      skipped.push({ name, reason: `there was no room left for it (${mib(claimed)})` });
      continue;
    }

    try {
      const url = await blobs.sign(row.path, "r", READ_SECONDS);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`storage answered ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());

      if (!buffer.byteLength) throw new Error("the file is empty");
      /* The row said one thing and the bytes say another. Trust the bytes:
         a file that is bigger than its row claimed would otherwise walk
         straight past the budget above. */
      if (used + buffer.byteLength > MAX_TOTAL_BYTES) {
        skipped.push({ name, reason: `there was no room left for it (${mib(buffer.byteLength)})` });
        continue;
      }

      files.push({
        name,
        base64: buffer.toString("base64"),
        type: str(row.mime) || "application/octet-stream",
        bytes: buffer.byteLength,
      });
      used += buffer.byteLength;
    } catch (err) {
      console.warn(`documentAttachments: ${name} could not be fetched —`, err?.message ?? err);
      skipped.push({ name, reason: "it could not be read from storage" });
    }
  }

  return { files, skipped };
}

function str(v) {
  return String(v ?? "").trim().slice(0, 300);
}
