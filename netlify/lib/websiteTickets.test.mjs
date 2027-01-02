import { describe, expect, it } from "vitest";

import {
  WEBSITE_TICKET_KINDS,
  crmCategory,
  crmStatus,
  readTicketRaised,
  readTicketReply,
  ticketPushPayload,
  websitePriority,
  websiteStatus,
} from "./websiteTickets.mjs";

/**
 * The ticket that lives on both sides.
 *
 * WHAT THESE PROTECT, worst first:
 *
 *   1. AN INTERNAL NOTE NEVER REACHES THE CUSTOMER. Notes are written in
 *      the knowledge that the customer cannot read them. One leaking is
 *      the worst thing this integration could do.
 *   2. A RETRY DOES NOT DUPLICATE. The website retries a delivery that
 *      timed out; a second ticket on the desk, with its own SLA clock,
 *      for a customer who asked once, is how a desk loses trust in its
 *      own queue.
 *   3. NEITHER SIDE OVERWRITES THE OTHER'S WORK. The desk owns priority
 *      and status; the website owns what the customer wrote.
 *   4. A ticket is never dropped for a vocabulary mismatch. Filed under
 *      the wrong heading beats reaching nobody.
 */

const raised = (over = {}) => ({
  id: "evt_1",
  kind: "support.ticket_raised",
  occurredAt: "2027-01-02T10:00:00.000Z",
  data: {
    reference: "TZ-4412",
    subject: "Acrobat will not activate on two machines",
    message: "We moved two staff to new laptops and Acrobat says the licence is in use.",
    category: "LICENSING",
    contact: { name: "A. Sharma", email: "Ops@Example.com", phone: "+91 98100 00000" },
    ...over,
  },
});

describe("a ticket raised on the website", () => {
  it("arrives as something the desk can act on", () => {
    const out = readTicketRaised(raised());
    expect(out.ok).toBe(true);
    expect(out.ticket).toMatchObject({
      website_ref: "TZ-4412",
      subject: "Acrobat will not activate on two machines",
      category: "licence",
      source: "website",
      contact_name: "A. Sharma",
      contact_phone: "+91 98100 00000",
    });
  });

  it("lower-cases the email, because that is how the customer is found", () => {
    expect(readTicketRaised(raised()).ticket.contact_email).toBe("ops@example.com");
  });

  it("is marked as coming from the website, not the portal", () => {
    /* Two different front doors with two different sign-ins. A figure that
       added them together would answer a question nobody asked. */
    expect(readTicketRaised(raised()).ticket.source).toBe("website");
  });

  it("keeps the paragraphs the customer typed", () => {
    const out = readTicketRaised(raised({ message: "First line.\r\n\r\nSecond line.   \r\n" }));
    expect(out.ticket.body).toBe("First line.\n\nSecond line.");
  });

  it("refuses a ticket with nothing to act on", () => {
    expect(readTicketRaised(raised({ subject: "   " })).ok).toBe(false);
    expect(readTicketRaised(raised({ message: "" })).ok).toBe(false);
    expect(readTicketRaised(raised({ reference: "" })).ok).toBe(false);
    expect(readTicketRaised({}).ok).toBe(false);
  });

  it("caps every field rather than storing whatever arrives", () => {
    const out = readTicketRaised(raised({
      subject: "S".repeat(900), message: "B".repeat(40_000),
      contact: { name: "N".repeat(900), email: "e".repeat(900), phone: "9".repeat(900) },
    }));
    expect(out.ticket.subject.length).toBeLessThanOrEqual(200);
    expect(out.ticket.body.length).toBeLessThanOrEqual(8_000);
    expect(out.ticket.contact_name.length).toBeLessThanOrEqual(200);
    expect(out.ticket.contact_phone.length).toBeLessThanOrEqual(40);
  });

  it("does not let the event name its own priority or status", () => {
    /* The desk owns these. A customer who could set "urgent" on the way in
       would outrank every ticket the team has already triaged. */
    const out = readTicketRaised(raised({ priority: "urgent", status: "resolved", assigned_to: "someone" }));
    expect(out.ticket.priority).toBeUndefined();
    expect(out.ticket.status).toBeUndefined();
    expect(out.ticket.assigned_to).toBeUndefined();
  });
});

