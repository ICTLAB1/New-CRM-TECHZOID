import { EMAIL_RE } from "./validate.mjs";

/**
 * Who else is copied on a customer's renewal reminder.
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
