import { EMAIL_RE } from "./validate.mjs";

/**
 * Who else is copied on anything this customer is sent.
 *
 * ── IT IS NOT ONLY RENEWALS ──────────────────────────────────────────
 *
 * It began as the renewal reminder's Cc, and the field on the form said
 * so. REPORTED: "this must be sent always cc to and for renewals too."
 * The people on it — a purchase manager, whoever approves the spend —
 * want the invoice and the payment reminder every bit as much as the
 * renewal notice, and a list that is honoured by one email in four is a
 * list nobody can rely on. So this is now the customer's standing Cc, and
 * every customer-facing send reads it: renewals, invoices, payment
 * reminders and acknowledgements alike. The file keeps its name because
 * renaming it would move a tested module for no behaviour.
 *
 * ── WHY THIS IS PER CUSTOMER ─────────────────────────────────────────
 *
 * The people who need to see a renewal notice are usually the customer's
 * own — their purchase manager, the person who signs off the spend, the
 * colleague who actually uses the licence. That is a different list for
 * every customer, so it lives on the customer record rather than in one
 * company-wide setting.
 *
 * ── CC, VISIBLY ──────────────────────────────────────────────────────
 *
 * These addresses go in the Cc header, where the customer can see them.
 * That is the right shape for people who are part of the conversation and
 * the wrong shape for copying our own manager onto a customer-facing
 * email — the header would show the customer an internal address, and
 * their Reply-all would reach it. Nothing here is a place to put an
 * internal mailbox.
 *
 * ── THE SERVER DECIDES, NOT THE FORM ─────────────────────────────────
 *
 * The field is free text somebody typed, and `data` is a jsonb column that
 * has been written by older builds and can be edited by hand. So this
 * parses rather than trusts: whatever shape arrives, what leaves is a list
 * of things that are addresses. A warning on the form is a convenience;
 * this is the rule.
 */

/**
 * How many may be copied.
 *
 * A renewal notice is not a mailing list. The cap is here because the
 * field is free text and a paste of a whole address book would otherwise
 * go out under the customer's own name, visibly, with no step in between
 * that anybody reviewed.
 */
export const MAX_CC = 10;

/** Comma, semicolon, newline or plain space — however people paste them. */
const SEPARATORS = /[,;\s]+/;

/**
 * The Cc list for one reminder.
 *
 * @param customer The customer row, as the job holds it (`.data` carries
 *                 the record).
 * @param to       The address the reminder is going to, so nobody is both
 *                 To and Cc — a duplicate in one inbox, and a reply thread
 *                 that shows the same person twice.
 */
export function ccEmailsFor(customer, to = "") {
  const raw = customer?.data?.ccEmails;

  /* WHATEVER SHAPE ARRIVED, AS TEXT. A string as typed is the normal case.
     An array — which a record edited by hand or written by a later form may
     hold — needs no branch of its own: it stringifies to a comma-separated
     list, and comma is one of the separators.

     There WAS a branch for it, and removing it made this strictly better.
     It mapped each element and kept it whole, so an element pasted from a
     mail client as `Rahul Sharma <rahul@example.com>` matched nothing and
     was dropped. Split as text, the same paste yields the address. */
  const parts = String(raw ?? "").split(SEPARATORS);

  const seen = new Set();
  const skip = String(to ?? "").trim().toLowerCase();
  if (skip) seen.add(skip);

  const out = [];
  for (const part of parts) {
    const address = part.trim().replace(/^<|>$/g, "");
    if (!EMAIL_RE.test(address)) continue;
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    /* The spelling they typed is kept. Only the comparison is
       case-insensitive: the part before the @ is case-sensitive by the
       letter of the spec, and rewriting somebody's address is not this
       function's business. */
    out.push(address);
    if (out.length >= MAX_CC) break;
  }
  return out;
}

/**
 * The same list, for a job that holds a customer ID rather than the row.
 *
 * THE PAYMENT TRACKER WORKS FROM BILLS, not customers: a reminder knows
 * `customer_id` and nothing else about them. Rather than teach every
 * sender to fetch and unwrap a customer row, they ask here.
 *
 * NEVER THROWS, AND NEVER BLOCKS A SEND. A customer row that cannot be
 * read is a shorter Cc list, not a reminder that does not go out: the
 * person who is actually owed the money is in the To line, and losing
 * their colleague off the copy is not a reason to lose the letter.
 *
 * @param admin      a service-role client
 * @param customerId the customer, or null for a bill not matched to one
 * @param to         the address it is going to, so nobody is both To and Cc
 * @param extra      addresses from the record itself, merged and deduped
 */
export async function customerCcFor(admin, customerId, to = "", extra = []) {
  const merge = (addresses) => {
    const seen = new Set();
    const skip = String(to ?? "").trim().toLowerCase();
    if (skip) seen.add(skip);
    const out = [];
    for (const address of addresses) {
      const key = String(address ?? "").trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(String(address).trim());
      if (out.length >= MAX_CC) break;
    }
    return out;
  };

  /* The record's own Cc comes first: somebody typed it against this
     particular bill, and if the cap bites it is the list that should
     survive. */
  const own = ccEmailsFor({ data: { ccEmails: Array.isArray(extra) ? extra.join(",") : extra } }, to);

  if (!customerId) return merge(own);

  try {
    const { data } = await admin
      .from("customers").select("data").eq("id", customerId).maybeSingle();
    return merge([...own, ...ccEmailsFor(data ?? null, to)]);
  } catch (err) {
    console.error("standing cc: could not read customer", customerId, "—", err?.message ?? err);
    return merge(own);
  }
}