describe("the categories the two sides use", () => {
  it("lines up the ones that have a counterpart", () => {
    expect(crmCategory("LICENSING")).toEqual({ category: "licence", product: null });
    expect(crmCategory("BILLING")).toEqual({ category: "billing", product: null });
    expect(crmCategory("TECHNICAL")).toEqual({ category: "technical", product: null });
    expect(crmCategory("OTHER")).toEqual({ category: "other", product: null });
  });

  it("files a hardware fault as technical, about hardware", () => {
    /* 095 put hardware in `product`, not `category`: a faulty laptop and a
       faulty mail rule are both technical, and only one is about a machine. */
    expect(crmCategory("HARDWARE")).toEqual({ category: "technical", product: "hardware" });
  });

  it("treats a renewal as a licence question", () => {
    expect(crmCategory("RENEWAL").category).toBe("licence");
  });

  it("files an unknown category rather than dropping the ticket", () => {
    /* THE ONE THAT KEEPS A CUSTOMER HEARD. The website may add a category
       before this CRM learns of it; the wrong heading beats nobody at all. */
    for (const unknown of ["SOMETHING_NEW", "", null, undefined, 42]) {
      expect(crmCategory(unknown).category, String(unknown)).toBe("other");
    }
  });

  it("does not care about case", () => {
    expect(crmCategory("licensing").category).toBe("licence");
  });
});

describe("status, in both directions", () => {
  it("maps the four the desk has", () => {
    expect(websiteStatus("open")).toBe("OPEN");
    expect(websiteStatus("in_progress")).toBe("IN_PROGRESS");
    expect(websiteStatus("resolved")).toBe("RESOLVED");
    expect(websiteStatus("closed")).toBe("CLOSED");
  });

  it("does not overwrite 'waiting on you' with 'we are working on it'", () => {
    /* THE SUBTLE ONE. The website has a status the desk does not. Both mean
       in_progress here; only one tells the customer they are the hold-up. */
    expect(websiteStatus("in_progress", "WAITING_ON_CUSTOMER")).toBe("WAITING_ON_CUSTOMER");
  });

  it("still moves a waiting ticket on when the desk resolves it", () => {
    expect(websiteStatus("resolved", "WAITING_ON_CUSTOMER")).toBe("RESOLVED");
    expect(websiteStatus("closed", "WAITING_ON_CUSTOMER")).toBe("CLOSED");
    expect(websiteStatus("open", "WAITING_ON_CUSTOMER")).toBe("OPEN");
  });

  it("folds the website's extra status into ours", () => {
    expect(crmStatus("WAITING_ON_CUSTOMER")).toBe("in_progress");
    expect(crmStatus("OPEN")).toBe("open");
    expect(crmStatus("RESOLVED")).toBe("resolved");
  });

  it("returns nothing for a status neither side knows", () => {
    expect(websiteStatus("on_the_moon")).toBeNull();
    expect(crmStatus("MAYBE")).toBeNull();
  });

  it("maps the priorities, and refuses an invented one", () => {
    expect(websitePriority("urgent")).toBe("URGENT");
    expect(websitePriority("normal")).toBe("NORMAL");
    expect(websitePriority("catastrophic")).toBeNull();
  });
});

