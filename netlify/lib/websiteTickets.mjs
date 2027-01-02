/**
 * The support ticket that exists on both sides.
 *
 * techzoidtechnologies.com has the customer's account area; this CRM has the
 * desk the team works from. A ticket raised there and a ticket here are the
 * same ticket, and this module is the only place that says how the two
 * vocabularies line up.
 *
 * ── WHO OWNS WHAT ────────────────────────────────────────────────────
 *
 * The split is the whole design, and everything below follows from it:
 *
 *   The website owns  subject, description, category, and the customer's
 *                     own replies. The customer wrote them.
 *   This desk owns    priority, the SLA clocks, assignment, internal notes,
 *                     status and the resolution. The team decides them.
 *
 * Each side sends the other only what it owns. Without that rule the two
 * systems overwrite each other every time they sync, and the last one to
 * speak wins — which on a support desk means a ticket someone has just
 * escalated quietly dropping back to normal.
 *
 * Pure: no network, no database. The rules are testable as rules.
 */

/** What the website may tell us. */
export const WEBSITE_TICKET_KINDS = ["support.ticket_raised", "support.ticket_replied"];

const MAX_SUBJECT = 200;
const MAX_BODY = 8_000;
const MAX_REF = 64;

/**
 * Website category → this desk's category, and the product where the
 * website's category implies one.
 *
 * HARDWARE has no counterpart here: 095 put hardware in `product`, not in
 * `category`, because a faulty laptop and a faulty mail rule are both
 * technical problems and only one of them is about a machine. So the
 * category becomes technical and the product carries the rest, which is
 * how the desk's own hardware tickets are already filed.
 *
 * RENEWAL becomes a licence question rather than a billing one. A renewal
 * is decided on what the customer is entitled to run; the invoice follows
 * that decision rather than driving it.
 */
const CATEGORY = {
  LICENSING: { category: "licence", product: null },
  BILLING: { category: "billing", product: null },
  TECHNICAL: { category: "technical", product: null },
  HARDWARE: { category: "technical", product: "hardware" },
  RENEWAL: { category: "licence", product: null },
  OTHER: { category: "other", product: null },
};

export function crmCategory(websiteCategory) {
  const found = CATEGORY[String(websiteCategory ?? "").trim().toUpperCase()];
  /* An unknown category is "other", never a refusal. The website may add a
     category before this CRM learns about it, and a ticket that reaches
     nobody because of a vocabulary mismatch is far worse than one filed
     under the wrong heading. */
  return found ?? { category: "other", product: null };
}

const STATUS_TO_WEBSITE = {
  open: "OPEN",
  in_progress: "IN_PROGRESS",
  resolved: "RESOLVED",
  closed: "CLOSED",
};

/**
 * This desk's status → the website's, with one exception that matters.
 *
 * The website has WAITING_ON_CUSTOMER and this desk does not: here, a ticket
 * we have asked a question about is still `in_progress`. So pushing
 * `in_progress` blindly would turn "waiting for your answer" into "we are
 * working on it" — and the customer, who is the one being waited for, would
 * have no idea they are holding it up.
 *
 * So when the website already says WAITING_ON_CUSTOMER and we say
 * `in_progress`, the website keeps what it has. Both mean the same thing
 * here; one of them tells the customer something true that the other does
 * not. Every other status is ours to set.
 */
export function websiteStatus(crmStatus, currentWebsiteStatus = "") {
  const next = STATUS_TO_WEBSITE[String(crmStatus ?? "").trim().toLowerCase()];
  if (!next) return null;
  if (next === "IN_PROGRESS" && String(currentWebsiteStatus).toUpperCase() === "WAITING_ON_CUSTOMER") {
    return "WAITING_ON_CUSTOMER";
  }
  return next;
}

/** The website's status → ours. WAITING_ON_CUSTOMER folds into in_progress. */
export function crmStatus(websiteStatusValue) {
  const map = {
    OPEN: "open",
    IN_PROGRESS: "in_progress",
    WAITING_ON_CUSTOMER: "in_progress",
    RESOLVED: "resolved",
    CLOSED: "closed",
  };
  return map[String(websiteStatusValue ?? "").trim().toUpperCase()] ?? null;
}

const PRIORITIES = ["low", "normal", "high", "urgent"];

export function websitePriority(crmPriority) {
  const p = String(crmPriority ?? "").trim().toLowerCase();
  return PRIORITIES.includes(p) ? p.toUpperCase() : null;
}

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/* A description keeps its line breaks — it is what the customer typed, and
   a paragraph collapsed onto one line is harder for the team to read. Only
   runs of blank lines and trailing spaces go. */
