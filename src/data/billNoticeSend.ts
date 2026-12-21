import { billNotice } from "../domain/purchasing/billNotice";
import type { PurchaseBill } from "../domain/purchasing/purchaseBill";

/**
 * Sending a filed purchase invoice on to the accountant.
 *
 * NOTHING HERE THROWS, and that is the whole point of it being its own
 * function. The bill is already saved by the time this runs; a mail
 * server having a bad afternoon must not undo a filing, and it must not
 * be reported as one either. The caller is told what happened and says
 * so beside the save.
 *
 * ── IT NEVER CLAIMS A SEND THAT DID NOT HAPPEN ───────────────────────
 *
 * `emailed` is the address it actually reached, or "". The message the
 * person sees is built from that, not from the intention.
 */

export interface BillNoticeApi {
  sendEmail(request: {
    to: string;
    subject: string;
    message: string;
    html?: string;
    attachment?: { base64: string; filename: string } | null;
    companyId?: string | null;
    fromAccountId?: string | null;
  }): Promise<unknown>;
}

export interface BillNoticeResult {
  /** The address it reached, or "". */
  emailed: string;
  /** Why it did not, in words, or "". */
  error: string;
  /** True when the invoice file went with it. */
  attached: boolean;
}

export async function sendBillToAccountant(
  api: BillNoticeApi | null | undefined,
  request: {
    bill: PurchaseBill;
    to: string;
    attachment?: { base64: string; filename: string } | null;
    filedBy?: string;
    companyId?: string | null;
  },
): Promise<BillNoticeResult> {
  const to = String(request.to ?? "").trim();
  if (!api) return { emailed: "", error: "sending needs a deployed site", attached: false };
  if (!to) return { emailed: "", error: "there is no accountant's address on file", attached: false };

  const attachment = request.attachment ?? null;
  const { subject, body, html } = billNotice(request.bill, {
    attachmentName: attachment?.filename,
    filedBy: request.filedBy,
  });

  try {
    await api.sendEmail({
      to,
      subject,
      message: body,
      html,
      attachment,
      companyId: request.companyId ?? request.bill.companyId ?? null,
      /* FROM THE COMPANY'S OWN MAILBOX WHEREVER THERE IS ONE. This is an
         internal handover, not correspondence with the vendor, so it
         goes the default way the workspace sends rather than naming a
         shared mailbox this screen knows nothing about. */
      fromAccountId: null,
    });
    return { emailed: to, error: "", attached: Boolean(attachment) };
  } catch (err) {
    return {
      emailed: "",
      error: err instanceof Error ? err.message : String(err),
      attached: false,
    };
  }
}
