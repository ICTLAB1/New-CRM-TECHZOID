import { normalizeSubscription, type Subscription } from "./expiry";

/**
 * Putting a saved subscription back into the list.
 *
 * WHY THIS IS NOT WRITTEN TWICE. Until now this lived inside the renewals
 * screen's own `save`, which was fine while that screen was the only place
 * a subscription could be born. It is not any more — one can be added from
 * a customer's account as well — and two copies of "normalise it, then put
 * it where it goes" is two places for the perpetual rule to be forgotten.
 *
 * NORMALISE FIRST, ALWAYS. A licence bought outright has no term, and
 * `normalizeSubscription` strips the countdown a perpetual row should never
 * have had. Skipping it on the second entry point would produce rows the
 * renewals screen then chases for a renewal that cannot happen.
 *
 * It replaces by id rather than appending blindly, because the same editor
 * both creates and edits: an edit that appended would leave the old row
 * beside the new one and double the customer's licence count.
 */
export function saveSubscription(
  list: readonly Subscription[],
  raw: Subscription,
): Subscription[] {
  const sub = normalizeSubscription(raw);
  return list.some((s) => s.id === sub.id)
    ? list.map((s) => (s.id === sub.id ? sub : s))
    : [sub, ...list];
}

/**
 * A blank subscription, ready for the editor.
 *
 * `ownerId` IS REQUIRED AND NOT DEFAULTED. `owner_id` on the table is a
 * NOT NULL uuid; a record created with "" does not fail a polite
 * validation, it reaches Postgres as "invalid input syntax for type uuid"
 * (22P02) and surfaces to the person as the generic "that change couldn't
 * be saved". It is also what row-level security reads to decide who may
 * ever see the row again. This cost us every new subscription once; the
 * signature is the reason it cannot happen silently a second time.
 *
 * `customerId` is optional because the renewals screen asks for it and a
 * customer's own account already knows it.
 */
export function blankSubscription(
  ownerId: string,
  customer?: { id: string; name?: string },
): Subscription {
  return {
    id: Math.random().toString(36).slice(2, 10),
    ownerId,
    status: "Active",
    renewalStage: "Upcoming",
    ...(customer ? { customerId: customer.id, customerName: customer.name ?? "" } : {}),
  };
}
