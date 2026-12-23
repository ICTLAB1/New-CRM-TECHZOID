import { renderReceiptVoucherPdf, voucherFilename } from "../../documents/pdf/receiptVoucher";
import { sendInvoiceToCustomer, type InvoiceSendResult } from "../../data/invoiceSend";
import { standingCc } from "../../domain/customers/invoiceDelivery";
import { senderNumber } from "../../domain/outreach/profileMail";
import {
  buildEmailHtml, buildEmailText, type EmailCompany, type EmailSender,
} from "../../domain/integrations/emailTemplate";
import { emailCompanyFrom } from "../../domain/integrations/emailIdentity";
import { moneyList } from "../../domain/currency/format";
import type { VoucherModel } from "../../domain/receipts/voucherModel";
import type { Customer } from "../../domain/customers/customer";
import type { IntegrationsApi } from "../../integrations/api";

/**
 * Getting a voucher to the customer, and onto somebody's disk.
 *
 * ONE TRANSPORT, THREE CALLERS. A receipt voucher is sent when it is
 * issued, a refund voucher when that is issued, and either again later
 * from the account — REPORTED: a voucher was issued, the send failed for
 * want of a connected mailbox, and there was then no way at all to get
 * the document to the customer. Three copies of "attach the PDF, build
 * the letter, send it both ways" is how one of them quietly starts
 * attaching the wrong file.
 *
 * THE WORDING IS THE CALLER'S. What a receipt voucher says and what a
 * refund voucher says are different letters; only the carrying is the
 * same. So the body comes in and the attachment, the Cc and the two
 * channels are settled here.
 */

export interface VoucherSendContext {
  model: VoucherModel;
  customer: Customer;
  currentUser: { id: string; name: string; email?: string; phone?: string };
  settings: Record<string, unknown>;
  companyId: string | null;
  /**
   * The shared mailbox this goes out from, or null for the sender's own.
   *
   * A receipt voucher is an accounts document exactly as an invoice is,
   * so it takes the same route — see domain/customers/invoiceSender.
   */
  fromAccountId?: string | null;
  /** The amount the message states, already formatted. */
  amount: number;
  currency: string;
}

/** The PDF, as a mail API wants it and as a browser downloads it. */
export function voucherPdf(model: VoucherModel): { base64: string; filename: string; blob: Blob } {
  const pdf = renderReceiptVoucherPdf(model);
  const uri = pdf.output("datauristring");
  return {
    base64: uri.slice(uri.indexOf(",") + 1),
    filename: voucherFilename(model),
    blob: pdf.output("blob"),
  };
}

/**
 * Save it.
 *
 * THE ONE THING THAT WORKS WITH NOTHING CONNECTED. No mailbox, no email
 * provider, no WhatsApp — a person can still get the document and send
 * it however they like. That is why it is offered beside the send rather
 * than behind it.
 */
export function downloadVoucher(model: VoucherModel): string {
  const { blob, filename } = voucherPdf(model);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  /* Revoked on a later turn of the event loop: revoking at once can
     cancel the download in some browsers. */
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return filename;
}

export async function sendVoucher(
  api: IntegrationsApi,
  ctx: VoucherSendContext,
  letter: { subject: string; body: string },
): Promise<InvoiceSendResult> {
  const { base64, filename } = voucherPdf(ctx.model);

  const company: EmailCompany = emailCompanyFrom(ctx.settings);
  const sender: EmailSender = {
    name: ctx.currentUser.name,
    email: ctx.currentUser.email ?? "",
    phone: senderNumber(ctx.currentUser.phone, ctx.settings["phone"]).number,
  };
  const content = {
    body: letter.body, sender, company, quotation: null, attachmentName: filename,
  };

  const to = String(ctx.customer.email ?? "").trim();
  return sendInvoiceToCustomer(api, {
    /* The document names itself — "Receipt Voucher" or "Refund Voucher" —
       and the same name is already printed on the PDF the customer gets,
       so the report and the paper cannot drift apart. */
    noun: ctx.model.title,
    to,
    cc: standingCc({ customer: ctx.customer.ccEmails, to }),
    phone: String(ctx.customer.phone ?? ""),
    subject: letter.subject,
    body: buildEmailText(content),
    html: buildEmailHtml(content),
    attachment: { base64, filename },
    companyId: ctx.companyId,
    fromAccountId: ctx.fromAccountId ?? null,
    facts: {
      invoiceNo: ctx.model.number,
      amount: moneyList(ctx.amount, ctx.currency),
      date: ctx.model.date,
      dueDate: "",
      us: company.name ?? "",
      contact: String(ctx.customer.contact ?? ""),
    },
    wantEmail: true,
    wantWhatsApp: true,
  });
}

/** The letter a receipt voucher goes out with. */
export function receiptLetter(opts: {
  contact: string;
  amount: string;
  on: string;
  reference: string;
  number: string;
  us: string;
}): { subject: string; body: string } {
  return {
    subject: `Receipt voucher ${opts.number} from ${opts.us || "us"}`,
    body: [
      `Dear ${String(opts.contact ?? "").split(/\s+/)[0] || "Sir or Madam"},`,
      "",
      `Thank you — we have received ${opts.amount} from you on ${opts.on}`
      + `${opts.reference ? ` (reference ${opts.reference})` : ""}.`,
      "",
      `Receipt voucher ${opts.number} is attached. It is issued under section 31(3)(d) of the`
      + " CGST Act, 2017 and carries the particulars your accounts team will need.",
      "",
      "The tax invoice will follow when the supply is made, and this advance will be set against it.",
      "",
      "Thank you,",
      opts.us,
    ].filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n"),
  };
}
