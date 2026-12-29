import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "../../components/primitives";
import { AttachmentPreview } from "../attachments/AttachmentsPanel";
import { attachmentUrl, attachmentsAvailable, listAttachmentsForMany } from "../../data/attachments";
import { formatBytes, isPreviewable } from "../../domain/attachments/files";
import type { Attachment } from "../../domain/attachments/files";
import { useToast } from "../../components/Toast";
import { POPUP_BLOCKED, openPendingTab } from "../../app/openTab";

/**
 * The invoices uploaded against this customer's bills.
 *
 * REPORTED: an invoice uploaded and sent from a customer's account "must be
 * stored too and can be downloaded", with a preview. It WAS stored all
 * along — UploadInvoiceFlow attaches the file to the bill it raises, which
 * is the right home for it, because the file is that bill's evidence and
 * follows it into the Payment Tracker.
 *
 * What was missing was any way back to it from where it was uploaded. The
 * account's own Documents tab lists attachments for `customer`, and the
 * invoice is on `payment_bill`, so the file somebody had just uploaded
 * vanished from the screen they uploaded it on. The only route to it was to
 * leave the customer, open the tracker and find the bill.
 *
 * READ-ONLY ON PURPOSE. Uploading from here would have to invent a bill to
 * hang the file on, and a file attached to no bill is the thing this panel
 * exists to stop. New invoices come in through "Upload an invoice", which
 * raises the bill first.
 */

interface Props {
  /** Every bill of this customer's, paid ones included: a settled invoice
   *  is exactly what somebody comes looking for months later. */
  billIds: readonly string[];
}

export function BillFilesPanel({ billIds }: Props) {
  const toast = useToast();
  const [rows, setRows] = useState<Attachment[]>([]);
  /* Three states, not two. "Nothing attached" and "the list never loaded"
     look identical as an empty list and mean opposite things — one says
     the invoice is not there, the other says we could not tell. */
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [previewing, setPreviewing] = useState<Attachment | null>(null);

  /* Joined so a changed set of bills re-reads, but the same set re-rendered
     does not: the array identity changes on every render of the parent. */
  const key = [...billIds].sort().join(",");

  useEffect(() => {
    if (!attachmentsAvailable()) { setState("ready"); setRows([]); return; }
    /* NO BILLS, NO QUERY. The data layer refuses an empty id list too, but
       the guarantee belongs here as well: this is the component that knows
       the list is a customer's, and "ask for the files of no bills" must
       never become "ask for the files of every bill". */
    const ids = key ? key.split(",") : [];
    if (ids.length === 0) { setState("ready"); setRows([]); return; }
    let live = true;
    setState("loading");
    listAttachmentsForMany("payment_bill", ids)
      .then((got) => { if (live) { setRows(got); setState("ready"); } })
      .catch(() => { if (live) { setRows([]); setState("failed"); } });
    return () => { live = false; };
  }, [key]);

  const download = async (row: Attachment) => {
    /* Claimed on the click: see openTab.ts. It clears the new tab's
       opener, which is the protection `noopener` used to buy here. */
    const tab = openPendingTab();
    try {
      const url = await attachmentUrl(row);
      if (!tab.opened) { toast(POPUP_BLOCKED, "warn"); return; }
      tab.go(url);
    } catch {
      tab.close();
      toast("Couldn't open that file.", "bad");
    }
  };

  if (state === "loading") return <p className="field-hint">Loading the invoices…</p>;

  if (state === "failed") {
    return (
      <div className="notice notice-bad">
        <span>The uploaded invoices could not be read. They are still stored — this is the list failing, not the files.</span>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <p className="field-hint">
        No invoice files yet. An invoice uploaded here is kept with the bill it raises and appears in this list.
      </p>
    );
  }

  return (
    <div className="stack">
      {rows.map((row) => (
        <div key={row.id} className="due-row">
          <div className="due-row-text">
            <strong><FileText size={14} /> {row.name}</strong>
            <span className="field-hint">
              {formatBytes(row.size)}
              {row.kind ? ` · ${row.kind}` : ""}
              {row.uploadedBy ? ` · added by ${row.uploadedBy}` : ""}
            </span>
          </div>
          <div className="row-tight">
            {/* A PDF or an image opens here; a .zip or an .xlsx has nothing
                to show in a frame, so it goes straight to the download. */}
            {isPreviewable(row.mime) ? (
              <Button size="sm" tone="quiet" onClick={() => setPreviewing(row)}>Preview</Button>
            ) : null}
            <Button size="sm" tone="quiet" onClick={() => void download(row)}>Download</Button>
          </div>
        </div>
      ))}

      {previewing ? (
        <AttachmentPreview attachment={previewing} onClose={() => setPreviewing(null)} />
      ) : null}
    </div>
  );
}
