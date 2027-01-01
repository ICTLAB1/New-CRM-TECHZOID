import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTER, STALE_HOURS, applyFilter, changeProblem, isStale, isUnassigned,
  matches, queueCounts, queueOrder, resolveWarning, waitingHours, waitingWord,
  type QueueTicket,
} from "./queue";

const NOW = new Date("2027-01-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

const t = (over: Partial<QueueTicket> = {}): QueueTicket => ({
  id: "1", reference: "TK-4501", subject: "Licence activation failing",
  body: "", category: "licence", status: "open", priority: "normal",
  customerId: "C1", customerName: "Renergy Dynamics",
  contactName: "Vivek Sharma", contactEmail: "v@example.test",
  assignedTo: null, assigneeName: "",
  createdAt: hoursAgo(5), updatedAt: hoursAgo(5), resolvedAt: null,
  ...over,
});

describe("how long it has been waiting", () => {
  it("measures from the last thing that happened, not from when it was raised", () => {
    /* A ticket somebody replied to an hour ago is not nine days old in
       any sense that matters. Ageing from creation would push actively
       worked tickets to the top of a queue sorted by neglect. */
    const ticket = t({ createdAt: hoursAgo(216), updatedAt: hoursAgo(1) });
    expect(waitingHours(ticket, NOW)).toBeCloseTo(1, 1);
  });

  it("says a resolved ticket is not waiting at all", () => {
    expect(waitingHours(t({ status: "resolved" }), NOW)).toBeNull();
    expect(waitingHours(t({ status: "closed" }), NOW)).toBeNull();
  });

  it("falls back to when it was raised if nothing has happened since", () => {
    expect(waitingHours(t({ createdAt: hoursAgo(3), updatedAt: "" }), NOW)).toBeCloseTo(3, 1);
  });

  it("does not return a negative age for a clock that disagrees", () => {
    expect(waitingHours(t({ updatedAt: hoursAgo(-5) }), NOW)).toBe(0);
  });

  it("puts it in words somebody can read", () => {
    expect(waitingWord(0.4)).toBe("just now");
    expect(waitingWord(5)).toBe("5h");
    expect(waitingWord(24)).toBe("1 day");
    expect(waitingWord(74)).toBe("3 days");
    expect(waitingWord(null)).toBe("");
  });
});

describe("what has been sitting too long", () => {
  it("flags a ticket untouched for two days", () => {
    expect(isStale(t({ updatedAt: hoursAgo(STALE_HOURS + 1) }), NOW)).toBe(true);
    expect(isStale(t({ updatedAt: hoursAgo(STALE_HOURS - 1) }), NOW)).toBe(false);
  });

  it("does NOT excuse a normal ticket for being normal", () => {
    /* An urgent ticket nobody touched for two days and a normal one are
       both the same failure. Letting "normal" age quietly is how a queue
       fills with tickets nobody ever answers. */
    const old = hoursAgo(100);
    expect(isStale(t({ priority: "normal", updatedAt: old }), NOW)).toBe(true);
    expect(isStale(t({ priority: "low", updatedAt: old }), NOW)).toBe(true);
  });

  it("never calls a resolved ticket stale", () => {
    expect(isStale(t({ status: "resolved", updatedAt: hoursAgo(900) }), NOW)).toBe(false);
  });

  it("knows when nobody has picked it up", () => {
    expect(isUnassigned(t({ assignedTo: null }))).toBe(true);
    expect(isUnassigned(t({ assignedTo: "u1" }))).toBe(false);
    /* A resolved ticket with no assignee is not an unworked ticket. */
    expect(isUnassigned(t({ status: "resolved", assignedTo: null }))).toBe(false);
  });
});

describe("the order the queue is worked in", () => {
  it("works OLDEST first, not newest", () => {
    /* The opposite of the customer's own list. Newest-first is how the
       ticket from nine days ago is never reached by anybody. */
    const out = queueOrder([
      t({ id: "new", updatedAt: hoursAgo(1) }),
      t({ id: "old", updatedAt: hoursAgo(200) }),
      t({ id: "mid", updatedAt: hoursAgo(50) }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["old", "mid", "new"]);
  });

  it("puts urgent above everything open, then ages within the band", () => {
    const out = queueOrder([
      t({ id: "normal-old", priority: "normal", updatedAt: hoursAgo(300) }),
      t({ id: "urgent-new", priority: "urgent", updatedAt: hoursAgo(1) }),
      t({ id: "urgent-old", priority: "urgent", updatedAt: hoursAgo(9) }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["urgent-old", "urgent-new", "normal-old"]);
  });

  it("keeps a week-old normal ticket above this morning's normal one", () => {
    const out = queueOrder([
      t({ id: "today", updatedAt: hoursAgo(2) }),
      t({ id: "last-week", updatedAt: hoursAgo(168) }),
    ]);
    expect(out[0]?.id).toBe("last-week");
  });

  it("sorts everything closed after everything open, whatever its priority", () => {
    const out = queueOrder([
      t({ id: "resolved-urgent", status: "resolved", priority: "urgent" }),
      t({ id: "open-low", status: "open", priority: "low" }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["open-low", "resolved-urgent"]);
  });

  it("does not let an unrecognised priority jump the queue or get buried", () => {
    const out = queueOrder([
      t({ id: "urgent", priority: "urgent", updatedAt: hoursAgo(1) }),
      t({ id: "weird", priority: "blocker", updatedAt: hoursAgo(1) }),
      t({ id: "low", priority: "low", updatedAt: hoursAgo(1) }),
    ]);
    expect(out.map((x) => x.id)).toEqual(["urgent", "weird", "low"]);
  });

  it("does not reorder the caller's array", () => {
    const list = [t({ id: "a", updatedAt: hoursAgo(1) }), t({ id: "b", updatedAt: hoursAgo(9) })];
    queueOrder(list);
    expect(list.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("filtering", () => {
  const mine = t({ id: "mine", assignedTo: "me" });
  const theirs = t({ id: "theirs", assignedTo: "them" });
  const nobody = t({ id: "nobody", assignedTo: null });
  const done = t({ id: "done", status: "resolved" });
  const all = [mine, theirs, nobody, done];

  it("'open' means received and in progress together", () => {
    const out = applyFilter(all, { ...EMPTY_FILTER, status: "open" }, "me");
    expect(out.map((x) => x.id).sort()).toEqual(["mine", "nobody", "theirs"]);
  });

  it("finds the ones nobody has taken", () => {
    const out = applyFilter(all, { ...EMPTY_FILTER, assignee: "nobody" }, "me");
    expect(out.map((x) => x.id)).toEqual(["nobody"]);
  });

  it("finds mine", () => {
    const out = applyFilter(all, { ...EMPTY_FILTER, assignee: "mine" }, "me");
    expect(out.map((x) => x.id)).toEqual(["mine"]);
  });

  it("searches the four things somebody has in hand", () => {
    const ticket = t({
      reference: "TK-4587", subject: "Licence activation",
      customerName: "Renergy Dynamics", contactName: "Vivek Sharma",
    });
    for (const q of ["tk-4587", "activation", "renergy", "vivek"]) {
      expect(matches(ticket, { ...EMPTY_FILTER, search: q }, "me")).toBe(true);
    }
    expect(matches(ticket, { ...EMPTY_FILTER, search: "autodesk" }, "me")).toBe(false);
  });

  it("filters by what it is about", () => {
    const list = [t({ id: "l", category: "licence" }), t({ id: "b", category: "billing" })];
    const out = applyFilter(list, { ...EMPTY_FILTER, category: "billing" }, "me");
    expect(out.map((x) => x.id)).toEqual(["b"]);
  });
});

describe("the figures above the queue", () => {
  it("counts the WHOLE queue, not the filtered view", () => {
    /* A badge that changes when you filter is describing your filter,
       not the queue. "Unassigned: 0" because you were looking at your
       own tickets is how somebody gets ignored for a week. */
    const all = [
      t({ id: "1", assignedTo: "me" }),
      t({ id: "2", assignedTo: null }),
      t({ id: "3", assignedTo: null, updatedAt: hoursAgo(200) }),
      t({ id: "4", status: "resolved" }),
    ];
    expect(queueCounts(all, "me", NOW)).toEqual({
      open: 3, unassigned: 2, stale: 1, mine: 1,
    });
  });
});

describe("what staff may change", () => {
  it("refuses a status this build does not know", () => {
    expect(changeProblem({ status: "escalated" as never })).toMatch(/not a status/);
  });

  it("refuses a priority this build does not know", () => {
    expect(changeProblem({ priority: "blocker" as never })).toMatch(/not a priority/);
  });

  it("refuses an empty change", () => {
    expect(changeProblem({})).toBe("Nothing to change.");
  });

  it("allows clearing an assignment", () => {
    expect(changeProblem({ assignedTo: null })).toBeNull();
  });

  it("allows every status and priority it offers", () => {
    for (const s of ["open", "in_progress", "resolved", "closed"] as const) {
      expect(changeProblem({ status: s })).toBeNull();
    }
    for (const p of ["low", "normal", "high", "urgent"] as const) {
      expect(changeProblem({ priority: p })).toBeNull();
    }
  });
});

describe("resolving something nobody worked", () => {
  it("asks first", () => {
    expect(resolveWarning(t({ assignedTo: null, status: "open" }), { status: "resolved" }))
      .toMatch(/Nobody was assigned/);
  });

  it("stays quiet when somebody owned it", () => {
    expect(resolveWarning(t({ assignedTo: "me" }), { status: "resolved" })).toBeNull();
  });

  it("stays quiet when it was being worked", () => {
    expect(resolveWarning(t({ assignedTo: null, status: "in_progress" }), { status: "resolved" }))
      .toBeNull();
  });

  it("says nothing when the change is not a resolution", () => {
    expect(resolveWarning(t({ assignedTo: null }), { priority: "high" })).toBeNull();
  });
});
