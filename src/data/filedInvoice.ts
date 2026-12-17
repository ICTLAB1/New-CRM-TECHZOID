import { attachmentUrl, attachmentsAvailable, listAttachments } from "./attachments";
import type { Attachment } from "../domain/attachments/files";

/**
 * The invoice file that was filed against a bill, fetched back so it can
 * be sent again.
 *
 * ── WHY ──────────────────────────────────────────────────────────────
 *
 * ASKED: "use same invoice pdf .. do not change it.. i want it to be
 * attached in email."
 *
 * The invoice is raised in Tally and uploaded here. That exact PDF — the
 * one carrying the company's own numbering, declaration and bank details
 * — is what the customer must receive, and the CRM must never substitute
 * a document of its own making for it.
 *
 * It already went out the minute it was uploaded. What was missing is
 * every time after that: a bounce, a wrong address, an accounts
 * department that asks for it again in March. The file was kept all
 * along, as an attachment on the bill; nothing read it back, so sending
 * it again meant finding the original and doing it by hand.
 *
 * ── WHICH FILE ───────────────────────────────────────────────────────
 *
 * The one filed as the invoice, newest first — `listAttachments` orders
 * by created_at descending, so a re-upload that corrected a bad scan is
 * the copy that goes. Anything else filed against the bill (a delivery
 * note, a PO copy) is left alone: `kind` is what the upload stamped it
 * with.
 */

export interface FiledInvoice {
  /** The PDF itself, ready for the send dialog and the mailer. */
  file: File;
  /** When it was filed, so a person can be told which copy is going. */
  filedOn: string;
}

const INVOICE_KIND = "Invoice";

/** The attachments filed as this bill's invoice, newest first. */
export async function filedInvoices(billId: string): Promise<Attachment[]> {
  if (!billId || !attachmentsAvailable()) return [];
  const all = await listAttachments("payment_bill", billId);
  return all.filter((a) => a.kind === INVOICE_KIND);
}

/**
 * Fetch the filed invoice back as a file.
 *
 * THE LINK IS SIGNED AND SHORT-LIVED, so the bytes are pulled here and
 * attached, rather than the customer being sent a URL that stops working.
 * An invoice sitting in an inbox has to keep opening.
 */
export async function filedInvoiceFor(billId: string): Promise<FiledInvoice | null> {
  const [newest] = await filedInvoices(billId);
  if (!newest) return null;

  const url = await attachmentUrl(newest);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`That invoice file could not be read back (${response.status}).`);
  }
  const blob = await response.blob();
  return {
    file: new File([blob], newest.name, { type: newest.mime || "application/pdf" }),
    filedOn: newest.createdAt,
  };
}
