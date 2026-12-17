import { useEffect, useState } from "react";

import { invoiceSender, type InvoiceSender, type Mailbox } from "../../domain/customers/invoiceSender";

/**
 * Which mailbox this person's invoices will leave from.
 *
 * ONE ANSWER FOR BOTH SENDS. An invoice goes by itself when its bill is
 * saved, and again from the Send dialog. Asking the question twice, in
 * two places, is how one of them starts sending from the wrong address.
 *
 * The list is the server's own answer to "which mailboxes may I use" —
 * `my_sending_accounts`, built from the same rule the send endpoint
 * checks against, so the screen cannot offer a mailbox the send would
 * then refuse.
 *
 * THE LIST IS ALWAYS FETCHED, even with nothing configured: a mailbox
 * plainly called accounts@ is the default, and it cannot be recognised
 * without looking. So the answer is null until the server has replied,
 * and a caller must WAIT rather than assume. Assuming "my own" for a
 * second would send that invoice from the wrong address — the exact
 * fault this exists to fix.
 */
export function useInvoiceSender(settings: Record<string, unknown>): InvoiceSender | null {
  const [mailboxes, setMailboxes] = useState<Mailbox[] | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { mySendingAccounts } = await import("../../data/outreach");
        const rows = await mySendingAccounts();
        if (live) setMailboxes(rows.map((r) => ({ id: r.id, email: r.email, isMine: r.isMine })));
      } catch {
        /* A list that could not be read is an empty one: the configured
           mailbox then reads as "not granted to you", which is refused
           with a reason rather than sent from the wrong address. */
        if (live) setMailboxes([]);
      }
    })();
    return () => { live = false; };
  }, []);

  if (mailboxes === null) return null;
  return invoiceSender({ settings, mailboxes });
}
