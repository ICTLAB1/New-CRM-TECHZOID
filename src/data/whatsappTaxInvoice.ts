import { fnPath, fnToken } from "./functions";

/**
 * Sending an issued tax invoice on WhatsApp.
 *
 * ── WHAT THE BROWSER KNOWS ───────────────────────────────────────────
 *
 * Which bill. Nothing else. Every value in the message — the customer's
 * name, the number, the amount, both dates — is read out of that bill on
 * the server, and the preview a person confirms is built by the same
 * code that sends. A browser that could supply those could send any
 * customer any text inside an approved UTILITY template.
 *
 * ── THE KEY IS NOT HERE ──────────────────────────────────────────────
 *
 * WA_SENDER_API_KEY lives on the server and is read at the moment of
 * sending. It is not in this file, not in the bundle, and not in any
 * response this calls.
 *
 * ── ONLY FOR AN ISSUED INVOICE ───────────────────────────────────────
 *
 * `tax_invoice_notification` is approved as UTILITY and is for an invoice
 * that exists with a PDF filed against it. Never a renewal, an AMC, an
 * offer or a payment nudge — Meta re-categorises a template used that way
 * as MARKETING.
 */

export interface TaxInvoiceWhatsAppPreview {
  ok: true;
  /** The number it will go to, digits. */
  to: string;
  name: string;
  template: string;
  language: string;
  /** The five values, in the template's own order. */
  variables: string[];
  /** The name Meta will show on the attached document. */
  filename: string;
  /** Present after a send. */
  sent?: boolean;
  wamid?: string;
  error?: string;
  /** Meta's own error code, when Meta is the one that refused. */
  code?: number | null;
}

export interface TaxInvoiceWhatsAppRefusal {
  ok: false;
  /** What to fill in, named. */
  missing: string[];
}

export type TaxInvoiceWhatsAppAnswer = TaxInvoiceWhatsAppPreview | TaxInvoiceWhatsAppRefusal;

export class TaxInvoiceWhatsAppError extends Error {}

async function ask(billId: string, mode: "preview" | "send"): Promise<TaxInvoiceWhatsAppAnswer> {
  if (!billId) throw new TaxInvoiceWhatsAppError("Which invoice?");

  let token: string | null = null;
  try {
    token = await fnToken();
  } catch { /* same as no session, below */ }
  if (!token) throw new TaxInvoiceWhatsAppError("Your session has ended. Sign in again.");

  let response: Response;
  try {
    response = await fetch(fnPath("whatsapp-tax-invoice"), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ billId, mode }),
    });
  } catch {
    throw new TaxInvoiceWhatsAppError("Could not reach the CRM. Check the connection and try again.");
  }

  const body = await response.json().catch(() => null) as
    (TaxInvoiceWhatsAppAnswer & { error?: string }) | null;

  if (!response.ok) {
    throw new TaxInvoiceWhatsAppError(
      body?.error || `That could not be sent (${response.status}).`,
    );
  }
  if (!body) throw new TaxInvoiceWhatsAppError("The server gave no answer.");
  return body;
}

/** What the message will say, without sending it. */
export const previewTaxInvoiceWhatsApp = (billId: string) => ask(billId, "preview");

/** The same, sent. */
export const sendTaxInvoiceWhatsApp = (billId: string) => ask(billId, "send");

/** One sentence for whoever pressed the button. */
export function whatsAppSendMessage(answer: TaxInvoiceWhatsAppAnswer): string {
  if (!answer.ok) return `Cannot send it yet — missing ${answer.missing.join(", ")}.`;
  if (answer.sent) return `Sent on WhatsApp to ${answer.to}.`;
  return answer.error || "WhatsApp did not accept that message.";
}
