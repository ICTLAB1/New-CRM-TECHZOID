/**
 * Who may delete a record, and what should be cancelled instead.
 *
 * ASKED FOR: "admin only can delete", answering "No delete options
 * anywhere either".
 *
 * ── THIS HAS TO AGREE WITH THE DATABASE, NOT GUARD INSTEAD OF IT ─────
 *
 * supabase/085_admin_only_deletes.sql is what actually stops a delete:
 * row-level security refuses it whatever the browser believes. This
 * file exists so the SCREEN agrees with that — a delete button offered
 * to somebody who will be refused is worse than no button, because it
 * reads as a fault in the CRM rather than as a rule.
 *
 * So when the rule changes, both change. The two are deliberately
 * worded the same way: role === "Admin", nothing wider.
 *
 * ── WHY NOT MANAGERS ────────────────────────────────────────────────
 *
 * is_privileged_in() in the schema means Admin OR Manager, and most of
 * the delete policies were on it. That is the right answer for seeing
 * and editing across a company; it is not the right answer for removing
 * a record so completely that nothing is left to explain the gap.
 */

export type Role = "Admin" | "Manager" | "Sales" | "Accounts" | string;

export interface Person {
  role?: Role | null;
}

/** Deleting is an Admin power. The one rule, used everywhere. */
export function mayDelete(person: Person | null | undefined): boolean {
  return String(person?.role ?? "") === "Admin";
}

/**
 * Whether this record should be CANCELLED rather than deleted, even by
 * an Admin.
 *
 * A document that has been sent, paid against, or filed as an
 * accounting record is not a mistake to be erased — it is a fact that
 * happened, and under GST the invoice numbering has to stay continuous.
 * Those are cancelled, which keeps the number and the trail.
 *
 * Deleting is for the row that should never have existed: a test entry,
 * a duplicate filed twice, a bill raised against the wrong order and
 * noticed immediately.
 */
export function shouldCancelInstead(record: {
  status?: string | null;
  paidTotal?: number | null;
  sentAt?: number | string | null;
} | null | undefined): boolean {
  if (!record) return false;
  if (Number(record.paidTotal ?? 0) > 0) return true;
  if (record.sentAt) return true;
  return false;
}

/**
 * What to say when somebody who is not an Admin looks for the button.
 *
 * Named here rather than written into each screen so the answer is the
 * same wherever it is asked, and so it says who CAN do it — a refusal
 * that does not say who to ask is a dead end.
 */
export const DELETE_IS_ADMIN_ONLY =
  "Only an Admin can delete. Cancel it instead, which keeps it on the record.";
