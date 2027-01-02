import { clientIp, fail, guard, json } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { resolvePortalCaller } from "../lib/portalCaller.mjs";
import { publicTicket, readTicketDraft } from "../lib/portalTickets.mjs";

/**
 * A customer raising a support ticket from their own portal.
 *
 * THE ONE RULE THIS FILE EXISTS TO ENFORCE: the ticket is filed against
 * the customer the LINK belongs to, never against a customer named in the
 * request. The body carries a subject, a description and a category, and
 * nothing else is read from it. Everything identifying is taken from the
 * token, which was already hashed, looked up and checked for expiry.
 *
 * Get that wrong and anybody holding any valid portal link — a customer,
 * a forwarded email, an old link in somebody's history — could file
 * tickets against any other customer by changing one string.
 *
 * WHY POST AND NOT THE MAIN PORTAL FUNCTION. portal.mjs is a GET that
 * reads. This writes. Keeping them apart means the read path cannot be
 * made to write by a crafted query string, and the write path can be
 * rate limited on its own much tighter budget.
 */

/* Deliberately mean. A person reporting a problem files one ticket, then
   maybe a second when they remember something. Six an hour from one
   address is not somebody with six problems. */
const PER_HOUR = 6;

export async function handler(event) {
  const stop = guard(event, "POST", "POST, OPTIONS");
  if (stop) return stop;

  /* A link or a sign-in; see ../lib/portalCaller.mjs. The rule this
     file exists to enforce is unchanged — the ticket is filed against
     whoever the CREDENTIAL says, never against a customer named in the
     request — and now there are two kinds of credential. */
  const token = str(event.queryStringParameters?.t, 200);
  const session = str(event.queryStringParameters?.s, 200);
  if (!token && !session) return fail(event, 400, "This link looks incomplete.", null, "POST, OPTIONS");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "We can't raise tickets just now.", err?.message, "POST, OPTIONS");
  }

  /* On the IP, not the token, for the same reason as portal.mjs: the
     traffic worth stopping is one address working through many links. */
  const rl = await consume(admin, "portal-ticket", clientIp(event), {
    limit: PER_HOUR,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return fail(event, 429, tooManyMessage(rl.retryAfterSeconds), null, "POST, OPTIONS");
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return fail(event, 400, "We couldn't read that.", null, "POST, OPTIONS");
  }

  try {
    const found = await resolvePortalCaller(admin, { token, session });
    if (!found.ok) {
      /* Same answer whatever went wrong, as elsewhere: a different message
         for "revoked" than for "never existed" is a probe oracle. */
      console.warn("portal ticket access rejected:", found.via, found.reason);
      return json(event, 200, {
        valid: false,
        ...(found.via === "session" ? { signedOut: true } : {}),
      }, "POST, OPTIONS");
    }
    const link = { customer_id: found.customerId, id: found.link?.id ?? null };

    const read = readTicketDraft(body);
    if (!read.ok) return fail(event, 400, read.error, null, "POST, OPTIONS");

    /* Who to reply to. Read from the customer record rather than accepted
       from the request: a ticket that can name its own reply address is a
       way to make our support team email a stranger on our letterhead. */
    const { data: customer } = await admin
      .from("customers").select("data").eq("id", link.customer_id).maybeSingle();
    if (!customer) return json(event, 200, { valid: false }, "POST, OPTIONS");

    const d = customer.data ?? {};
    const contactName = str(d.contactName ?? d.contact_name ?? d.name, 120) || "";
    const contactEmail = str(d.email ?? d.contactEmail, 200) || "";

    const { data: row, error } = await admin
      .from("support_tickets")
      .insert({
        customer_id: link.customer_id,  /* FROM THE TOKEN. Never from the body. */
        token_id: link.id ?? null,
        subject: read.draft.subject,
        body: read.draft.body,
        category: read.draft.category,
        contact_name: contactName,
        contact_email: contactEmail,
        /* status and priority left to the table's defaults: 'open' and
           'normal'. A customer does not open a ticket already urgent. */
      })
      .select("id, reference, subject, body, category, status, created_at, updated_at, resolved_at")
      .single();

    if (error) {
      console.error("support ticket insert failed:", error.message);
      return fail(event, 500, "We couldn't file that. Please try again, or email us.",
        error.message, "POST, OPTIONS");
    }

    return json(event, 200, { valid: true, ticket: publicTicket(row) }, "POST, OPTIONS");
  } catch (err) {
    return fail(event, 500, "We couldn't file that. Please try again, or email us.",
      err?.message, "POST, OPTIONS");
  }
}
