import { describe, expect, it } from "vitest";
import {
  TICKET_CATEGORIES,
  categoryWord,
  draftProblem,
  inProgressCount,
  isOpen,
  newestFirst,
  openCount,
  priorityWord,
  statusTone,
  statusWord,
  type Ticket,
} from "./ticket";

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "t1",
  reference: "TK-4501",
  subject: "Licence activation failing",
  body: "",
  category: "licence",
  status: "open",
  priority: "normal",
  contactName: "Someone",
  createdAt: "2027-01-01T10:00:00Z",
  updatedAt: "2027-01-01T10:00:00Z",
  resolvedAt: null,
  ...over,
});

describe("what the customer is told", () => {
  it("does not call an untouched ticket 'open', which reads as 'ignored'", () => {
    expect(statusWord("open")).toBe("Received");
  });

  it("does not show a green light until something is actually fixed", () => {
    /* The worry that makes somebody ring up is "has anyone seen this".
       A green chip against a ticket nobody has picked up answers that
       question wrongly, and it is the CRM that said it. */
    expect(statusTone("open")).toBe("warn");
    expect(statusTone("in_progress")).toBe("accent");
    expect(statusTone("resolved")).toBe("good");
    expect(statusTone("closed")).toBe("neutral");
  });

  it("uses only tones the design system has", () => {
    const allowed = new Set(["neutral", "good", "warn", "bad", "accent"]);
    for (const s of ["open", "in_progress", "resolved", "closed"]) {
      expect(allowed.has(statusTone(s))).toBe(true);
    }
  });

  it("says 'Microsoft tenant', not the column name", () => {
    expect(categoryWord("tenant")).toBe("Microsoft tenant");
    expect(categoryWord("other")).toBe("Something else");
  });

  it("offers every category it can render, and no others", () => {
    const offered = TICKET_CATEGORIES.map((c) => c.id);
    expect(offered).toEqual(["licence", "tenant", "billing", "technical", "other"]);
    for (const c of offered) expect(categoryWord(c)).not.toBe(c);
  });

  it("prints a status it has never heard of rather than guessing", () => {
    /* The database moving ahead of the code — a mid-flight deploy, or a
       value set by hand. Showing it is how that gets noticed. Mapping it
       quietly to "Received" is how a closed ticket comes back. */
    expect(statusWord("escalated")).toBe("escalated");
    expect(statusTone("escalated")).toBe("neutral");
    expect(priorityWord("blocker")).toBe("blocker");
  });
});

describe("what counts as outstanding", () => {
  it("counts received and in-progress, and nothing else", () => {
    const list = [
      ticket({ status: "open" }),
      ticket({ status: "in_progress" }),
      ticket({ status: "resolved" }),
      ticket({ status: "closed" }),
    ];
    expect(openCount(list)).toBe(2);
    expect(inProgressCount(list)).toBe(1);
  });

  it("does not let a year of resolved tickets answer 'is anything outstanding'", () => {
    const old = Array.from({ length: 40 }, () => ticket({ status: "resolved" }));
    expect(openCount(old)).toBe(0);
  });

  it("knows a resolved ticket is not open", () => {
    expect(isOpen(ticket({ status: "resolved" }))).toBe(false);
    expect(isOpen(ticket({ status: "in_progress" }))).toBe(true);
  });
});

describe("raising one", () => {
  it("refuses a ticket that does not say what is wrong", () => {
    expect(draftProblem({ subject: "   ", body: "help" }))
      .toBe("Please say what the problem is.");
  });

  it("does NOT demand a description", () => {
    /* "Licence activation failing" is a complete report. Demanding a
       paragraph to restate it is how support forms teach people to
       type "see subject". */
    expect(draftProblem({ subject: "Licence activation failing", body: "" })).toBeNull();
  });

  it("refuses a subject too long to read in a queue", () => {
    expect(draftProblem({ subject: "x".repeat(141) })).toMatch(/under 140/);
  });

  it("refuses a category it cannot render", () => {
    expect(draftProblem({ subject: "Help", category: "refund" as never }))
      .toBe("Please choose what this is about.");
  });

  it("accepts every category it offers", () => {
    for (const c of TICKET_CATEGORIES) {
      expect(draftProblem({ subject: "Help", category: c.id })).toBeNull();
    }
  });
});

describe("order", () => {
  it("puts the newest at the top", () => {
    const list = [
      ticket({ id: "old", createdAt: "2026-12-01T00:00:00Z" }),
      ticket({ id: "new", createdAt: "2027-01-01T00:00:00Z" }),
      ticket({ id: "mid", createdAt: "2026-12-20T00:00:00Z" }),
    ];
    expect(newestFirst(list).map((t) => t.id)).toEqual(["new", "mid", "old"]);
  });

  it("does not reorder the caller's array in place", () => {
    const list = [
      ticket({ id: "old", createdAt: "2026-12-01T00:00:00Z" }),
      ticket({ id: "new", createdAt: "2027-01-01T00:00:00Z" }),
    ];
    newestFirst(list);
    expect(list.map((t) => t.id)).toEqual(["old", "new"]);
  });
});
