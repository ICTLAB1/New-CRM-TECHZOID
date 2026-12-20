import { useEffect, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { Modal } from "../../components/Modal";
import { Button } from "../../components/primitives";
import { useToast } from "../../components/Toast";
import { BillForm } from "./BillForm";
import {
  blankBill, scanInvoice, type PaymentBill,
} from "../../data/paymentTracker";
import { billFromWonDeal, type WonDeal } from "../../domain/paymentTracker/fromWonDeal";
import { uploadAttachment, attachmentsAvailable } from "../../data/attachments";
import { checkFile } from "../../domain/attachments/files";
import type { ReceiptVoucher } from "../../domain/receipts/voucher";
import type { OfferedDocument } from "../../domain/paymentTracker/against";
import { moneyList } from "../../domain/currency/format";

/**
 * "We already have the invoice" — the third answer to a won deal.
 *
 * WHAT IT IS FOR. Winning a deal used to offer two next steps, both of
 * which meant drawing a document in the CRM. In a reseller's actual week
 * the invoice usually exists already: it came out of Tally, the accountant
 * raised it, or the customer was billed on their own portal. The choice
 * was then to retype a document that exists, or to skip — and skipping
 * meant money was owed with nothing chasing it, which is the failure the
 * Payment Tracker exists to prevent.
 *
 * THE FILE IS KEPT, NOT JUST READ. The Payment Tracker could already read
 * an uploaded invoice to fill in a bill, and then dropped the file. For a
 * bill whose invoice was drawn in the CRM that is fine — the PDF can be
 * redrawn from the document. For one raised in Tally there is no such
 * copy, so the upload is the only record this CRM will ever hold of what
 * the customer was actually sent. It is attached to the bill.
 *
 * NOTHING IS SAVED BEHIND ANYBODY'S BACK. The reader is good and not
 * perfect, and what it produces here is a demand for money with a date on
 * it. So the filled-in bill is shown for checking first, exactly as it is
 * when invoices are uploaded on the tracker itself, and the bill only
 * exists once somebody presses the button.
 */

interface Props {
  open: boolean;
  /** The won document, already totalled. */
  deal: WonDeal;
  customers: { id: string; company?: string; contact?: string; email?: string; phone?: string; gstin?: string }[];
  existingBills?: PaymentBill[];
  currentUser: { id: string; name: string };
  companyId: string | null;
  /** The seller's own names, so the reader can tell which side is us. */
  sellerNames: string[];
  /** What this customer has paid in advance and not yet used, so the
   *  bill form can offer to set it against this invoice. */
  advances?: ReceiptVoucher[];
  /** This customer's quotations and proformas, so the bill can say which
   *  one it bills. See domain/paymentTracker/against. */
  documents?: OfferedDocument[];
  onClose: () => void;
  /**
   * A bill was added. The caller reloads whatever shows bills.
   *
   * THE FILE COMES WITH IT. A caller that wants to send the invoice on to
   * the customer needs the bytes, and they only exist in this browser: the
   * copy in the attachment store has no link a browser may mint, and
   * nothing on the server can redraw an invoice it did not raise.
   */
  onAdded?: (bill: PaymentBill, file: File) => void;
}

type Stage =
  | { at: "pick" }
  | { at: "reading"; fileName: string }
  | { at: "check"; file: File; bill: PaymentBill; previewUrl: string; isPdf: boolean; note: string };

export function UploadInvoiceFlow({
  open, deal, customers, existingBills = [], currentUser, companyId, sellerNames,
  advances = [], documents = [], onClose, onAdded,
}: Props) {
  const toast = useToast();
  const [stage, setStage] = useState<Stage>({ at: "pick" });
  const fileInput = useRef<HTMLInputElement>(null);
  /* The object URL is the preview; it has to outlive the scan and be
     released when the dialog goes, or every upload leaks a blob for the
     life of the tab. */
  const urlRef = useRef<string>("");

  const release = () => {
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = ""; }
  };
  useEffect(() => () => release(), []);
  useEffect(() => { if (open) setStage({ at: "pick" }); }, [open]);

  const close = () => { release(); setStage({ at: "pick" }); onClose(); };

  const take = async (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;

    /* CHECKED BEFORE IT IS READ, not after. The reader accepts PDFs and
       photos; the attachment store has its own list and its own size
       limit. Refusing here means somebody is told "that is 31 MB" before
       waiting for a scan whose result could never have been saved. */
    const verdict = checkFile(file);
    if (!verdict.ok) { toast(verdict.reason || "That file cannot be attached.", "bad"); return; }

    release();
    urlRef.current = URL.createObjectURL(file);
    setStage({ at: "reading", fileName: file.name });

    const result = await scanInvoice(file, sellerNames);
    const base = blankBill(currentUser.id, companyId);
    const { facts, mismatch, unread } = billFromWonDeal({
      deal,
      scanned: result.fields ?? null,
      fallback: { invoiceDate: base.invoiceDate, creditDays: base.creditDays, currency: base.currency },
    });

    /* WHAT THE PERSON CHECKING IS TOLD, in the order it matters. A reader
       that failed is the thing to say first, because then every figure on
       the form came from the deal and needs typing over rather than a
       glance. A disagreement about money comes next: it is either a part
       bill or the wrong file, and both are worth stopping for. */
    /* EVERYTHING HERE IS ABOUT THE FILE, because BillForm prints it after
       "Note from the reader:". Provenance — which deal this came from —
       would be a false attribution under that heading, and it is already
       on the bill twice over: the Customer field shows who, and the bill's
       own Notes carry "Won from <number>". */
    const note = [
      result.error ? `The file could not be read: ${result.error}` : "",
      !result.error && unread
        ? "Nothing could be read from this file, so the figures below came from the deal. Check every one."
        : "",
      mismatch
        ? `This invoice is for ${moneyList(mismatch.invoiced, mismatch.currency)}, but the deal was worth `
          + `${moneyList(mismatch.deal, mismatch.currency)}. Part bill, or the wrong file?`
        : "",
    ].filter(Boolean).join(" ");

    setStage({
      at: "check",
      file,
      bill: { ...base, ...facts },
      previewUrl: urlRef.current,
      isPdf: file.type === "application/pdf" || /\.pdf$/i.test(file.name),
      note,
    });
  };

  const saved = async (bill: PaymentBill) => {
    if (stage.at !== "check") return;
    const file = stage.file;

    /* THE BILL IS ALREADY SAVED BY THE TIME THIS RUNS, and that ordering is
       deliberate: the bill is what chases the money, and a bill that exists
       without its file is worth far more than neither. So a failed upload
       is reported and nothing is rolled back — the file can be attached
       again from the bill, and the reminders have already started. */
    try {
      if (attachmentsAvailable()) {
        await uploadAttachment({
          file,
          recordType: "payment_bill",
          recordId: bill.id,
          ownerId: bill.ownerId,
          uploaderId: currentUser.id,
          uploadedBy: currentUser.name,
          kind: "Invoice",
          note: deal.number ? `Won from ${deal.number}` : "",
        });
        toast(`Bill added and ${file.name} attached. It is now in the Payment Tracker.`, "good");
      } else {
        toast("Bill added to the Payment Tracker. The file could not be kept in this demo workspace.", "good");
      }
    } catch (err) {
      toast(
        `Bill added, but the file could not be attached: ${err instanceof Error ? err.message : String(err)}`,
        "bad",
      );
    }
    onAdded?.(bill, file);
    close();
  };

  if (!open) return null;

  if (stage.at === "check") {
    return (
      <BillForm
        open
        bill={stage.bill}
        customers={customers}
        existing={existingBills}
        advances={advances}
        documents={documents}
        scan={{
          fileName: stage.file.name,
          previewUrl: stage.previewUrl,
          isPdf: stage.isPdf,
          /* NOT `matched`. That field makes BillForm say "Matched to CRM
             customer X; missing contact details were filled from there",
             which is true when a scanned company name was matched against
             the customer list and false here — this customer came off the
             won deal and was never guessed at. The two are worth telling
             apart precisely because a name match is the one that can be
             wrong, and a sentence claiming a match nobody made would put
             a reader on guard against the wrong thing. */
          matched: null,
          notes: stage.note,
          remaining: 0,
        }}
        onClose={close}
        onSaved={(b) => void saved(b)}
      />
    );
  }

  return (
    <Modal
      open
      title="Upload the invoice"
      description={deal.customerName}
      onClose={close}
      footer={<Button tone="quiet" onClick={close} disabled={stage.at === "reading"}>Cancel</Button>}
    >
      <div className="stack">
        <p style={{ margin: 0 }}>
          Choose the invoice you have already raised — a PDF, or a photo of a printed one. It is read to fill in
          the bill, kept against it, and the Payment Tracker chases it until it is paid.
        </p>
        <input
          ref={fileInput}
          type="file"
          accept="application/pdf,image/*"
          hidden
          onChange={(e) => { void take(e.target.files); e.target.value = ""; }}
        />
        <div>
          <Button
            tone="primary"
            loading={stage.at === "reading"}
            onClick={() => fileInput.current?.click()}
          >
            <FileUp size={15} /> {stage.at === "reading" ? `Reading ${stage.fileName}…` : "Choose a file"}
          </Button>
        </div>
        <p className="field-hint" style={{ margin: 0 }}>
          Nothing is saved until you have checked what was read.
        </p>
      </div>
    </Modal>
  );
}
