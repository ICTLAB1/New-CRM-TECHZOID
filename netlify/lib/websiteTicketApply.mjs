import { readTicketRaised, readTicketReply } from "./websiteTickets.mjs";

/**
 * Putting a ticket raised on techzoidtechnologies.com onto this desk.
 *
 * Runs on the signed channel only — the website is the sole caller, and the
 * signature is checked before anything here is reached. So this module's job
 * is not "is the caller allowed", it is "does this turn into exactly one
 * ticket, attached to the right company, without losing the customer".
 *
 * ── THE THREE THINGS THAT WOULD GO WRONG ─────────────────────────────
 *
 * 1. A retried delivery makes a SECOND ticket, with its own SLA clock, for
 *    a customer who asked once. Guarded by `website_ref`, unique in 097:
 *    we look first, and the index is the backstop if two deliveries race.
 *
 * 2. A ticket is DROPPED because we cannot work out whose it is. Never
 *    acceptable — the customer has been told we have it. If the email
 *    matches no customer we create one, the same way a website lead
 *    already does, rather than letting the ticket fall on the floor.
 *
 * 3. A customer replies to a ticket we resolved and nobody notices,
 *    because the ticket is sitting in "resolved" where no one is looking.
 *    A reply reopens it.
 */

/**
 * PostgREST `ilike` treats % and _ as wildcards. An address containing one
 * would otherwise match other people's records — `a_b@x.com` would match
 * `aXb@x.com` — which on a support desk means one company's ticket filed
 * against another company's account.
 */
const escapeLike = (value) => String(value).replace(/([\\%_])/g, "\\$1");

/** Who owns a customer created from the website. Mirrors websiteApply. */
async function inboundOwner(admin) {
  const { data: settingsRow } = await admin.from("settings").select("data").eq("id", "main").maybeSingle();
  const configured = ((settingsRow?.data ?? {}).webhook ?? {}).inboundOwnerId;
  if (configured) return String(configured);

  const { data: admins } = await admin
    .from("profiles").select("id").eq("role", "Admin").order("created_at").limit(1);
  return admins?.[0]?.id ?? null;
}

/**
 * The customer this ticket belongs to.
 *
 * By verified email: the website confirms an address at sign-up, and this
 * arrives over the signed channel, so the address is as good as the one a
 * salesperson would type. Matched case-insensitively, because people
 * capitalise their own address inconsistently and two records for one
 * company is its own kind of wrong.
 */
async function customerFor(admin, ticket, companyName) {
  const email = ticket.contact_email;

  if (email) {
    const { data: found } = await admin
      .from("customers").select("id").ilike("data->>email", escapeLike(email)).limit(1);
    if (found?.[0]?.id) return { id: found[0].id, created: false };
  }

  /* No match. Create, rather than lose the ticket. */
  const owner = await inboundOwner(admin);
  if (!owner) return { id: null, created: false, reason: "No owner configured and no Admin to fall back to." };

  const id = `WEB-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`.toUpperCase();
  const { error } = await admin.from("customers").insert({
    id,
    owner_id: owner,
    data: {
      company: companyName || ticket.contact_name || email || "Website account",
      contact: ticket.contact_name || "",
      email: email || "",
      phone: ticket.contact_phone || "",
      stage: "lead",
      /* Says where it came from, so a salesperson looking at a thin record
         knows it was made by a support ticket rather than half-entered by
         a colleague who got interrupted. */
      source: "Website support ticket",
    },
  });
  if (error) return { id: null, created: false, reason: error.message };

  return { id, created: true };
}

/** A ticket raised by a customer in their website account. */
export async function applyTicketRaised(admin, envelope) {
  const read = readTicketRaised(envelope);
  if (!read.ok) return { ok: false, reason: read.reason };

  const { ticket } = read;

  /* Already here? Then this is a retry of a delivery that timed out after
     we had in fact stored it. Succeed quietly: the website needs to hear
     "yes, we have it" so it stops retrying. */
  const { data: already } = await admin
    .from("support_tickets").select("id, reference").eq("website_ref", ticket.website_ref).maybeSingle();
  if (already) return { ok: true, duplicate: true, reference: already.reference };

  const company = String(envelope?.data?.company ?? envelope?.data?.contact?.company ?? "").trim().slice(0, 200);
  const customer = await customerFor(admin, ticket, company);
  if (!customer.id) return { ok: false, reason: customer.reason ?? "Could not place the ticket with a customer." };

  const { data: row, error } = await admin.from("support_tickets").insert({
    customer_id: customer.id,
    website_ref: ticket.website_ref,
    subject: ticket.subject,
    body: ticket.body,
    category: ticket.category,
    product: ticket.product,
    source: ticket.source,
    contact_name: ticket.contact_name,
    contact_email: ticket.contact_email,
    contact_phone: ticket.contact_phone,
    /* Priority, and therefore both SLA clocks, are left to the default and
       the 095 trigger. The customer does not set our priorities: a ticket
       that arrived marked "urgent" would outrank every one the team has
       already triaged. */
  }).select("id, reference").single();

  if (error) {
    /* The unique index won the race: another delivery of the same ticket
       landed between our look and our insert. That is a duplicate, not a
       failure — the ticket exists, which is all the website needs. */
    if (error.code === "23505") {
      const { data: raced } = await admin
        .from("support_tickets").select("reference").eq("website_ref", ticket.website_ref).maybeSingle();
      return { ok: true, duplicate: true, reference: raced?.reference ?? null };
    }
    return { ok: false, reason: error.message };
  }

  return { ok: true, reference: row.reference, customerCreated: customer.created };
}

/** A customer's reply, typed on the website. */
export async function applyTicketReply(admin, envelope) {
  const read = readTicketReply(envelope);
  if (!read.ok) return { ok: false, reason: read.reason };

  const { reply } = read;

  const { data: ticket } = await admin
    .from("support_tickets").select("id, status").eq("website_ref", reply.website_ref).maybeSingle();

  /* A reply to a ticket we never received. Ignored rather than failed: a
     retry will not make the ticket appear, so there is nothing to wait for. */
  if (!ticket) return { ok: false, ignore: true, reason: "No ticket here with that website reference." };

  const { error } = await admin.from("support_ticket_events").insert({
    ticket_id: ticket.id,
    website_event_id: reply.website_event_id,
    kind: reply.kind,
    internal: reply.internal,
    by_customer: reply.by_customer,
    body: reply.body,
    author_name: reply.author_name,
  });

  /* Said twice by a retry. The thread already has it. */
  if (error?.code === "23505") return { ok: true, duplicate: true };
  if (error) return { ok: false, reason: error.message };

  /* THE CUSTOMER CAME BACK. A reply on a ticket we had put down means we
     had not finished. Reopening puts it in front of the team again; the
     095 trigger restarts the clocks and counts the reopen. Without this
     the customer is answering into a ticket nobody is looking at. */
  if (ticket.status === "resolved" || ticket.status === "closed") {
    await admin.from("support_tickets").update({ status: "open" }).eq("id", ticket.id);
    return { ok: true, reopened: true };
  }

  return { ok: true };
}

/** Dispatch, so the two ingest routes share one entry point. */
export async function applyWebsiteTicketEvent(admin, kind, envelope) {
  if (kind === "support.ticket_raised") return applyTicketRaised(admin, envelope);
  if (kind === "support.ticket_replied") return applyTicketReply(admin, envelope);
  return { ok: false, ignore: true, reason: "Not a ticket event." };
}
