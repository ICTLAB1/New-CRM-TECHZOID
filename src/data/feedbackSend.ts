import { claimFeedbackRequest, settleFeedbackRequest } from "./feedback";
import { renderFeedbackEmail, type FeedbackTemplate } from "../domain/feedback/template";

/**
 * Sending a review request, and recording that we did.
 *
 * THE ORDER IS THE WHOLE DESIGN: claim the row, send the message, settle
 * the row. Each step is what it is because of what the step before it can
 * cost.
 *
 *   CLAIM FIRST, and refuse to send if it fails. A message sent without a
 *   record is a customer who can be asked again next month by a colleague
 *   who has no way of knowing. The record is the feature; the email is
 *   just how it gets used.
 *
 *   SETTLE AFTERWARDS, and never let settling break the send. By then the
 *   message has gone. Reporting an error at that point would tell the
 *   sender it failed and invite them to do it again — the one outcome
 *   this feature exists to prevent.
 *
 * ONE MESSAGE PER CUSTOMER, ALWAYS. `sendMany` loops; it does not build a
 * recipient list. Putting two customers in the same To or Cc shows each of
 * them the other's address, which for a B2B reseller means showing one
 * customer who else they buy from.
 */

export interface FeedbackRecipient {
  customerId: string;
  company?: string | null;
  contact?: string | null;
  to: string;
  cc?: string;
  product: string;
}

export interface SendDeps {
  api: { sendEmail(req: { to: string; cc?: string; subject: string; message: string; html?: string; replyTo?: string }): Promise<unknown> };
  companyId: string;
  sentBy: string;
  /** The sender's own address, so a reply reaches the person who asked. */
  replyTo?: string;
  template: FeedbackTemplate;
  newId?: () => string;
  claim?: typeof claimFeedbackRequest;
  settle?: typeof settleFeedbackRequest;
}

export interface SendOutcome {
  customerId: string;
  to: string;
  ok: boolean;
  /** The failure, in the words the mailbox used. Shown, not swallowed. */
  error?: string;
}

const defaultId = () =>
  `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const reason = (err: unknown): string => {
  const m = (err as { message?: string })?.message;
  return String(m ?? err ?? "").trim() || "The message could not be sent.";
};

/**
 * The same request, over WhatsApp.
 *
 * THE BROWSER DOES NOT WRITE THIS MESSAGE. It names the template and the
 * customer; the server reads the record, checks that this customer agreed
 * to be contacted on WhatsApp, fills the two blanks from facts it reads
 * itself, and sends. Every word the customer sees is wording Meta approved
 * — see netlify/lib/whatsappSender.mjs. That is why there is no `html` or
 * `message` here to match the email path: there is nothing for this side
 * to compose.
 *
 * CONSENT IS NOT CHECKED HERE EITHER, and must not be: the server refuses
 * a customer who never ticked the box, and a second opinion in the browser
 * would be a second place to get it wrong. The dialog shows the refusal it
 * gets back rather than predicting one.
 *
 * THE ROW IS STILL CLAIMED FIRST, for the same reason as email: a message
 * that went with no record is a customer who gets asked again next month.
 */
export async function sendFeedbackOnWhatsApp(
  who: FeedbackRecipient,
  deps: SendDeps & { sendWhatsApp: (t: { companyId: string; template: string; customerId: string }) => Promise<unknown> },
): Promise<SendOutcome> {
  const claim = deps.claim ?? claimFeedbackRequest;
  const id = (deps.newId ?? defaultId)();
  const settleRaw = deps.settle ?? settleFeedbackRequest;
  const settle = async (rid: string, status: "sent" | "failed", error?: string) => {
    try { await settleRaw(rid, status, error); } catch (err) {
      console.error("feedback request status could not be updated:", err);
    }
  };

  try {
    await claim({
      id,
      companyId: deps.companyId,
      customerId: who.customerId,
      sentTo: who.to,
      channel: "whatsapp",
      sentBy: deps.sentBy,
      product: who.product,
    });
  } catch (err) {
    return { customerId: who.customerId, to: who.to, ok: false, error: reason(err) };
  }

  try {
    await deps.sendWhatsApp({
      companyId: deps.companyId,
      template: "customer_review_request",
      customerId: who.customerId,
    });
  } catch (err) {
    const error = reason(err);
    await settle(id, "failed", error);
    return { customerId: who.customerId, to: who.to, ok: false, error };
  }

  await settle(id, "sent");
  return { customerId: who.customerId, to: who.to, ok: true };
}

/** Send to one customer. Never throws: the outcome is the answer. */
export async function sendFeedbackRequest(
  who: FeedbackRecipient,
  deps: SendDeps,
): Promise<SendOutcome> {
  const claim = deps.claim ?? claimFeedbackRequest;
  const id = (deps.newId ?? defaultId)();

  /* SETTLING CANNOT BREAK THE SEND, and the guarantee belongs here rather
     than in whatever function was passed in. settleFeedbackRequest does
     swallow its own errors — but this function is the one whose comment
     promises the behaviour, and a promise that holds only because of what
     a collaborator happens to do is a promise waiting to be broken by a
     test double, a retry wrapper, or the next implementation. */
  const settleRaw = deps.settle ?? settleFeedbackRequest;
  const settle = async (rid: string, status: "sent" | "failed", error?: string) => {
    try { await settleRaw(rid, status, error); } catch (err) {
      console.error("feedback request status could not be updated:", err);
    }
  };

  try {
    await claim({
      id,
      companyId: deps.companyId,
      customerId: who.customerId,
      sentTo: who.to,
      channel: "email",
      sentBy: deps.sentBy,
      product: who.product,
    });
  } catch (err) {
    /* Nothing was sent, and nothing claims it was. */
    return { customerId: who.customerId, to: who.to, ok: false, error: reason(err) };
  }

  const mail = renderFeedbackEmail(deps.template, {
    contact: who.contact,
    company: who.company,
    product: who.product,
  });

  try {
    await deps.api.sendEmail({
      to: who.to,
      cc: who.cc?.trim() || undefined,
      subject: mail.subject,
      message: mail.text,
      html: mail.html,
      replyTo: deps.replyTo,
    });
  } catch (err) {
    const error = reason(err);
    await settle(id, "failed", error);
    return { customerId: who.customerId, to: who.to, ok: false, error };
  }

  await settle(id, "sent");
  return { customerId: who.customerId, to: who.to, ok: true };
}

/**
 * Send to several, one message each.
 *
 * SEQUENTIAL, not Promise.all. A mailbox being asked for forty sends at
 * once is a mailbox that starts throttling, and a throttled batch fails in
 * the middle with no way to tell which half went. One at a time is slower
 * and tells the truth.
 *
 * ONE FAILURE DOES NOT STOP THE REST. The thirty-nine that would have
 * worked should work; the caller is handed every outcome and shows which
 * ones did not.
 */
export async function sendFeedbackRequests(
  recipients: readonly FeedbackRecipient[],
  deps: SendDeps & { sendWhatsApp?: (t: { companyId: string; template: string; customerId: string }) => Promise<unknown> },
  onProgress?: (done: number, total: number) => void,
  channel: "email" | "whatsapp" = "email",
): Promise<SendOutcome[]> {
  const out: SendOutcome[] = [];
  for (const who of recipients) {
    out.push(
      channel === "whatsapp" && deps.sendWhatsApp
        ? await sendFeedbackOnWhatsApp(who, deps as never)
        : await sendFeedbackRequest(who, deps),
    );
    onProgress?.(out.length, recipients.length);
  }
  return out;
}
