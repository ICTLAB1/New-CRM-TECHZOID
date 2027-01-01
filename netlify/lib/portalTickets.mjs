/**
 * Support tickets, as the portal is allowed to see and write them.
 *
 * THIS IS AN ALLOWLIST, like portalView.mjs next to it, and for the same
 * reason: the row this reads from has columns a customer must never see.
 * `assigned_to` names an employee, `priority` is what we privately think
 * of their problem, and `token_id` identifies the link. None of the three
 * is returned, and the way to keep it that way is to build the reply from
 * a list of fields rather than to delete from the row.
 *
 * So: no `...row`, no `delete`. Name each field or it does not travel.
 */

const text = (v, max) => String(v ?? "").slice(0, max);

/** What the customer's own portal may see of their ticket. */
export function publicTicket(row) {
  return {
    id: String(row?.id ?? ""),
    reference: text(row?.reference, 40),
    subject: text(row?.subject, 200),
    body: text(row?.body, 4000),
    category: text(row?.category, 40),
    status: text(row?.status, 40),
    createdAt: String(row?.created_at ?? ""),
    updatedAt: String(row?.updated_at ?? ""),
    resolvedAt: row?.resolved_at ? String(row.resolved_at) : null,
    /* Deliberately absent: priority, assigned_to, token_id.
       A customer reading "priority: low" on the problem stopping their
       business is a conversation nobody wants to have, and it is not
       information they can act on. */
  };
}

/* The categories the table's check constraint allows. Kept in step with
   supabase/092_support_tickets.sql and with src/domain/support/ticket.ts.
   A value outside this set would be rejected by the database anyway —
   refusing it here turns a 500 into a sentence the customer can act on. */
const CATEGORIES = new Set(["licence", "tenant", "billing", "technical", "other"]);

const MAX_SUBJECT = 140;
const MAX_BODY = 4000;

/**
 * Check what the customer sent, and return only the columns they may set.
 *
 * NOTE WHAT IS NOT HERE: customer_id. It is not taken from the request at
 * all — the caller supplies it from the verified token. If it were a
 * field on this object, anybody holding any valid portal link could file
 * tickets against anybody else's account by changing one string.
 *
 * status and priority are likewise absent. A customer does not get to
 * open a ticket already marked urgent, or already resolved.
 */
export function readTicketDraft(body) {
  const subject = text(body?.subject, MAX_SUBJECT + 1).trim();
  if (!subject) return { ok: false, error: "Please say what the problem is." };
  if (subject.length > MAX_SUBJECT) {
    return {
      ok: false,
      error: `Please keep the subject under ${MAX_SUBJECT} characters — the detail can go below.`,
    };
  }

  const detail = text(body?.body, MAX_BODY + 1);
  if (detail.length > MAX_BODY) {
    return { ok: false, error: `That is longer than we can accept (${MAX_BODY} characters).` };
  }

  /* An unrecognised category becomes "other" rather than a refusal. The
     customer has already written the problem down; throwing that away
     over a dropdown value is a worse outcome than filing it uncategorised,
     and staff can recategorise in a click. */
  const category = CATEGORIES.has(body?.category) ? body.category : "other";

  return { ok: true, draft: { subject, body: detail, category } };
}
