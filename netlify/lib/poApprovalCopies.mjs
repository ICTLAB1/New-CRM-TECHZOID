import { isSaas } from "../../api/lib/saas/context.mjs";
/**
 * Who is copied on a decided purchase order.
 *
 * Asked for: "on approval email notification must be sent to same agent
 * who created the PO and cc to kuldeep.k@techzoidtechnologies.com", and
 * then "cc kuldeep on rejections too". The agent who raised it is the
 * recipient of every decision; this is the standing copy, and it goes on
 * both of them.
 *
 * It is the DECISION that is copied, never the request. An order still
 * sitting on an Admin's desk is nobody else's business yet: purchasing
 * hears what was settled, and is not drawn into the deciding.
 *
 * Its own file so the rule can be tested without standing up a mailbox,
 * a database and a signed-in user to find out who would have been on the
 * CC line.
 */

/** Used when the company's settings say nothing. */
export const DEFAULT_PO_APPROVAL_CC = "kuldeep.k@techzoidtechnologies.com";

/**
 * @param configured  The company's `poApprovalCc` setting. `undefined` or
 *                    `null` means it was never set and the default
 *                    applies; an empty string means somebody turned the
 *                    copy OFF, which is not the same thing and must not
 *                    quietly fall back.
 * @param already     Addresses already on the To line. Nobody is copied
 *                    on a message they are receiving — a mail that
 *                    arrives twice reads as a system that has lost track
 *                    of who it is writing to.
 */
export function approvalCopies(configured, already = []) {
  const raw = configured === undefined || configured === null
    ? (isSaas() ? "" : DEFAULT_PO_APPROVAL_CC)
    : String(configured);

  const taken = new Set(
    (already ?? []).filter(Boolean).map((a) => String(a).trim().toLowerCase()),
  );

  const out = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const address = part.trim();
    /* Deliberately strict rather than clever: this list is typed by hand
       into a settings box, and an address that does not look like one is
       a typo to drop, not a thing to guess at. */
    if (!/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(address)) continue;
    const key = address.toLowerCase();
    if (taken.has(key)) continue;
    taken.add(key);
    out.push(address);
  }
  return out;
}