describe("a customer's reply", () => {
  const reply = (over = {}) => ({
    id: "evt_9",
    kind: "support.ticket_replied",
    occurredAt: "2027-01-02T11:00:00.000Z",
    data: { reference: "TZ-4412", message: "Still failing this morning.", ...over },
  });

  it("is never recorded as an internal note", () => {
    /* THE ONE THAT WOULD EMBARRASS US. An internal note is written in the
       knowledge the customer cannot read it; a customer's own words filed
       as one would be hidden from the person who wrote them. */
    const out = readTicketReply(reply());
    expect(out.reply.internal).toBe(false);
    expect(out.reply.by_customer).toBe(true);
  });

  it("carries an id, so a retry does not say it twice", () => {
    expect(readTicketReply(reply()).reply.website_event_id).toBe("evt_9");
  });

  it("refuses a reply with nothing in it", () => {
    expect(readTicketReply(reply({ message: "   " })).ok).toBe(false);
    expect(readTicketReply(reply({ reference: "" })).ok).toBe(false);
  });

  it("refuses one that cannot be de-duplicated", () => {
    const { id, ...noId } = reply();
    expect(readTicketReply(noId).ok).toBe(false);
  });
});

describe("what the desk tells the website", () => {
  const ticket = {
    reference: "TK-0042", website_ref: "TZ-4412", status: "in_progress", priority: "high",
    updated_at: "2027-01-02T12:00:00.000Z", first_response_at: "2027-01-02T11:30:00.000Z",
    resolved_at: null, respond_by: "2027-01-02T14:00:00.000Z", resolve_by: "2027-01-03T10:00:00.000Z",
  };

  const events = [
    { id: "e1", kind: "reply", internal: false, by_customer: false, body: "We are on it.", author_name: "Rahul", created_at: "2027-01-02T11:30:00.000Z" },
    { id: "e2", kind: "note", internal: true, by_customer: false, body: "Customer is on the old agreement, check margin before promising a swap.", author_name: "Rahul", created_at: "2027-01-02T11:31:00.000Z" },
    { id: "e3", kind: "reply", internal: true, by_customer: false, body: "Internal-only reply.", author_name: "Rahul", created_at: "2027-01-02T11:32:00.000Z" },
    { id: "e4", kind: "reply", internal: false, by_customer: true, body: "Thanks.", author_name: "A. Sharma", created_at: "2027-01-02T11:40:00.000Z" },
    { id: "e5", kind: "status", internal: true, by_customer: false, body: "moved to in_progress", created_at: "2027-01-02T11:33:00.000Z" },
  ];

  const payload = ticketPushPayload(ticket, events);

  it("NEVER sends an internal note or an internal reply", () => {
    /* The single most important assertion in this file. */
    const text = JSON.stringify(payload);
    expect(text).not.toContain("check margin");
    expect(text).not.toContain("Internal-only");
    expect(payload.data.replies.map((r) => r.id)).toEqual(["e1"]);
  });

  it("does not echo the customer's own words back as ours", () => {
    expect(payload.data.replies.some((r) => r.body === "Thanks.")).toBe(false);
  });

  it("sends only what this side owns", () => {
    expect(payload.data).toMatchObject({
      websiteRef: "TZ-4412", crmReference: "TK-0042",
      status: "IN_PROGRESS", priority: "HIGH",
    });
    /* Not the subject, body or category: the customer wrote those, and
       sending them back is how a round trip quietly edits what they said. */
    expect(payload.data.subject).toBeUndefined();
    expect(payload.data.body).toBeUndefined();
    expect(payload.data.category).toBeUndefined();
  });

  it("sends the clocks, so the customer need not ask when we will reply", () => {
    expect(payload.data.respondBy).toBe("2027-01-02T14:00:00.000Z");
    expect(payload.data.resolveBy).toBe("2027-01-03T10:00:00.000Z");
  });

  it("sends updatedAt as a number, so an older delivery loses", () => {
    expect(payload.data.updatedAt).toBe(Date.parse("2027-01-02T12:00:00.000Z"));
    expect(typeof payload.data.updatedAt).toBe("number");
  });

  it("preserves 'waiting on you' through a push", () => {
    expect(ticketPushPayload(ticket, [], "WAITING_ON_CUSTOMER").data.status).toBe("WAITING_ON_CUSTOMER");
  });

  it("copes with a ticket that has no events at all", () => {
    expect(ticketPushPayload(ticket, []).data.replies).toEqual([]);
    expect(ticketPushPayload(ticket).data.replies).toEqual([]);
  });
});

