import { useEffect, useState } from "react";
import { FileText, Paperclip } from "lucide-react";
import { Button } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import {
  attachmentUrl, attachmentsAvailable, listAttachments, uploadAttachment,
} from "../../data/attachments";
import { checkFile, formatBytes, type Attachment } from "../../domain/attachments/files";
import { POPUP_BLOCKED, openPendingTab } from "../../app/openTab";

/**
 * The invoice this bill is chasing, on the bill itself.
 *
 * WHY A BILL NEEDS ONE AT ALL. Every other document in this CRM can be
 * redrawn from its own record — a tax invoice raised here has a PDF
 * whenever anybody asks for one. A Payment Tracker bill has no such
 * record: it names an invoice raised in Tally, or by the accountant, or on
 * the customer's own portal. The uploaded file is the only copy this CRM
 * will ever hold of what the customer was actually sent, which is what
 * makes it worth keeping and worth showing here.
 *
 * WHAT IT IS FOR, IN PRACTICE. A customer who rings up disputing a
 * reminder asks "what invoice?" — and the person taking that call has the
 * bill open in front of them. Without the file they are reading out a
 * number and a figure from a form; with it they can open the document the
 * customer is holding.
 *
 * THE LINK IS SIGNED AND SHORT-LIVED. Nothing here produces a permanent
 * URL: the bucket is private, and `attachmentUrl` issues a link good for a
 * few minutes to a signed-in user the policies have already agreed may see
 * the row. The file is visible to exactly the people who can see the bill,
 * because `attachments` and `payment_bills` carry the same rule.
 */

export function BillInvoice({
  billId, ownerId, currentUser,
}: {
  billId: string;
  /** The BILL's owner. The attachment hangs off the bill, so it is the
   *  bill's visibility it has to match — not the uploader's. */
  ownerId: string;
  currentUser: { id: string; name: string };
}) {
  const toast = useToast();
  const [files, setFiles] = useState<Attachment[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    if (!attachmentsAvailable()) { setFiles([]); return; }
    listAttachments("payment_bill", billId)
      .then((rows) => { if (live) setFiles(rows); })
      /* A bill whose files cannot be listed still shows its bill. Taking
         the panel down because an extra could not be fetched would hide
         the figures somebody opened it for. */
      .catch(() => { if (live) setFiles([]); });
    return () => { live = false; };
  }, [billId]);

  const open = async (file: Attachment) => {
    /* Claimed on the click: see openTab.ts. A `window.open` after the
       await below is refused as an unprompted popup, silently. */
    const tab = openPendingTab();
    try {
      const url = await attachmentUrl(file);
      if (!tab.opened) { toast(POPUP_BLOCKED, "warn"); return; }
      tab.go(url);
    } catch (err) {
      tab.close();
      toast(err instanceof Error ? err.message : "That file could not be opened.", "bad");
    }
  };

  const add = async (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    const verdict = checkFile(file);
    if (!verdict.ok) { toast(verdict.reason || "That file cannot be attached.", "bad"); return; }
    setBusy(true);
    try {
      const row = await uploadAttachment({
        file,
        recordType: "payment_bill",
        recordId: billId,
        ownerId,
        uploaderId: currentUser.id,
        uploadedBy: currentUser.name,
        kind: "Invoice",
      });
      setFiles((cur) => [row, ...(cur ?? [])]);
      toast(`${file.name} attached to this bill.`, "good");
    } catch (err) {
      toast(err instanceof Error ? err.message : "That file could not be attached.", "bad");
    } finally {
      setBusy(false);
    }
  };

  if (!attachmentsAvailable()) return null;

  return (
    <>
      <div className="pt-section-title">Invoice</div>
      {files === null ? (
        <div className="field-hint">Looking for the invoice…</div>
      ) : files.length === 0 ? (
        <div className="stack" style={{ gap: 6 }}>
          <div className="field-hint">
            No invoice is attached to this bill. Attach the one the customer was sent, so anybody chasing it can
            open the document rather than read out a number.
          </div>
          <div>
            <label className="btn btn-sm btn-quiet" style={{ cursor: busy ? "default" : "pointer" }}>
              <Paperclip size={14} /> {busy ? "Attaching…" : "Attach invoice"}
              <input
                type="file"
                accept="application/pdf,image/*"
                hidden
                disabled={busy}
                onChange={(e) => { void add(e.target.files); e.target.value = ""; }}
              />
            </label>
          </div>
        </div>
      ) : (
        <ul className="plain-list">
          {files.map((f) => (
            <li key={f.id} className="row" style={{ justifyContent: "space-between", gap: 8 }}>
              <span className="row-tight" style={{ gap: 6, minWidth: 0 }}>
                <FileText size={14} />
                <span className="truncate">{f.name}</span>
                <span className="muted">{formatBytes(f.size)}</span>
              </span>
              <Button size="sm" tone="quiet" onClick={() => void open(f)}>Open</Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
