import { useEffect, useState } from "react";

import { invoiceSender, readInvoiceFrom, type InvoiceSender } from "../../domain/customers/invoiceSender";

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
 * NOTHING IS ASKED WHERE NOTHING IS CONFIGURED. Most workspaces have no
 * accounts mailbox, and the answer is then "your own" with no lookup to
 * wait for — a dialog that refuses the first press while it checks
 * something it did not need to check is its own fault.
 *
 * WHERE ONE IS CONFIGURED the answer is null until the server has said
 * which mailboxes this person may use, and a caller must wait rather
 * than assume. Assuming "none configured" for a second would send that
 * invoice from the wrong address — the exact fault this exists to fix.
 */
export function useInvoiceSender(settings: Record<string, unknown>): InvoiceSender | null {
  const wanted = readInvoiceFrom(settings);
  const [mailboxes, setMailboxes] = useState<{ id: string; email: string }[] | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void (async () => {
      try {
        const { mySendingAccounts } = await import("../../data/outreach");
        const rows = await mySendingAccounts();
        if (live) setMailboxes(rows.map((r) => ({ id: r.id, email: r.email })));
      } catch {
        /* A list that could not be read is an empty one: the configured
           mailbox then reads as "not granted to you", which is refused
           with a reason rather than sent from the wrong address. */
        if (live) setMailboxes([]);
      }
    })();
    return () => { live = false; };
  }, [wanted]);

  if (!wanted) return invoiceSender({ settings, mailboxes: [] });
  if (mailboxes === null) return null;
  return invoiceSender({ settings, mailboxes });
}
