import { hasBackend } from "./backend";
import { fnPath, fnToken } from "./functions";

/**
 * The email exchanged with one customer, read from the signed-in person's
 * own Microsoft mailbox.
 *
 * The addresses are resolved on the server from the customer's record —
 * this sends an id and nothing else. See netlify/lib/customerThreads.mjs
 * for why it is read live rather than from a log.
 */

export interface CustomerEmail {
  id: string;
  conversationId: string;
  direction: "in" | "out";
  subject: string;
  preview: string;
  at: string;
  from: string;
  hasAttachments: boolean;
}

export interface CustomerEmailResult {
  messages: CustomerEmail[];
  /** The addresses that were searched, for "we looked, there was nothing". */
  addresses: string[];
  /** Set when part of the mailbox could not be read. */
  partial?: string;
  /** Set when the mailbox is not connected — an invitation, not a fault. */
  needsMailbox?: boolean;
}

const EMPTY: CustomerEmailResult = { messages: [], addresses: [] };

export async function loadCustomerEmails(customerId: string): Promise<CustomerEmailResult> {
  if (!hasBackend() || !customerId) return EMPTY;

  const token = await fnToken();
  const resp = await fetch(fnPath("mail-inbox"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ action: "customer", customerId }),
  });

  /* 409 IS "NOT SET UP YET", NOT "FORBIDDEN" — the mailbox endpoint is
     explicit about the difference, and the panel needs it to know whether
     to offer the Connect link or report a failure. */
  if (resp.status === 409) return { ...EMPTY, needsMailbox: true };

  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(String(body?.error ?? "Could not read the mailbox."));

  return {
    messages: (body?.messages ?? []) as CustomerEmail[],
    addresses: (body?.addresses ?? []) as string[],
    partial: body?.partial ? String(body.partial) : undefined,
  };
}
