import type { Customer } from "./customer";

/**
 * Leads that arrived while nobody was looking.
 *
 * ── WHY THEY NEED ANYTHING ───────────────────────────────────────────
 *
 * ASKED FOR: "when a new lead is added in CRM, it must show a popup and
 * ask whom to assign this lead."
 *
 * A lead typed into the CRM is typed by somebody, and it is theirs. A
 * lead from the website is created by a background job at three in the
 * morning with nobody present, and it has to be owned by SOMEBODY the
 * moment it is written — a customer row owned by nobody is invisible to
 * the whole team under row-level security, which loses the lead more
 * thoroughly than never fetching it. So websiteApply puts it on the
 * configured inbound owner, or on the first Admin.
 *
 * Which is why one person's name is against every row on the list, and
 * why nobody else knows the lead exists. The owner it landed on is a
 * PLACE TO KEEP IT, not a decision about who is working it, and this is
 * the flag that says so.
 *
 * ── WHAT THE FLAG MEANS ──────────────────────────────────────────────
 *
 * `assignmentPending` is set once, by the server, when a website event
 * creates a customer that was not there before. It means "no human has
 * said whose this is yet". It is cleared by somebody deciding — handing
 * it to a colleague, or keeping it — and never by anything else.
 *
 * NOT SET ON AN UPDATE. A website event about a lead somebody is already
 * working must not put it back in the queue, or every activity logged
 * against it asks the question again.
 */

/** A lead the server created and nobody has claimed. */
export function isAwaitingAssignment(c: Pick<Customer, "assignmentPending">): boolean {
  return c.assignmentPending === true;
}

/** Those leads, oldest first: the one that has waited longest is the one
 *  most likely to have gone cold, so it is the one to answer first. */
export function awaitingAssignment(customers: readonly Customer[]): Customer[] {
  return customers
    .filter(isAwaitingAssignment)
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
}

/**
 * Who may answer the question.
 *
 * ADMINS ONLY. Asked for after managers started being interrupted by it:
 * "why manager also getting popups to assign the leads? this option must
 * be with admin only."
 *
 * WHO A LEAD GOES TO IS THE BUSINESS'S DECISION, not a question to put to
 * whoever happens to open the screen first. A manager answering it was
 * deciding the division of new business for the whole team, and the
 * dialog opens by itself — so it was being decided by accident, by
 * whoever logged in that morning.
 *
 * A SALESPERSON COULD NOT ACT ON IT ANYWAY. The database's policy on
 * customers lets somebody leave a row only if they own it or they are
 * privileged, so for them the dialog would be one that lies. This rule is
 * narrower than the database's, deliberately: a manager still CAN be
 * handed a lead, and still has Reassign on the list for a change somebody
 * asked them to make. What they no longer get is the unprompted question.
 */
export function mayAssign(role: string | null | undefined): boolean {
  return role === "Admin";
}

/** Hand it to somebody. The question is answered either way, so the flag
 *  comes off whether the owner changed or not. */
export function assignTo(c: Customer, ownerId: string, when = Date.now()): Customer {
  const next: Customer = { ...c, assignmentPending: undefined, assignedAt: when, updatedAt: when };
  if (ownerId) next.ownerId = ownerId;
  return next;
}

/** Keep it where it landed — a decision, not a dismissal. */
export function keepAsIs(c: Customer, when = Date.now()): Customer {
  return assignTo(c, "", when);
}
