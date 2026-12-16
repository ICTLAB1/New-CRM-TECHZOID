import { describe, expect, it } from "vitest";
import { ingestWebsiteEvent } from "./websiteApply.mjs";
import { isValidEventKind } from "./webhookSign.mjs";
import { feedUrlFrom } from "../functions/website-pull.mjs";

/** A just-enough in-memory stand-in for the Supabase client. */
function fakeAdmin({ failUpsertOnce = false } = {}) {
  const tables = {
    settings: [{ id: "main", company_id: null, data: { webhook: { inboundOwnerId: "owner-1" } } }],
    webhook_received: [],
    customers: [],
    companies: [],
    company_members: [],
  };
  let failUpsert = failUpsertOnce;
  const keyOf = { webhook_received: "event_id" };

  function from(name) {
    const rows = tables[name] ?? (tables[name] = []);
    const filters = [];
    let mode = "select";
    let payload = null;
    const run = () => {
      const pk = keyOf[name] ?? "id";
      const matched = rows.filter((r) => filters.every(([k, v]) => r[k] === v));
      if (mode === "insert") {
        if (rows.some((r) => r[pk] === payload[pk])) return { error: { code: "23505", message: "dup" } };
        rows.push({ ...payload });
        return { error: null };
      }
      if (mode === "upsert") {
        if (failUpsert) {
          failUpsert = false;
          return { error: { message: "transient" } };
        }
        const i = rows.findIndex((r) => r[pk] === payload[pk]);
        if (i >= 0) rows[i] = { ...rows[i], ...payload };
        else rows.push({ ...payload });
        return { error: null };
      }
      if (mode === "update") {
        matched.forEach((r) => Object.assign(r, payload));
        return { error: null };
      }
      return { data: matched, error: null };
    };
    const q = {
      select: () => q,
      eq: (k, v) => (filters.push([k, v]), q),
      not: () => q,
      order: () => q,
      limit: () => q,
      insert: (p) => ((mode = "insert"), (payload = p), q),
      update: (p) => ((mode = "update"), (payload = p), q),
      upsert: (p) => ((mode = "upsert"), (payload = p), q),
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  }
  return { from, tables };
}

const lead = (id = "evt-1") => ({
  version: 1,
  id,
  kind: "deal.created",
  occurredAt: "2026-12-01T10:00:00.000Z",
  data: {
    dealId: "ENQ-2026-ABC123",
    reference: "ENQ-2026-ABC123",
    company: "Acme Pvt Ltd",
    contact: "Asha",
    email: "asha@acme.example",
    phone: "+91 9876543210",
    source: "Google Ads – IN | Search | Licensing",
    note: "50 laptops by March",
    stage: "lead",
  },
});

describe("ingesting a website lead", () => {
  it("creates a lead customer with the source and the requirement as a first note", async () => {
    const admin = fakeAdmin();
    const result = await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind);
    expect(result.outcome).toBe("applied");
    const customer = admin.tables.customers[0];
    expect(customer.id).toBe("web-ENQ-2026-ABC123");
    expect(customer.owner_id).toBe("owner-1");
    expect(customer.data).toMatchObject({
      company: "Acme Pvt Ltd",
      stage: "lead",
      source: "Google Ads – IN | Search | Licensing",
      websiteReference: "ENQ-2026-ABC123",
    });
    expect(customer.data.notes).toHaveLength(1);
    expect(customer.data.notes[0].text).toBe("50 laptops by March");
  });

  it("MARKS IT AS WAITING FOR SOMEBODY TO SAY WHOSE IT IS", async () => {
    /* It has to be owned by somebody the moment it is written — a row
       owned by nobody is invisible to the whole team under row-level
       security — so it lands on the inbound owner and this flag says
       that is where it landed, not who is working it. The CRM asks the
       first person who can answer; see domain/customers/assignment. */
    const admin = fakeAdmin();
    await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind);
    expect(admin.tables.customers[0].data.assignmentPending).toBe(true);
  });

  it("DOES NOT ASK AGAIN ABOUT A LEAD SOMEBODY IS ALREADY WORKING", async () => {
    /* A website event against an existing record — a stage change, an
       activity — must not put it back in the queue, or every one of
       them asks the question afresh. */
    const admin = fakeAdmin();
    await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind);
    /* Somebody has since taken it. */
    admin.tables.customers[0].data.assignmentPending = undefined;
    admin.tables.customers[0].data.ownerId = "priya";
    const moved = {
      version: 1, id: "evt-3", kind: "deal.stage_changed", occurredAt: "2026-12-01T11:00:00.000Z",
      data: { dealId: "ENQ-2026-ABC123", toStage: "quoted" },
    };
    await ingestWebsiteEvent(admin, moved, "evt-3", isValidEventKind);
    expect(admin.tables.customers[0].data.assignmentPending).toBeUndefined();
  });

  it("is exactly-once: the same event by push and by pull is one lead", async () => {
    const admin = fakeAdmin();
    await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind);
    const again = await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind);
    expect(again.outcome).toBe("duplicate");
    expect(admin.tables.customers).toHaveLength(1);
    expect(admin.tables.customers[0].data.notes).toHaveLength(1);
  });

  it("lets a retry finish an event that failed, instead of calling it a duplicate", async () => {
    const admin = fakeAdmin({ failUpsertOnce: true });
    expect((await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind)).outcome).toBe("failed");
    expect(admin.tables.customers).toHaveLength(0);
    expect((await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind)).outcome).toBe("applied");
    expect(admin.tables.customers).toHaveLength(1);
  });

  it("a later stage change updates the same record rather than adding another", async () => {
    const admin = fakeAdmin();
    await ingestWebsiteEvent(admin, lead(), "evt-1", isValidEventKind);
    const moved = {
      version: 1, id: "evt-2", kind: "deal.stage_changed", occurredAt: "2026-12-01T11:00:00.000Z",
      data: { dealId: "ENQ-2026-ABC123", toStage: "quoted" },
    };
    expect((await ingestWebsiteEvent(admin, moved, "evt-2", isValidEventKind)).outcome).toBe("applied");
    expect(admin.tables.customers).toHaveLength(1);
    expect(admin.tables.customers[0].data.stage).toBe("quoted");
    expect(admin.tables.customers[0].data.company).toBe("Acme Pvt Ltd");
  });

  it("ignores a kind it does not know", async () => {
    const admin = fakeAdmin();
    const result = await ingestWebsiteEvent(admin, { ...lead(), kind: "enquiry.weird" }, "evt-9", isValidEventKind);
    expect(result.outcome).toBe("ignored");
    expect(admin.tables.customers).toHaveLength(0);
  });
});

describe("where the pull asks", () => {
  it("derives the feed from the sending address", () => {
    expect(feedUrlFrom({ endpointUrl: "https://techzoidtechnologies.com/api/crm/inbound" }).toString())
      .toBe("https://techzoidtechnologies.com/api/crm/feed");
  });
  it("honours an override and refuses plain http or nothing", () => {
    expect(feedUrlFrom({ endpointUrl: "https://a.example/x", pullUrl: "https://b.example/feed" }).toString()).toBe("https://b.example/feed");
    expect(feedUrlFrom({ endpointUrl: "http://a.example/x" })).toBeNull();
    expect(feedUrlFrom({})).toBeNull();
  });
});
