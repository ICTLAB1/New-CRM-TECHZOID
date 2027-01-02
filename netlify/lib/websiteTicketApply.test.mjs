import { describe, expect, it } from "vitest";

import { applyTicketRaised, applyTicketReply, applyWebsiteTicketEvent } from "./websiteTicketApply.mjs";

/**
 * A website ticket landing on this desk.
 *
 * WHAT THESE PROTECT, worst first:
 *
 *   1. A RETRIED DELIVERY MAKES ONE TICKET, NOT TWO. A second ticket with
 *      its own SLA clock, for a customer who asked once, is how a desk
 *      stops trusting its own queue.
 *   2. NO TICKET IS EVER DROPPED. The customer has already been told we
 *      have it. Not knowing which company they are is our problem to
 *      solve, not a reason to lose them.
 *   3. A CUSTOMER'S REPLY REOPENS A TICKET WE HAD PUT DOWN. Otherwise
 *      they are answering into a ticket nobody is looking at.
 *   4. THE CUSTOMER DOES NOT SET OUR PRIORITIES.
 */

/** Enough of the Supabase client for what these two functions do. */
function fakeAdmin({ customers = [], tickets = [], events = [], settings = [], profiles = [], insertFails = {} } = {}) {
  const store = { customers: [...customers], support_tickets: [...tickets], support_ticket_events: [...events] };
  const log = { inserts: [], updates: [] };
  let nextRef = 43;

  const query = (name) => {
    let rows = name in store ? [...store[name]] : (name === "settings" ? [...settings] : name === "profiles" ? [...profiles] : []);
    const q = {
      select() { return q; },
      eq(col, val) {
        const key = col.replace("data->>", "");
        rows = rows.filter((r) => String(col.startsWith("data->>") ? r.data?.[key] : r[col]) === String(val));
        return q;
      },
      ilike(col, val) {
        const key = col.replace("data->>", "");
        const plain = String(val).replace(/\\([\\%_])/g, "$1");
        rows = rows.filter((r) => String(r.data?.[key] ?? "").toLowerCase() === plain.toLowerCase());
        return q;
      },
      order() { return q; },
      limit(n) { return Promise.resolve({ data: rows.slice(0, n) }); },
      maybeSingle() { return Promise.resolve({ data: rows[0] ?? null }); },
      single() { return Promise.resolve({ data: rows[0] ?? null }); },
      then(resolve) { return Promise.resolve({ data: rows }).then(resolve); },
    };
    return q;
  };

  return {
    _log: log,
    _store: store,
    from(name) {
      return {
        select: () => query(name),
        insert(row) {
          if (insertFails[name]) {
            const err = { code: insertFails[name], message: "insert refused" };
            return { select: () => ({ single: () => Promise.resolve({ data: null, error: err }) }), then: (r) => Promise.resolve({ error: err }).then(r) };
          }
          log.inserts.push({ table: name, row });
          const saved = { id: `${name}-${store[name]?.length ?? 0}`, ...row };
          if (name === "support_tickets") saved.reference = `TK-00${nextRef++}`;
          if (store[name]) store[name].push(saved);
          return {
            select: () => ({ single: () => Promise.resolve({ data: saved, error: null }) }),
            then: (r) => Promise.resolve({ error: null }).then(r),
          };
        },
        update(patch) {
          return {
            eq(col, val) {
              log.updates.push({ table: name, patch, col, val });
              const row = (store[name] ?? []).find((x) => String(x[col]) === String(val));
              if (row) Object.assign(row, patch);
              return Promise.resolve({ error: null });
            },
          };
        },
      };
    },
  };
}

const CUSTOMER = { id: "C-100", data: { company: "Vertex Infra", email: "ops@example.com" } };
const PROFILES = [{ id: "admin-1", role: "Admin" }];

