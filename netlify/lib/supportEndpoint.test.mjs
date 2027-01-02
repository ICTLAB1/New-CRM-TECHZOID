import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The staff support endpoint, exercised against a stand-in database.
 *
 * NOT in netlify/functions/ — Netlify deploys every file in that
 * directory as a function and a dotted name fails the whole build. The
 * reasoning is written out in full at the top of portalEndpoints.test.mjs.
 *
 * What these prove is the plumbing the unit tests cannot: that the
 * endpoint refuses an unsigned-in caller, and — the one that matters —
 * that it builds its update field by field from what is allowed rather
 * than from the request body. A support tool that lets staff rewrite
 * what a customer reported is a tool for losing arguments about what
 * was reported, and the only thing standing between this endpoint and
 * that is the shape of one object.
 */

const DB = { support_tickets: [], customers: [], profiles: [] };
let signedIn = { id: "u-me", email: "me@example.test" };

function makeClient() {
  const from = (table) => {
    const filters = [];
    const q = {
      select() { return q; },
      eq(col, val) { filters.push([col, val]); return q; },
      in() { return q; },
      order() { return q; },
      limit() { return q; },
      _rows() {
        return (DB[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v));
      },
      maybeSingle() { return Promise.resolve({ data: q._rows()[0] ?? null, error: null }); },
      insert(row) {
        const made = { id: `new-${(DB[table] ?? []).length + 1}`, reference: "TK-4502", ...row };
        (DB[table] ??= []).push(made);
        const chain = {
          select() { return chain; },
          maybeSingle() { return Promise.resolve({ data: made, error: null }); },
          then(resolve) { return Promise.resolve({ data: [made], error: null }).then(resolve); },
        };
        return chain;
      },
      update(patch) {
        const chain = {
          eq(col, val) { filters.push([col, val]); return chain; },
          select() { return chain; },
          maybeSingle() {
            const target = q._rows();
            for (const row of target) Object.assign(row, patch);
            return Promise.resolve({ data: target[0] ?? null, error: null });
          },
          then(resolve) {
            const target = q._rows();
            for (const row of target) Object.assign(row, patch);
            return Promise.resolve({ data: target, error: null }).then(resolve);
          },
        };
        return chain;
      },
      then(resolve) { return Promise.resolve({ data: q._rows(), error: null }).then(resolve); },
    };
    return q;
  };
  return { from };
}

vi.mock("./auth.mjs", () => ({
  adminClient: () => makeClient(),
  signedInUser: () => Promise.resolve(signedIn),
}));

const { handler } = await import("../functions/support-tickets.mjs");

const post = (body) =>
  handler({ httpMethod: "POST", headers: {}, body: JSON.stringify(body) });
const get = () => handler({ httpMethod: "GET", headers: {} });
const parse = (res) => JSON.parse(res.body);

beforeEach(() => {
  signedIn = { id: "u-me", email: "me@example.test" };
  DB.support_tickets = [{
    id: "t-1", reference: "TK-4501",
    subject: "Licence activation failing on 3 seats",
    body: "Three of our fifty seats will not activate.",
    category: "licence", status: "open", priority: "normal",
    customer_id: "cust-a", assigned_to: null,
    contact_name: "Vivek", contact_email: "v@example.test",
    created_at: "2027-01-01T00:00:00Z", updated_at: "2027-01-01T00:00:00Z",
    resolved_at: null,
  }];
  DB.customers = [{ id: "cust-a", data: { company: "Acme Pvt Ltd" } }];
  DB.profiles = [
    { id: "u-me", name: "Me" },
    { id: "u-other", name: "Somebody Else" },
  ];
});

describe("who may read the queue", () => {
  it("refuses anybody not signed in", async () => {
    /* Everything here is staff-side: the priority we set, who it is
       assigned to, the contact's email. The customer's own view comes
       from portal.mjs, which shows far less. */
    signedIn = null;
    const res = await get();
    expect(res.statusCode).toBe(401);
    expect(parse(res).error).toMatch(/Sign in/i);
  });

  it("refuses an unsigned-in write as well", async () => {
    signedIn = null;
    expect((await post({ id: "t-1", status: "resolved" })).statusCode).toBe(401);
  });
});

describe("what a change may touch", () => {
  it("NEVER lets staff rewrite what the customer reported", async () => {
    /* The subject, the description, the category and the customer are
       the customer's own account of their problem. A support tool that
       lets staff edit them is a tool for losing arguments about what
       was reported. The update is built field by field from what is
       allowed, never spread from the request. */
    await post({
      id: "t-1",
      status: "in_progress",
      subject: "Nothing was wrong",
      body: "Customer was mistaken",
      category: "other",
      customer_id: "cust-b",
      reference: "TK-9999",
    });

    const row = DB.support_tickets[0];
    expect(row.status).toBe("in_progress");
    expect(row.subject).toBe("Licence activation failing on 3 seats");
    expect(row.body).toBe("Three of our fifty seats will not activate.");
    expect(row.category).toBe("licence");
    expect(row.customer_id).toBe("cust-a");
    expect(row.reference).toBe("TK-4501");
  });

  it("does not let created_at or resolved_at be set from the request", async () => {
    /* updated_at and resolved_at belong to the table's own trigger. A
       caller that sets them would quietly make a ticket look untouched,
       and the queue is ordered by exactly that. */
    await post({
      id: "t-1", priority: "high",
      created_at: "2020-01-01T00:00:00Z",
      updated_at: "2020-01-01T00:00:00Z",
      resolved_at: "2020-01-01T00:00:00Z",
    });
    const row = DB.support_tickets[0];
    expect(row.priority).toBe("high");
    expect(row.created_at).toBe("2027-01-01T00:00:00Z");
    expect(row.updated_at).toBe("2027-01-01T00:00:00Z");
    expect(row.resolved_at).toBeNull();
  });

  it("refuses a status or priority this build does not know", async () => {
    expect((await post({ id: "t-1", status: "escalated" })).statusCode).toBe(400);
    expect((await post({ id: "t-1", priority: "blocker" })).statusCode).toBe(400);
    expect(DB.support_tickets[0].status).toBe("open");
  });

  it("refuses a change with nothing in it", async () => {
    expect((await post({ id: "t-1" })).statusCode).toBe(400);
  });

  it("refuses a request that names no ticket", async () => {
    expect((await post({ status: "resolved" })).statusCode).toBe(400);
  });
});

