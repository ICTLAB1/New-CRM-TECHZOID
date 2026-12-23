import {
  cleanPhone, deliveryReport, invoiceWhatsApp, planInvoiceDelivery,
} from "../domain/customers/invoiceDelivery";

/**
 * Sending one uploaded invoice to the customer, on both channels.
 *
 * ONE PATH, TWO CALLERS. It goes by itself the moment the bill is saved,
 * and it goes again from the Send dialog when somebody wants to reword it
 * or try a corrected address. Those were about to become two
 * implementations of the same four steps, and two implementations of
 * "send the customer their invoice" is how one of them quietly starts
 * attaching the wrong file or dropping the Cc.
 *
 * NOTHING HERE THROWS. Every channel is tried, each failure is caught and
 * reported beside whatever did go out: an invoice that reached the
 * customer by email and failed on WhatsApp must not be reported as a
 * failure, and one that reached nobody must never be reported as sent.
 *
 * THE EMAIL GOES FIRST, DELIBERATELY. The WhatsApp message tells the
 * customer which inbox the copy went to, and it can only say that once
 * the email has actually gone — naming an address the message never
 * reached sends somebody hunting for an invoice that is not there.
 */

export interface InvoiceSendRequest {
  to: string;
  /** Already parsed with ccList: addresses, not the field as typed. */
  cc?: readonly string[];
  phone: string;
  subject: string;
  /** The plain-text body. The caller builds the HTML from the same words. */
  body: string;
  html: string;
  attachment: { base64: string; filename: string };
  companyId: string | null;
  /**
   * The shared mailbox this goes out from, or null for the sender's own.
   *
   * REPORTED: "why invoice is getting send from my email.. it must go
   * through accounts email". An invoice is the company's document: it
   * carries the company's bank details and it is what an accounts
   * department replies to. Which mailbox is `invoiceSender`'s decision,
   * in domain/customers/invoiceSender — this only carries it.
   */
  fromAccountId?: string | null;
  /** The facts the WhatsApp message states, bar the inbox. */
  facts: {
    invoiceNo: string;
    amount: string;
    date: string;
    dueDate: string;
    us: string;
    contact: string;
  };
  wantEmail: boolean;
  wantWhatsApp: boolean;
  /** What to call the document in the message this reports back. Defaults
   *  to an invoice. The receipt-voucher route passes its own name so a
   *  voucher is not announced as an invoice. */
  noun?: string;
}

export interface InvoiceSendApi {
  sendEmail(request: {
    to: string; cc?: string; subject: string; message: string; html?: string;
    attachment?: { base64: string; filename: string } | null;
    companyId?: string | null;
    fromAccountId?: string | null;
  }): Promise<unknown>;
  sendWhatsApp(to: string, message: string): Promise<void>;
}

export interface InvoiceSendResult {
  /** Where the email went, or "". */
  emailed: string;
  copied: string[];
  /** The number the message went to, or "". */
  whatsapped: string;
  failed: { channel: string; error: string }[];
  blocked: string[];
  /** True when every channel asked for actually went. */
  ok: boolean;
  /** One sentence for the person who is about to be told. */
  message: string;
}

const why = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export async function sendInvoiceToCustomer(
  api: InvoiceSendApi,
  request: InvoiceSendRequest,
): Promise<InvoiceSendResult> {
  const plan = planInvoiceDelivery({
    email: request.to,
    phone: request.phone,
    wantEmail: request.wantEmail,
    wantWhatsApp: request.wantWhatsApp,
  });

  let emailed = "";
  let whatsapped = "";
  let copied: string[] = [];
  const failed: { channel: string; error: string }[] = [];

  if (plan.channels.includes("email")) {
    try {
      const cc = [...(request.cc ?? [])];
      await api.sendEmail({
        to: request.to.trim(),
        /* The header wants one string; the list is parsed and capped
           before it ever gets here. */
        cc: cc.length ? cc.join(", ") : undefined,
        subject: request.subject,
        message: request.body,
        html: request.html,
        attachment: request.attachment,
        companyId: request.companyId,
        fromAccountId: request.fromAccountId ?? null,
      });
      emailed = request.to.trim();
      copied = cc;
    } catch (err) {
      failed.push({ channel: "Email", error: why(err) });
    }
  }

  if (plan.channels.includes("whatsapp")) {
    try {
      const number = cleanPhone(request.phone);
      await api.sendWhatsApp(number, invoiceWhatsApp({
        ...request.facts,
        /* Built from what actually happened, never from the plan: if the
           email failed, this message must not say a copy was sent. */
        emailedTo: emailed,
      }));
      whatsapped = number;
    } catch (err) {
      failed.push({ channel: "WhatsApp", error: why(err) });
    }
  }

  const report = deliveryReport({ emailed, whatsapped, failed, blocked: plan.blocked, copied, noun: request.noun });
  return { emailed, copied, whatsapped, failed, blocked: plan.blocked, ...report };
}