const raised = (over = {}) => ({
  id: "evt_1",
  kind: "support.ticket_raised",
  occurredAt: "2027-01-02T10:00:00.000Z",
  data: {
    reference: "TZ-4412",
    subject: "Acrobat will not activate",
    message: "Two staff moved laptops and the licence says it is in use.",
    category: "LICENSING",
    contact: { name: "A. Sharma", email: "ops@example.com", phone: "+91 98100 00000" },
    ...over,
  },
});

describe("a ticket raised on the website", () => {
  it("reaches the desk, attached to the customer whose email it is", async () => {
    const admin = fakeAdmin({ customers: [CUSTOMER], profiles: PROFILES });
    const out = await applyTicketRaised(admin, raised());

    expect(out.ok).toBe(true);
    expect(out.reference).toMatch(/^TK-/);

    const insert = admin._log.inserts.find((i) => i.table === "support_tickets");
    expect(insert.row).toMatchObject({
      customer_id: "C-100",
      website_ref: "TZ-4412",
      category: "licence",
      source: "website",
      contact_email: "ops@example.com",
    });
  });

  it("matches the customer whatever case they typed their address in", async () => {
    const admin = fakeAdmin({ customers: [CUSTOMER], profiles: PROFILES });
    const out = await applyTicketRaised(admin, raised({ contact: { email: "OPS@Example.COM" } }));
    expect(out.ok).toBe(true);
    expect(admin._log.inserts.find((i) => i.table === "support_tickets").row.customer_id).toBe("C-100");
  });

  it("does not let an address with a wildcard in it match somebody else", async () => {
    /* PostgREST ilike treats _ and % as wildcards. `a_b@x.com` matching
       `aXb@x.com` would file one company's ticket against another's
       account — on a support desk, that is a disclosure waiting to happen. */
    const admin = fakeAdmin({
      customers: [{ id: "C-OTHER", data: { email: "aXb@example.com" } }],
      profiles: PROFILES,
    });
    await applyTicketRaised(admin, raised({ contact: { email: "a_b@example.com" } }));
    const ticket = admin._log.inserts.find((i) => i.table === "support_tickets");
    expect(ticket.row.customer_id).not.toBe("C-OTHER");
  });

  it("NEVER drops a ticket just because the email is unknown", async () => {
    /* THE ONE THAT MATTERS MOST. The customer has been told we have it. */
    const admin = fakeAdmin({ customers: [], profiles: PROFILES });
    const out = await applyTicketRaised(admin, raised({ contact: { email: "new@somewhere.com", name: "New Person" } }));

    expect(out.ok).toBe(true);
    expect(out.customerCreated).toBe(true);
    expect(admin._log.inserts.some((i) => i.table === "customers")).toBe(true);
    expect(admin._log.inserts.some((i) => i.table === "support_tickets")).toBe(true);
  });

  it("marks a customer it had to invent, so nobody thinks a colleague typed it", async () => {
    const admin = fakeAdmin({ customers: [], profiles: PROFILES });
    await applyTicketRaised(admin, raised({ contact: { email: "new@somewhere.com" } }));
    const customer = admin._log.inserts.find((i) => i.table === "customers");
    expect(customer.row.data.source).toBe("Website support ticket");
    expect(customer.row.owner_id).toBe("admin-1");
  });

  it("does not make a second ticket when a delivery is retried", async () => {
    /* The website retries anything that timed out. */
    const admin = fakeAdmin({
      customers: [CUSTOMER], profiles: PROFILES,
      tickets: [{ id: "T-1", reference: "TK-0041", website_ref: "TZ-4412" }],
    });
    const out = await applyTicketRaised(admin, raised());

    expect(out).toMatchObject({ ok: true, duplicate: true, reference: "TK-0041" });
    expect(admin._log.inserts.some((i) => i.table === "support_tickets")).toBe(false);
  });

  it("treats the unique index winning a race as a duplicate, not a failure", async () => {
    /* Two deliveries land at once: our look finds nothing, then the insert
       loses to the index. The ticket exists, which is what matters. */
    const admin = fakeAdmin({ customers: [CUSTOMER], profiles: PROFILES, insertFails: { support_tickets: "23505" } });
    const out = await applyTicketRaised(admin, raised());
    expect(out).toMatchObject({ ok: true, duplicate: true });
  });

  it("never takes a priority, status or assignee from the event", async () => {
    const admin = fakeAdmin({ customers: [CUSTOMER], profiles: PROFILES });
    await applyTicketRaised(admin, raised({ priority: "urgent", status: "closed", assigned_to: "someone" }));

    const row = admin._log.inserts.find((i) => i.table === "support_tickets").row;
    expect(row.priority).toBeUndefined();
    expect(row.status).toBeUndefined();
    expect(row.assigned_to).toBeUndefined();
  });

  it("refuses a ticket with nothing to act on, rather than filing an empty one", async () => {
    const admin = fakeAdmin({ customers: [CUSTOMER], profiles: PROFILES });
    expect((await applyTicketRaised(admin, raised({ subject: "" }))).ok).toBe(false);
    expect(admin._log.inserts.length).toBe(0);
  });
});

