import { describe, expect, it } from "vitest";
import { publicTicket, readTicketDraft } from "./portalTickets.mjs";

/* A row as the database hands it over, including the three columns the
   customer must never see. */
const row = (over = {}) => ({
  id: "11111111-1111-1111-1111-111111111111",
  reference: "TK-4501",
  subject: "Licence activation failing",
  body: "Two of the fifty seats will not activate.",
  category: "licence",
  status: "open",
  created_at: "2027-01-01T10:00:00Z",
  updated_at: "2027-01-01T10:00:00Z",
  resolved_at: null,
  /* Ours, not theirs: */
  priority: "low",
  assigned_to: "77777777-7777-7777-7777-777777777777",
  token_id: "99999999-9999-9999-9999-999999999999",
  customer_id: "CUST-000315",
  contact_email: "vivek@example.test",
  ...over,
});

describe("what the customer is shown of their own ticket", () => {
  it("never shows what we privately think of their problem", () => {
    /* "priority: low" on the thing stopping their business is a
       conversation nobody wants, and it is not actionable for them. */
    const out = publicTicket(row());
    expect(out.priority).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain("low");
  });

  it("never names the employee it is assigned to", () => {
    const out = publicTicket(row());
    expect(JSON.stringify(out)).not.toContain("77777777");
  });

  it("never returns the link id", () => {
    /* The token_id identifies the link itself. Handing it back gives a
       reader something to attack that they otherwise only hold a hash of. */
    const out = publicTicket(row());
    expect(JSON.stringify(out)).not.toContain("99999999");
  });

  it("returns ONLY the fields named in the allowlist", () => {
    /* The real guard. A column added to the table later — an internal
       note, a cost, an escalation reason — appears in the row this is
       handed, and must not appear in the reply without somebody
       deciding it should. This test fails when that happens. */
    expect(Object.keys(publicTicket(row())).sort()).toEqual([
      "body", "category", "createdAt", "id", "reference",
      "resolvedAt", "status", "subject", "updatedAt",
    ]);
  });

  it("carries the reference, which is all the customer has to quote", () => {
    expect(publicTicket(row()).reference).toBe("TK-4501");
  });

  it("reports a resolved date when there is one, and null when not", () => {
    expect(publicTicket(row()).resolvedAt).toBeNull();
    expect(publicTicket(row({ resolved_at: "2027-01-03T09:00:00Z" })).resolvedAt)
      .toBe("2027-01-03T09:00:00Z");
  });

  it("survives a row with nothing in it rather than throwing", () => {
    const out = publicTicket({});
    expect(out.subject).toBe("");
    expect(out.resolvedAt).toBeNull();
  });
});

describe("what the customer is allowed to send", () => {
  it("CANNOT set the customer the ticket is filed against", () => {
    /* The whole point of the file. If customer_id travelled with the
       body, anybody holding any valid portal link could file tickets
       against anybody else by changing one string. */
    const read = readTicketDraft({
      subject: "Help", customer_id: "CUST-SOMEBODY-ELSE",
    });
    expect(read.ok).toBe(true);
    expect(read.draft.customer_id).toBeUndefined();
    expect(Object.keys(read.draft).sort()).toEqual(["body", "category", "subject"]);
  });

  it("cannot open a ticket already marked urgent", () => {
    const read = readTicketDraft({ subject: "Help", priority: "urgent" });
    expect(read.draft.priority).toBeUndefined();
  });

  it("cannot open a ticket already resolved", () => {
    const read = readTicketDraft({ subject: "Help", status: "resolved" });
    expect(read.draft.status).toBeUndefined();
  });

  it("refuses a ticket that does not say what is wrong", () => {
    expect(readTicketDraft({ subject: "   " })).toEqual({
      ok: false, error: "Please say what the problem is.",
    });
  });

  it("refuses a subject too long to read in a queue", () => {
    const read = readTicketDraft({ subject: "x".repeat(200) });
    expect(read.ok).toBe(false);
    expect(read.error).toMatch(/under 140/);
  });

  it("does not demand a description", () => {
    expect(readTicketDraft({ subject: "Licence activation failing" }).ok).toBe(true);
  });

  it("files an unrecognised category as 'other' rather than throwing it away", () => {
    /* They have already written the problem down. Losing that over a
       dropdown value is worse than filing it uncategorised. */
    const read = readTicketDraft({ subject: "Help", category: "refund" });
    expect(read.ok).toBe(true);
    expect(read.draft.category).toBe("other");
  });

  it("keeps a category the table allows", () => {
    for (const c of ["licence", "tenant", "billing", "technical", "other"]) {
      expect(readTicketDraft({ subject: "Help", category: c }).draft.category).toBe(c);
    }
  });

  it("trims the subject, so spaces are not a ticket", () => {
    expect(readTicketDraft({ subject: "  Help  " }).draft.subject).toBe("Help");
  });

  it("refuses a body longer than the column holds", () => {
    const read = readTicketDraft({ subject: "Help", body: "x".repeat(4001) });
    expect(read.ok).toBe(false);
    expect(read.error).toMatch(/4000/);
  });

  it("does not fall over on a missing body object", () => {
    expect(readTicketDraft(undefined).ok).toBe(false);
  });
});
