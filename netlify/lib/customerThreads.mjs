/**
 * The email a salesperson has exchanged with one customer.
 *
 * Asked for: the customer panel should show the email threads too.
 *
 * READ LIVE FROM THE MAILBOX, NOT FROM A LOG. The CRM sends through
 * mailer.mjs and could have logged every send from today onwards — but a
 * log starts empty, so every customer this company has dealt with for
 * years would show nothing, which is the problem, not the fix. The mailbox
 * already holds the whole correspondence, both directions, going back as
 * far as the mailbox does. Reading it is complete the moment it ships.
 *
 * It also catches what a send log never could: the replies, and every mail
 * a salesperson wrote to the customer by hand in Outlook, which is most of
 * the real correspondence in a business like this.
 *
 * ALWAYS THE SIGNED-IN PERSON'S OWN MAILBOX. The caller passes a customer
 * id, never an address and never a search term: the addresses are resolved
 * here from that customer's own record. Letting the browser name the
 * search would turn an endpoint that answers "my mail with this customer"
 * into one that answers "my mail containing anything".
 */

/** Everything written down as a way to reach this customer. */
export function addressesFor(customer, contacts = []) {
  const out = [];
  const add = (v) => {
    const s = String(v ?? "").trim().toLowerCase();
    /* The cheapest possible check that it IS an address. A blank, a dash or
       "n/a" sitting in an email field would otherwise become a mailbox
       search for "n/a", which matches a great deal of mail belonging to
       nobody. */
    if (s.includes("@") && s.includes(".") && !out.includes(s)) out.push(s);
  };
  add(customer?.email);
  add(customer?.data?.email);
  for (const c of contacts) { add(c?.email); add(c?.data?.email); }
  return out;
}

/**
 * Which way a message went.
 *
 * FROM THE FOLDER, NOT THE FROM ADDRESS. A mail in Sent Items is one we
 * sent, whatever address it claims to be from — and a reply the customer
 * sent from a personal address, or a colleague's forward, is still in the
 * inbox. Reading the From line instead would mislabel every message sent
 * on behalf of a shared mailbox, which is how this company sends most of
 * its invoices.
 */
export function directionOf(folder) {
  return String(folder).toLowerCase() === "sentitems" ? "out" : "in";
}

/**
 * One customer's correspondence, newest first.
 *
 * Graph is asked once per folder because the folder is what makes the
 * direction knowable. A single mailbox-wide search would be one call, and
 * then every message would need its direction guessed from its headers.
 *
 * @param {(opts: {folder: string, search: string, top: number}) => Promise<{ok: boolean, messages?: unknown[], error?: string}>} list
 */
export async function customerThreads(list, addresses, { top = 25 } = {}) {
  /* NO EARLY RETURN FOR AN EMPTY ADDRESS LIST. There was one, and it was
     dead: the loop below is over the addresses, so with none there is no
     call to make and nothing to dedupe. A guard that cannot change the
     answer reads as though it protects something, and the next person to
     touch the loop trusts it instead of the loop. The thing that actually
     matters — that no address means no mailbox search — is held by the
     test, not by this line.

     ONE ADDRESS PER CALL. Graph's $search takes a KQL string, and an OR of
     several participants is accepted by the parser but quietly returns the
     first term's results on some mailboxes. Asking separately costs more
     calls and is the only form that is reliably complete. */
  const folders = ["inbox", "sentitems"];
  const seen = new Set();
  const messages = [];
  const failures = [];

  for (const folder of folders) {
    for (const address of addresses) {
      let got;
      try {
        got = await list({ folder, search: `participants:${address}`, top });
      } catch (err) {
        failures.push(String(err?.message ?? err));
        continue;
      }
      if (!got?.ok) { failures.push(String(got?.error ?? "Could not read the mailbox.")); continue; }
      for (const m of got.messages ?? []) {
        /* The same message comes back once per address it involves — a mail
           to two people at the customer is one mail, not two. */
        const id = String(m?.id ?? "");
        if (!id || seen.has(id)) continue;
        seen.add(id);
        messages.push({
          id,
          conversationId: String(m?.conversationId ?? ""),
          direction: directionOf(folder),
          subject: String(m?.subject ?? ""),
          preview: String(m?.preview ?? ""),
          at: String(m?.receivedAt ?? ""),
          from: String(m?.from?.address ?? ""),
          hasAttachments: !!m?.hasAttachments,
        });
      }
    }
  }

  messages.sort((a, b) => String(b.at).localeCompare(String(a.at)));

  /* PARTIAL IS NOT COMPLETE. If some folder or address could not be read,
     say so — a thread list that silently lost half the correspondence is
     worse than one that admits it, because nobody can tell by looking. */
  return {
    ok: true,
    messages,
    searched: addresses,
    partial: failures.length > 0 ? failures[0] : undefined,
  };
}