describe("a customer's reply", () => {
  const reply = (over = {}) => ({
    id: "evt_9",
    kind: "support.ticket_replied",
    occurredAt: "2027-01-02T11:00:00.000Z",
    data: { reference: "TZ-4412", message: "Still failing this morning.", ...over },
  });

  it("joins the thread, visible to both sides", async () => {
    const admin = fakeAdmin({ tickets: [{ id: "T-1", status: "in_progress", website_ref: "TZ-4412" }] });
    const out = await applyTicketReply(admin, reply());

    expect(out.ok).toBe(true);
    expect(admin._log.inserts[0].row).toMatchObject({
      ticket_id: "T-1", kind: "reply", internal: false, by_customer: true,
      website_event_id: "evt_9",
    });
  });

  it("reopens a ticket we had resolved", async () => {
    /* THE ONE THAT KEEPS A CUSTOMER HEARD. Without it they are answering
       into a ticket sitting in "resolved", where nobody is looking. */
    for (const status of ["resolved", "closed"]) {
      const admin = fakeAdmin({ tickets: [{ id: "T-1", status, website_ref: "TZ-4412" }] });
      const out = await applyTicketReply(admin, reply());
      expect(out.reopened, status).toBe(true);
      expect(admin._log.updates[0].patch).toEqual({ status: "open" });
    }
  });

  it("leaves an open ticket's status alone", async () => {
    const admin = fakeAdmin({ tickets: [{ id: "T-1", status: "in_progress", website_ref: "TZ-4412" }] });
    await applyTicketReply(admin, reply());
    expect(admin._log.updates.length).toBe(0);
  });

  it("does not say the same thing twice when a delivery is retried", async () => {
    const admin = fakeAdmin({
      tickets: [{ id: "T-1", status: "open", website_ref: "TZ-4412" }],
      insertFails: { support_ticket_events: "23505" },
    });
    expect(await applyTicketReply(admin, reply())).toMatchObject({ ok: true, duplicate: true });
  });

  it("ignores a reply to a ticket we never received, rather than retrying forever", async () => {
    const admin = fakeAdmin({ tickets: [] });
    const out = await applyTicketReply(admin, reply({ reference: "TZ-9999" }));
    expect(out).toMatchObject({ ok: false, ignore: true });
  });
});

describe("the dispatcher", () => {
  it("sends each kind to its handler and ignores anything else", async () => {
    const admin = fakeAdmin({ customers: [CUSTOMER], profiles: PROFILES });
    expect((await applyWebsiteTicketEvent(admin, "support.ticket_raised", raised())).ok).toBe(true);
    expect(await applyWebsiteTicketEvent(admin, "deal.won", {})).toMatchObject({ ok: false, ignore: true });
  });
});