describe("the vocabulary", () => {
  it("names both directions a website ticket can move", () => {
    expect(WEBSITE_TICKET_KINDS).toEqual(["support.ticket_raised", "support.ticket_replied"]);
  });
});

/* ───────────────────────────────────────────────────────────────────────
 * THE CONTRACT WITH THE WEBSITE
 *
 * The two halves of this live in two repositories, and nothing makes them
 * agree except these assertions. The values below are copied from the
 * website's own `ticketPayloadSchema` (src/lib/crm/ticket-mirror.ts) and
 * its Prisma enums. If somebody widens one side, this fails here rather
 * than silently at two in the morning, when a ticket update the customer
 * is waiting for is refused as "not a ticket update this side
 * recognises" and nothing says so.
 * ─────────────────────────────────────────────────────────────────────── */
describe("the shape the website will accept", () => {
  /* Verbatim from the website. Do not "tidy" these — they are a copy of
     somebody else's vocabulary, not ours to shorten. */
  const WEBSITE_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_ON_CUSTOMER", "RESOLVED", "CLOSED"];
  const WEBSITE_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"];
  const WEBSITE_FIELDS = [
    "websiteRef", "crmReference", "updatedAt", "status", "priority",
    "firstReplyAt", "resolvedAt", "respondBy", "resolveBy", "replies",
  ];

  const ticket = {
    reference: "TK-0042",
    website_ref: "TKT-2027-AB12CD",
    status: "in_progress",
    priority: "high",
    updated_at: "2027-01-02T12:00:00.000Z",
    created_at: "2027-01-02T09:00:00.000Z",
    first_response_at: "2027-01-02T11:30:00.000Z",
    resolved_at: null,
    respond_by: "2027-01-02T14:00:00.000Z",
    resolve_by: "2027-01-03T10:00:00.000Z",
  };

  it("sends exactly the fields the website reads, and no others", () => {
    const { data } = ticketPushPayload(ticket, []);
    expect(Object.keys(data).sort()).toEqual([...WEBSITE_FIELDS].sort());
  });

  it("only ever sends a status the website has", () => {
    for (const crm of ["open", "in_progress", "waiting_customer", "resolved", "closed", "nonsense", "", null]) {
      const { data } = ticketPushPayload({ ...ticket, status: crm }, []);
      if (data.status !== null) expect(WEBSITE_STATUSES, `crm status ${crm}`).toContain(data.status);
    }
  });

  it("only ever sends a priority the website has", () => {
    for (const crm of ["low", "normal", "high", "urgent", "catastrophic", "", null]) {
      const { data } = ticketPushPayload({ ...ticket, priority: crm }, []);
      if (data.priority !== null) expect(WEBSITE_PRIORITIES, `crm priority ${crm}`).toContain(data.priority);
    }
  });

  it("sends updatedAt as whole milliseconds, which is what the website stores", () => {
    /* The website keeps it in a BigInt column and compares it with what it
       already holds. A float, or seconds where it expects milliseconds,
       makes every comparison wrong rather than merely odd. */
    const { data } = ticketPushPayload(ticket, []);
    expect(data.updatedAt).toBe(Date.parse("2027-01-02T12:00:00.000Z"));
    expect(Number.isInteger(data.updatedAt)).toBe(true);
  });

  it("gives every reply the id the website keys its uniqueness on", () => {
    const { data } = ticketPushPayload(ticket, [
      { id: "ev-1", kind: "reply", internal: false, by_customer: false, body: "On it.", author_name: "Rahul", created_at: "2027-01-02T11:30:00.000Z" },
    ]);
    expect(data.replies).toHaveLength(1);
    expect(Object.keys(data.replies[0]).sort()).toEqual(["authorName", "body", "createdAt", "id"]);
    expect(data.replies[0].id).toBe("ev-1");
  });

  it("names the kind the website dispatches on", () => {
    expect(ticketPushPayload(ticket, []).kind).toBe("ticket.upsert");
  });
});
