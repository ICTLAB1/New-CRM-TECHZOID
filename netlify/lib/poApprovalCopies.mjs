/**
 * Who is copied on an approved purchase order.
 *
 * Asked for: "on approval email notification must be sent to same agent
 * who created the PO and cc to kuldeep.k@techzoidtechnologies.com". The
 * agent who raised it is the recipient of every decision already; this
 * is the standing copy, and it goes on the APPROVED mail only — a
 * rejected order commits the company to nothing, and copying a third
 * person on "your order was turned down" is a different thing from
 * keeping purchasing informed of what has been sanctioned.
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
    ? DEFAULT_PO_APPROVAL_CC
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