const body = (value, max = MAX_BODY) =>
  String(value ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

/**
 * A ticket the customer raised on the website.
 *
 * @returns `{ ok: true, ticket }` or `{ ok: false, reason }`.
 */
export function readTicketRaised(envelope) {
  const d = envelope?.data ?? {};

  const websiteRef = text(d.reference, MAX_REF);
  if (!websiteRef) return { ok: false, reason: "No website reference on the ticket." };

  const subject = text(d.subject, MAX_SUBJECT);
  if (!subject) return { ok: false, reason: "A ticket with no subject is not actionable." };

  const message = body(d.message ?? d.body);
  if (!message) return { ok: false, reason: "A ticket with no description is not actionable." };

  const { category, product } = crmCategory(d.category);

  /* The contact comes from the website's account, which verified the email
     at sign-up. We store it so the desk can reply without going and looking
     — but the ticket is LINKED to a customer by the email, not by anything
     the event claims about who they are. That lookup is the caller's job. */
  const contact = d.contact ?? {};

  return {
    ok: true,
    ticket: {
      website_ref: websiteRef,
      subject,
      body: message,
      category,
      product,
      /* Not "portal". The website's account area is a different front door
         with a different sign-in, and a figure that added the two together
         would be answering a question nobody asked. */
      source: "website",
      contact_name: text(contact.name, 200),
      contact_email: text(contact.email, 200).toLowerCase(),
      contact_phone: text(contact.phone, 40),
    },
    occurredAt: typeof envelope?.occurredAt === "string" ? envelope.occurredAt : null,
  };
}

/**
 * A customer's reply to a ticket, from the website.
 *
 * Carries the website's own event id so a retried delivery does not add the
 * same sentence to the thread twice.
 */
export function readTicketReply(envelope) {
  const d = envelope?.data ?? {};

  const websiteRef = text(d.reference, MAX_REF);
  if (!websiteRef) return { ok: false, reason: "No website reference on the reply." };

  const message = body(d.message ?? d.body);
  if (!message) return { ok: false, reason: "An empty reply is not worth a line in the thread." };

  const eventId = text(envelope?.id ?? d.messageId, 200);
  if (!eventId) return { ok: false, reason: "A reply with no id cannot be de-duplicated." };

  return {
    ok: true,
    reply: {
      website_ref: websiteRef,
      website_event_id: eventId,
      kind: "reply",
      /* A customer's words are never an internal note. Getting this wrong
         is how a note meant for the team ends up quoted back to them, or
         worse, how the customer's own words get hidden from them. */
      internal: false,
      by_customer: true,
      body: message,
      author_name: text(d.authorName ?? d.contact?.name, 200),
    },
    occurredAt: typeof envelope?.occurredAt === "string" ? envelope.occurredAt : null,
  };
}

/**
 * What this desk tells the website about one ticket.
 *
 * Only what this side owns, plus the replies the team has written that the
 * customer is meant to see. An internal note is never in here — that is the
 * single most important line in this function, because an internal note is
 * written in the knowledge that the customer cannot read it.
 */
export function ticketPushPayload(ticket, events = [], currentWebsiteStatus = "") {
  const visible = (events ?? []).filter(
    (e) => e.kind === "reply" && e.internal === false && e.by_customer === false,
  );

  return {
    kind: "ticket.upsert",
    data: {
      websiteRef: ticket.website_ref ?? null,
      crmReference: ticket.reference,
      /* Seconds since the epoch, as the quotation mirror sends it, so the
         website's "an older delivery never replaces a newer one" rule works
         the same way for both. */
      updatedAt: Date.parse(ticket.updated_at ?? ticket.created_at ?? "") || 0,
      status: websiteStatus(ticket.status, currentWebsiteStatus),
      priority: websitePriority(ticket.priority),
      firstReplyAt: ticket.first_response_at ?? null,
      resolvedAt: ticket.resolved_at ?? null,
      /* The clocks, so the customer can see when we have undertaken to come
         back to them rather than having to ask. */
      respondBy: ticket.respond_by ?? null,
      resolveBy: ticket.resolve_by ?? null,
      replies: visible.map((e) => ({
        id: e.id,
        body: body(e.body, 4_000),
        authorName: text(e.author_name, 200),
        createdAt: e.created_at,
      })),
    },
  };
}
