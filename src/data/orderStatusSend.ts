import { deliveryReport } from "../domain/customers/invoiceDelivery";
import {
  orderStatusBody,
  orderStatusSubject,
  problemWith,
  timelineNote,
  usableKeys,
  whatsAppNudge,
  type OrderStatusFields,
} from "../domain/orders/orderStatus";

/**
 * Sending the order-status mail, and writing down what went with it.
 *
 * THE ORDER OF OPERATIONS IS THE WHOLE DESIGN, and it is not the obvious
 * one. The key is recorded BEFORE the email goes out, not after.
 *
 * The obvious order — send, then record — loses the key exactly when it
 * matters most. The send succeeds, the browser is closed or the tab
 * crashes or the insert is refused, and a credential is now in a
 * customer's inbox with nothing on our side saying which one or that it
 * ever left. That is unrecoverable: we cannot read the customer's mail to
 * find out what we sent them.
 *
 * Recording first can only fail the other way — a key written down that
 * never went — and that failure is both visible and fixable: the mail is
 * sent again. A row too many costs a moment's confusion. A row too few
 * costs the answer to "which key did we send you in March".
 *
 * IF THE RECORD WILL NOT WRITE, NOTHING IS SENT. Not a warning, not a
 * send-anyway: the point of keeping keys was to be able to answer for
 * them, and a send we cannot answer for is the thing this is meant to
 * stop. The mail with no keys in it is unaffected, because there is
 * nothing to lose.
 */

export interface OrderStatusDeps {
  api: {
    sendEmail(req: {
      to: string; cc?: string; subject: string; message: string; html?: string; replyTo?: string;
    }): Promise<unknown>;
  };
  /** Builds the branded HTML from the same words as the text part. */
  renderHtml: (fields: OrderStatusFields) => string;
  /** Writes the keys to order_activations. Throws to abort the send. */
  recordKeys?: (rows: ReadonlyArray<{
    customerId: string; orderRef: string; product: string; activationKey: string; sentTo: string;
  }>) => Promise<unknown>;
  /** Puts the masked note on the customer's timeline. Never the key itself. */
  noteOnTimeline?: (customerId: string, note: string) => Promise<unknown>;
  /** The keyless nudge. Absent means email only. */
  sendWhatsApp?: (req: { customerId: string; body: string }) => Promise<unknown>;
  replyTo?: string;
  companyName?: string;
}

export interface OrderStatusRequest {
  customerId: string;
  to: string;
  cc?: readonly string[];
  /** Blank means no nudge is attempted, whatever sendWhatsApp is. */
  phone?: string;
  fields: OrderStatusFields;
}

export interface OrderStatusResult {
  ok: boolean;
  /** The sentence to show the sender. Built by the shared reporter. */
  report: string;
}

const reason = (err: unknown): string => {
  const m = (err as { message?: string })?.message;
  return String(m ?? err ?? "").trim() || "It could not be sent.";
};

export async function sendOrderStatus(
  request: OrderStatusRequest,
  deps: OrderStatusDeps,
): Promise<OrderStatusResult> {
  const { fields } = request;

  /* The same guard the dialog shows, enforced again here. The dialog can
     be bypassed; this cannot. */
  const problem = problemWith(fields);
  if (problem) return { ok: false, report: problem };

  const keys = usableKeys(fields.keys);
  const noun = fields.stage === "completed" ? "Order completion" : "Order confirmation";

  /* ── the keys go in the book first ──────────────────────────────── */
  if (keys.length) {
    if (!deps.recordKeys) {
      return {
        ok: false,
        report: "These keys cannot be recorded, so they have not been sent. "
          + "Sending a licence we cannot afterwards account for is the one thing this screen will not do.",
      };
    }
    try {
      await deps.recordKeys(keys.map((k) => ({
        customerId: request.customerId,
        orderRef: String(fields.orderRef ?? "").trim(),
        product: k.product,
        activationKey: k.key,
        sentTo: request.to,
      })));
    } catch (err) {
      return {
        ok: false,
        report: `Nothing was sent: the activation keys could not be recorded (${reason(err)}). `
          + "The email is unchanged and can be sent again once that is fixed.",
      };
    }
  }

  /* ── then the letter ────────────────────────────────────────────── */
  const failed: { channel: string; error: string }[] = [];
  let emailed = "";
  try {
    await deps.api.sendEmail({
      to: request.to,
      ...(request.cc?.length ? { cc: request.cc.join(", ") } : {}),
      subject: orderStatusSubject(fields, deps.companyName ?? ""),
      message: orderStatusBody(fields),
      html: deps.renderHtml(fields),
      ...(deps.replyTo ? { replyTo: deps.replyTo } : {}),
    });
    emailed = request.to;
  } catch (err) {
    failed.push({ channel: "Email", error: reason(err) });
  }

  /* ── then the nudge, which carries no key ───────────────────────── */
  let whatsapped = "";
  const phone = String(request.phone ?? "").trim();
  if (phone && deps.sendWhatsApp) {
    try {
      await deps.sendWhatsApp({
        customerId: request.customerId,
        body: whatsAppNudge(fields, deps.companyName ?? ""),
      });
      whatsapped = phone;
    } catch (err) {
      failed.push({ channel: "WhatsApp", error: reason(err) });
    }
  }

  /* ── and the timeline, which is never allowed to sink the send ──── */
  if (emailed && deps.noteOnTimeline) {
    try {
      await deps.noteOnTimeline(request.customerId, timelineNote(fields));
    } catch (err) {
      /* The customer has the mail. Saying it failed because a note did
         not save would send somebody to re-send a key unnecessarily. */
      console.error("order status note could not be written:", err);
    }
  }

  /* `ok` is the EMAIL's fate, not the report's. deliveryReport counts a
     message that reached any channel as sent, which is right for an
     invoice; here the email is the one carrying the keys and the detail,
     so a WhatsApp nudge that lands on its own is not this send
     succeeding. */
  const report = deliveryReport({
    emailed, whatsapped, failed, blocked: [], copied: request.cc ?? [], noun,
  });
  return { ok: Boolean(emailed), report: report.message };
}
