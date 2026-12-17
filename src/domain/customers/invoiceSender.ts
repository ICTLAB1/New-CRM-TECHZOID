/**
 * Which mailbox an invoice leaves from.
 *
 * ── REPORTED ─────────────────────────────────────────────────────────
 *
 * "why invoice is getting send from my email.. it must go through
 * accounts email"
 *
 * An invoice is the company's document, not the salesperson's. It carries
 * the company's bank details and it is what an accounts department will
 * reply to, chase and file. Going out from whoever happened to be signed
 * in means the customer replies to a person who may be on leave, may have
 * left, and in any case is not the one who can answer "has this been
 * received".
 *
 * The CRM already knew how to send from a shared mailbox — the picker on
 * the mailer screen, `may_send_from` on the server, the shared mailboxes
 * in Settings. The invoice send simply never asked for one, so the mailer
 * fell through to the signed-in person's own.
 *
 * ── IT IS NOT A FALLBACK ─────────────────────────────────────────────
 *
 * Where accounts@ is configured and the sender has not been granted it,
 * this REFUSES rather than quietly sending from their own address. A
 * silent fallback is the bug being reported: it looks like it worked,
 * and the wrong address is only discovered in the customer's reply.
 *
 * Nothing configured is a different thing from a configured mailbox that
 * cannot be used, and the two must never be reported the same way.
 */

export interface Mailbox {
  id: string;
  email: string;
}

export type InvoiceSender =
  /** Send from this shared mailbox. */
  | { from: "mailbox"; accountId: string; email: string }
  /** Nothing is configured: the signed-in person's own, as before. */
  | { from: "me"; why: string }
  /** Configured, but this person may not use it. Do not send. */
  | { from: "blocked"; why: string };

/** The mailbox id an admin chose for invoices, or "" for nobody's. */
export function readInvoiceFrom(settings: Record<string, unknown> | null | undefined): string {
  const stored = (settings?.["invoiceEmail"] ?? {}) as Record<string, unknown>;
  return String(stored["fromAccountId"] ?? "").trim();
}

/** The address of the configured mailbox, for showing in Settings. */
export function invoiceFromLabel(
  settings: Record<string, unknown> | null | undefined,
  mailboxes: readonly Mailbox[],
): string {
  const id = readInvoiceFrom(settings);
  return mailboxes.find((m) => m.id === id)?.email ?? "";
}

export function invoiceSender(opts: {
  settings: Record<string, unknown> | null | undefined;
  /** The mailboxes THIS person may send from — the server's own answer. */
  mailboxes: readonly Mailbox[];
}): InvoiceSender {
  const wanted = readInvoiceFrom(opts.settings);
  if (!wanted) {
    return {
      from: "me",
      why: "Invoices go out from your own mailbox. An admin can set an accounts mailbox in Settings → Integrations.",
    };
  }

  const box = opts.mailboxes.find((m) => m.id === wanted);
  if (!box) {
    return {
      from: "blocked",
      /* NAMED, NOT HINTED AT. "You cannot send this" with no next step is
         how a person decides the CRM is broken and emails it by hand. */
      why: "Invoices are set to go from the accounts mailbox, which you have not been granted. Ask an admin to give you access to it, or to clear the setting.",
    };
  }

  return { from: "mailbox", accountId: box.id, email: box.email };
}
