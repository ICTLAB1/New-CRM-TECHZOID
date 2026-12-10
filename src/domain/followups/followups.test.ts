import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOLLOWUP_STEPS,
  autoFollowUpsOn,
  describeSchedule,
  dueFollowUps,
  fittedSteps,
  followUpBody,
  followUpSubject,
  planFollowUps,
  readSteps,
  stepsFor,
  stopReason,
  type FollowUp,
} from "./followups";
import { addDays } from "../dates";

const SENT = "2026-08-24";

const row = (o: Partial<FollowUp> = {}): FollowUp => ({
  id: "f1", docType: "quotation", docId: "q1", docNumber: "TZ/QT/2627/0117",
  ownerId: "u1", step: 1, steps: 3, tone: "nudge", dueOn: "2026-08-27",
  state: "scheduled", channel: "email", to: "buyer@example.com", subject: "s", message: "m", ...o,
});

describe("planning a sequence", () => {
  it("lands the shipped cadence on the days it says", () => {
    expect(planFollowUps(SENT).map((s) => s.dueOn)).toEqual(["2026-08-27", "2026-08-31", "2026-09-07"]);
  });

  it("numbers the steps for a reader, not for an array", () => {
    expect(planFollowUps(SENT).map((s) => s.step)).toEqual([1, 2, 3]);
  });

  it("drops a step that would land after the quotation has lapsed", () => {
    // A chaser arriving after validity asks the customer to accept a
    // quotation that has expired.
    expect(planFollowUps(SENT, DEFAULT_FOLLOWUP_STEPS, "2026-09-01").map((s) => s.dueOn))
      .toEqual(["2026-08-27", "2026-08-31"]);
  });

  it("keeps a step landing on the last valid day", () => {
    // "This expires today" is the most useful message in the sequence, and
    // the scheduler draws the line in the same place.
    expect(planFollowUps(SENT, DEFAULT_FOLLOWUP_STEPS, "2026-09-07").map((s) => s.dueOn))
      .toEqual(["2026-08-27", "2026-08-31", "2026-09-07"]);
  });

  it("plans nothing at all when the quotation has no room to be chased", () => {
    // Honest, and better than one chaser on the morning it lapses.
    expect(planFollowUps(SENT, DEFAULT_FOLLOWUP_STEPS, "2026-08-26")).toEqual([]);
  });

  it("never sends two on one day", () => {
    const steps = [
      { afterDays: 3, tone: "nudge" as const },
      { afterDays: 3, tone: "check" as const },
      { afterDays: 9, tone: "final" as const },
    ];
    expect(planFollowUps(SENT, steps).map((s) => s.dueOn)).toEqual(["2026-08-27", "2026-09-02"]);
  });

  it("throws out a step that is not a number of days", () => {
    const steps = [{ afterDays: NaN, tone: "nudge" as const }, { afterDays: 5, tone: "check" as const }];
    expect(planFollowUps(SENT, steps).map((s) => s.dueOn)).toEqual(["2026-08-29"]);
  });

  it("orders by date whatever order the cadence was written in", () => {
    const steps = [{ afterDays: 10, tone: "final" as const }, { afterDays: 2, tone: "nudge" as const }];
    expect(planFollowUps(SENT, steps).map((s) => s.tone)).toEqual(["nudge", "final"]);
  });
});