describe("assignment", () => {
  it('resolves "me" from the signed-in session, not from the request', async () => {
    /* So a request cannot assign work to somebody else by sending their
       id in place of its own. */
    await post({ id: "t-1", assignedTo: "me" });
    expect(DB.support_tickets[0].assigned_to).toBe("u-me");

    /* And no other field in the body may redirect it. "me" means the
       session, whatever else the request says. */
    DB.support_tickets[0].assigned_to = null;
    await post({
      id: "t-1", assignedTo: "me",
      who: "u-other", user_id: "u-other", assigned_to: "u-other",
    });
    expect(DB.support_tickets[0].assigned_to).toBe("u-me");
  });

  it("clears an assignment on null", async () => {
    DB.support_tickets[0].assigned_to = "u-other";
    await post({ id: "t-1", assignedTo: null });
    expect(DB.support_tickets[0].assigned_to).toBeNull();
  });

  it("refuses to assign work to somebody who is not on the team", async () => {
    const res = await post({ id: "t-1", assignedTo: "u-nobody" });
    expect(res.statusCode).toBe(400);
    expect(DB.support_tickets[0].assigned_to).toBeNull();
  });

  it("assigns to a real colleague", async () => {
    await post({ id: "t-1", assignedTo: "u-other" });
    expect(DB.support_tickets[0].assigned_to).toBe("u-other");
  });
});

describe("reading the queue", () => {
  it("gives every ticket the customer's name, not just its id", async () => {
    const out = parse(await get());
    expect(out.tickets[0].customerName).toBe("Acme Pvt Ltd");
    expect(out.tickets[0].reference).toBe("TK-4501");
  });

  it("offers the team as a picker of names only", async () => {
    /* A picker, not a directory. It has no business carrying email
       addresses or roles. */
    const out = parse(await get());
    expect(out.people.map((p) => p.id).sort()).toEqual(["u-me", "u-other"]);
    expect(Object.keys(out.people[0]).sort()).toEqual(["id", "name"]);
  });
});

describe("raising a ticket for a customer who rang", () => {
  const raise = (over = {}) => post({
    create: true, customerId: "cust-a", subject: "Seats will not activate", ...over,
  });

  it("files it against the customer, open and owned by whoever took the call", async () => {
    /* A ticket that arrives unassigned from the person who took the
       call is a ticket the queue flags as neglected within two days. */
    const res = await raise();
    expect(res.statusCode).toBe(201);
    const made = DB.support_tickets.at(-1);
    expect(made.customer_id).toBe("cust-a");
    expect(made.status).toBe("open");
    expect(made.assigned_to).toBe("u-me");
  });

  it("takes the contact details from the RECORD, never from the request", async () => {
    /* So a ticket cannot carry a name and an email belonging to nobody. */
    await raise({
      contact_name: "Someone Made Up",
      contact_email: "made-up@example.test",
    });
    const made = DB.support_tickets.at(-1);
    expect(made.contact_name).toBe("");
    expect(made.contact_email).toBe("");
    expect(made.contact_name).not.toBe("Someone Made Up");
  });

  it("refuses a ticket with no subject", async () => {
    expect((await raise({ subject: "" })).statusCode).toBe(400);
    expect((await raise({ subject: "   " })).statusCode).toBe(400);
  });

  it("refuses a ticket that names no customer", async () => {
    expect((await raise({ customerId: "" })).statusCode).toBe(400);
  });

  it("refuses a customer that is not there", async () => {
    expect((await raise({ customerId: "cust-nope" })).statusCode).toBe(404);
  });

  it("falls back to 'other' and 'normal' rather than refusing an odd value", async () => {
    await raise({ category: "wizardry", priority: "blocker" });
    const made = DB.support_tickets.at(-1);
    expect(made.category).toBe("other");
    expect(made.priority).toBe("normal");
  });

  it("keeps a real category and priority", async () => {
    await raise({ category: "billing", priority: "urgent" });
    const made = DB.support_tickets.at(-1);
    expect(made.category).toBe("billing");
    expect(made.priority).toBe("urgent");
  });

  it("will not let the request set the reference or the id", async () => {
    /* The reference is the table's own sequence. One sent from a browser
       would collide with a real ticket's. */
    await raise({ id: "forced", reference: "TK-0001" });
    const made = DB.support_tickets.at(-1);
    expect(made.id).not.toBe("forced");
    expect(made.reference).toBe("TK-4502");
  });

  it("refuses an unsigned-in caller", async () => {
    signedIn = null;
    expect((await raise()).statusCode).toBe(401);
  });
});