describe("what is due", () => {
  const rows = [
    row({ id: "a", dueOn: "2026-08-20" }),
    row({ id: "b", dueOn: "2026-08-24" }),
    row({ id: "c", dueOn: "2026-09-01" }),
    row({ id: "d", dueOn: "2026-08-01", state: "sent" }),
    row({ id: "e", dueOn: "2026-08-01", state: "cancelled" }),
  ];

  it("includes today and everything behind it, oldest first", () => {
    // A day the scheduler was down is not a reason to skip a customer.
    expect(dueFollowUps(rows, "2026-08-24").map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("leaves the future alone", () => {
    expect(dueFollowUps(rows, "2026-08-24").map((r) => r.id)).not.toContain("c");
  });

  it("never sends one twice, or one somebody stopped", () => {
    const ids = dueFollowUps(rows, "2026-09-30").map((r) => r.id);
    expect(ids).not.toContain("d");
    expect(ids).not.toContain("e");
  });
});

describe("when to stop chasing", () => {
  const TODAY = "2026-08-24";

  it("keeps going while nobody has decided anything", () => {
    expect(stopReason({ status: "Sent" }, TODAY)).toBeNull();
    expect(stopReason({ status: "Issued" }, TODAY)).toBeNull();
  });

  /* ── the off switch, which is the only reason here that is a decision
     about the CHASING rather than about the document ──────────────── */

  it("stops when somebody turned follow-ups off for the document", () => {
    expect(stopReason({ status: "Sent", followUpsOff: true }, TODAY))
      .toBe("follow-ups were turned off for it");
  });

  /* THE WHOLE POINT OF CHECKING IT HERE. The app decides what to queue,
     but weeks pass before a row is sent. Turning the switch on has to
     stop rows that were already queued, not merely prevent new ones. */
  it("stops a perfectly chaseable quotation when the switch is on", () => {
    expect(stopReason({ status: "Sent", validUntil: "2026-09-23", followUpsOff: true }, TODAY))
      .toBe("follow-ups were turned off for it");
  });

  it("says the switch rather than the expiry when both apply", () => {
    expect(stopReason({ status: "Sent", validUntil: "2026-08-01", followUpsOff: true }, TODAY))
      .toBe("follow-ups were turned off for it");
  });

  it("carries on when the switch is off, absent, or anything but true", () => {
    expect(stopReason({ status: "Sent", followUpsOff: false }, TODAY)).toBeNull();
    expect(stopReason({ status: "Sent" }, TODAY)).toBeNull();
  });


  it("keeps going on a Draft, because sending does not set the status", () => {
    // Emailing a quotation from this CRM leaves the status alone — it is set
    // by hand. Treating Draft as a stop reason cancelled every sequence the
    // morning after it was armed, on a field nobody had got round to.
    expect(stopReason({ status: "Draft" }, TODAY)).toBeNull();
    expect(stopReason({}, TODAY)).toBeNull();
  });

  it("stops the moment somebody decides, and says why", () => {
    expect(stopReason({ status: "Accepted" }, TODAY)).toBe("the customer accepted it");
    expect(stopReason({ status: "Rejected" }, TODAY)).toBe("the customer turned it down");
    expect(stopReason({ status: "Expired" }, TODAY)).toBe("it has expired");
    expect(stopReason({ status: "Cancelled" }, TODAY)).toBe("it has been cancelled");
  });

  it("treats a lapsed validity as expired however the row is marked", () => {
    expect(stopReason({ status: "Sent", validUntil: "2026-08-23" }, TODAY)).toBe("it has expired");
    expect(stopReason({ status: "Draft", validUntil: "2026-08-23" }, TODAY)).toBe("it has expired");
  });

  it("does not call a quotation expired on its last valid day", () => {
    expect(stopReason({ status: "Sent", validUntil: "2026-08-24" }, TODAY)).toBeNull();
  });

  it("stops rather than guessing at a status it does not know", () => {
    expect(stopReason({ status: "Superseded" }, TODAY)).toBe("its status is now Superseded");
  });
});

describe("what a follow-up says", () => {
  const facts = {
    label: "Quotation", number: "TZ/QT/2627/0117", date: "24 Aug 2026",
    validUntil: "23 Sept 2026", contact: "Rajesh Kumar", senderName: "Priyanshi Sharma",
  };

  it("names the document, the date it went and who is writing", () => {
    const body = followUpBody("nudge", facts);
    expect(body).toContain("Dear Rajesh Kumar,");
    expect(body).toContain("TZ/QT/2627/0117");
    expect(body).toContain("24 Aug 2026");
    expect(body.trimEnd().endsWith("Priyanshi Sharma")).toBe(true);
  });

  it("NEVER claims the customer has not replied", () => {
    // Nothing in this product can read a mailbox, so that sentence is a
    // guess — and it is humiliating on the day it is wrong.
    for (const tone of ["nudge", "check", "final"] as const) {
      const body = followUpBody(tone, facts).toLowerCase();
      expect(body).not.toContain("haven't heard");
      expect(body).not.toContain("have not heard");
      expect(body).not.toContain("no response");
      expect(body).not.toContain("did not reply");
      expect(body).not.toContain("still waiting");
    }
  });

  it("names only the validity the document itself carries", () => {
    expect(followUpBody("final", facts)).toContain("23 Sept 2026");
    const undated = followUpBody("final", { ...facts, validUntil: null });
    expect(undated).not.toContain("valid until");
    expect(undated).toContain("re-issued with current pricing");
  });

  it("opens with no greeting rather than a greeting to nobody", () => {
    // "Dear Sir/Madam" announces that the sender did not know who they were
    // writing to.
    const body = followUpBody("nudge", { ...facts, contact: undefined });
    expect(body.startsWith("I wanted to make sure")).toBe(true);
    expect(body).not.toContain("Dear");
  });

  it("gives each tone a different ask", () => {
    const bodies = (["nudge", "check", "final"] as const).map((t) => followUpBody(t, facts));
    expect(new Set(bodies).size).toBe(3);
    expect(bodies[1]).toContain("call");
    expect(bodies[2]).toContain("stop chasing");
  });

  it("keeps the number in the subject so it threads with the original", () => {
    expect(followUpSubject("nudge", facts)).toContain("TZ/QT/2627/0117");
    expect(followUpSubject("final", facts)).toContain("TZ/QT/2627/0117");
  });
});

describe("describing a schedule", () => {
  it("says what is coming and when", () => {
    const rows = [row({ dueOn: "2026-08-27" }), row({ id: "f2", dueOn: "2026-08-31" })];
    expect(describeSchedule(rows, "2026-08-24")).toBe("2 follow-ups scheduled — next on 27 Aug 2026.");
  });

  it("counts what has already gone", () => {
    const rows = [row({ state: "sent" }), row({ id: "f2", dueOn: "2026-08-31" })];
    expect(describeSchedule(rows, "2026-08-24")).toBe("1 follow-up scheduled — next on 31 Aug 2026, 1 already sent.");
  });

  it("says plainly when there is nothing left", () => {
    expect(describeSchedule([], "2026-08-24")).toBe("No follow-ups scheduled.");
    expect(describeSchedule([row({ state: "sent" })], "2026-08-24"))
      .toBe("1 follow-up sent. Nothing further scheduled.");
  });

  it("does not say a due one is in the future", () => {
    expect(describeSchedule([row({ dueOn: "2026-08-24" })], "2026-08-24"))
      .toBe("1 follow-up scheduled — next due today.");
  });
});

describe("a configured cadence", () => {
  it("falls back to the shipped one when there is nothing stored", () => {
    expect(readSteps(undefined)).toEqual(DEFAULT_FOLLOWUP_STEPS);
    expect(readSteps([])).toEqual(DEFAULT_FOLLOWUP_STEPS);
    expect(readSteps("3,7,14")).toEqual(DEFAULT_FOLLOWUP_STEPS);
  });

  it("throws out a step nobody could have meant", () => {
    // Half-read cadence means a customer emailed on a day nobody chose.
    expect(readSteps([{ afterDays: 0, tone: "nudge" }, { afterDays: 400, tone: "final" }, { afterDays: 5, tone: "check" }]))
      .toEqual([{ afterDays: 5, tone: "check" }]);
  });

  it("sorts and caps what it keeps", () => {
    const many = [9, 1, 7, 3, 5, 11, 13].map((afterDays) => ({ afterDays, tone: "check" }));
    expect(readSteps(many).map((s) => s.afterDays)).toEqual([1, 3, 5, 7, 9]);
  });
});

describe("the workspace switch", () => {
  it("is on until somebody turns it off", () => {
    expect(autoFollowUpsOn({})).toBe(true);
    expect(autoFollowUpsOn({ autoFollowUps: true })).toBe(true);
    expect(autoFollowUpsOn({ autoFollowUps: false })).toBe(false);
  });
});


/* ── the cadence fitted to the window it has to live in ───────────────
   A fault of mine, measured. The sequence was three fixed days — 3, 7, 14
   — and a step past the quotation's validity is dropped. Those rules
   never collided while a new quotation was valid for fifteen days; the
   default became seven to agree with the terms, and they collided. */

describe("a default sequence that fits the days actually left", () => {
  const SENT = "2026-11-01";

  it("lands on 3, 7 and 14 for the fifteen-day validity this CRM shipped with", () => {
    // Which is DEFAULT_FOLLOWUP_STEPS exactly. A workspace that never
    // touched either setting sees no change at all.
    expect(fittedSteps(SENT, "2026-11-16").map((s) => s.afterDays)).toEqual([3, 7, 14]);
    expect(fittedSteps(SENT, "2026-11-16").map((s) => s.tone)).toEqual(["nudge", "check", "final"]);
  });

  it("fits a seven-day quotation instead of being cut to pieces by it", () => {
    // Before: the day-14 step could never arm on ANY seven-day quotation.
    const before = planFollowUps(SENT, DEFAULT_FOLLOWUP_STEPS, "2026-11-08");
    expect(before).toHaveLength(2);

    const after = planFollowUps(SENT, fittedSteps(SENT, "2026-11-08"), "2026-11-08");
    expect(after).toHaveLength(3);
    expect(after.map((s) => s.dueOn)).toEqual(["2026-11-02", "2026-11-04", "2026-11-08"]);
  });

  it("still arms a sequence on a quotation sent four days after it was raised", () => {
    // THE REPORTED CASE. Raised on the 1st, valid to the 8th, sent on the
    // 5th: the fixed sequence put every step past the 8th and armed
    // nothing, which is "auto follow-ups neither showing nor going".
    const sent = "2026-11-05";
    expect(planFollowUps(sent, DEFAULT_FOLLOWUP_STEPS, "2026-11-08")).toHaveLength(1);

    const fitted = planFollowUps(sent, fittedSteps(sent, "2026-11-08"), "2026-11-08");
    expect(fitted.length).toBeGreaterThanOrEqual(2);
    for (const step of fitted) expect(step.dueOn <= "2026-11-08").toBe(true);
  });

  it("never plans a chase after the quotation lapses", () => {
    for (const days of [1, 2, 3, 5, 7, 10, 15, 30, 45]) {
      const until = addDays(SENT, days);
      for (const step of planFollowUps(SENT, fittedSteps(SENT, until), until)) {
        expect(step.dueOn <= until, `${days}-day window planned ${step.dueOn} past ${until}`).toBe(true);
      }
    }
  });

  it("always plans at least one chase while there is a day left to do it in", () => {
    for (const days of [1, 2, 3, 5, 7, 10, 15, 30]) {
      const until = addDays(SENT, days);
      expect(planFollowUps(SENT, fittedSteps(SENT, until), until).length, `${days}-day window`)
        .toBeGreaterThanOrEqual(1);
    }
  });

  it("says nothing rather than chasing a quotation sent on the day it lapses", () => {
    expect(fittedSteps(SENT, SENT)).toEqual([]);
    expect(planFollowUps(SENT, fittedSteps(SENT, SENT), SENT)).toEqual([]);
  });

  it("collapses two steps that would land on one day", () => {
    // A two-day window cannot hold three distinct chases, and two emails
    // in one morning is not a sequence.
    const until = addDays(SENT, 2);
    const days = fittedSteps(SENT, until).map((s) => s.afterDays);
    expect(new Set(days).size).toBe(days.length);
  });

  it("falls back to the shipped sequence when nothing says when it lapses", () => {
    expect(fittedSteps(SENT, null)).toEqual([...DEFAULT_FOLLOWUP_STEPS]);
  });
});

describe("whose cadence wins", () => {
  const SENT = "2026-11-01";

  it("keeps days somebody typed into Settings, exactly as typed", () => {
    // A configured cadence is a decision. A step of theirs past the
    // validity is still dropped, with the explanation the send dialog
    // already shows — moving it would make the sequence say something
    // they did not choose.
    const configured = [{ afterDays: 5, tone: "check" as const }];
    expect(stepsFor(configured, SENT, "2026-11-08")).toEqual(configured);
  });

  it("fits the window only when nobody has chosen a cadence", () => {
    expect(stepsFor(undefined, SENT, "2026-11-08").map((s) => s.afterDays)).toEqual([1, 3, 7]);
    expect(stepsFor([], SENT, "2026-11-08").map((s) => s.afterDays)).toEqual([1, 3, 7]);
    expect(stepsFor("3,7,14", SENT, "2026-11-08").map((s) => s.afterDays)).toEqual([1, 3, 7]);
  });
});
