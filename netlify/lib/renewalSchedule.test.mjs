import { describe, expect, it } from "vitest";
import {
  RENEWAL_STEPS,
  STEP_WORDING,
  chasable,
  daysUntil,
  dueToday,
  renewalStepDue,
} from "./renewalSchedule.mjs";
import { readFileSync } from "node:fs";

/**
 * Renewal reminders. Every name, product and date below is invented.
 *
 * These messages go to CUSTOMERS, automatically, with nobody reading them
 * first. So the cases that matter most are the ones where NOTHING should be
 * sent — a wrong reminder is seen by the customer before anybody here knows
 * it happened.
 */

const sub = (over = {}) => ({
  id: "s" + Math.random().toString(36).slice(2, 7),
  ownerId: "owner-1",
  customerId: "cust-1",
  customerName: "Example Trading Co",
  product: "Design Suite, 5 users",
  type: "Subscription",
  status: "Active",
  expiryDate: "2027-01-31",
  ...over,
});

describe("counting the days", () => {
  it("counts whole calendar days to the expiry date", () => {
    expect(daysUntil("2027-01-31", "2027-01-01")).toBe(30);
    expect(daysUntil("2027-01-31", "2027-01-31")).toBe(0);
  });

  it("COUNTS ACROSS A MONTH AND A YEAR BOUNDARY, which is where arithmetic on dates goes wrong", () => {
    /* 2 Dec plus 60 days is 31 Jan, through a 31-day month and a new year.
       Any off-by-one here moves every reminder a day. */
    expect(daysUntil("2027-01-31", "2026-12-02")).toBe(60);
    expect(daysUntil("2027-03-01", "2027-01-30")).toBe(30);
  });

  it("COUNTS THROUGH A LEAP DAY", () => {
    /* 2028 is a leap year: 29 Feb exists, so 1 Feb to 2 Mar is 30 days,
       not 29. A hand-rolled month arithmetic gets this wrong. */
    expect(daysUntil("2028-03-02", "2028-02-01")).toBe(30);
  });

  it("IGNORES ANY TIME OF DAY, so the answer does not depend on when the job runs", () => {
    /* The job runs on Azure in UTC and the business is in India, five and a
       half hours ahead. Reading a clock would put the two on different days
       for part of every day. */
    expect(daysUntil("2027-01-31T23:59:59Z", "2027-01-01T00:00:01+05:30")).toBe(30);
  });

  it("returns negative days once the date has passed", () => {
    expect(daysUntil("2026-11-30", "2026-12-02")).toBe(-2);
  });

  it("returns null rather than a number it cannot stand behind", () => {
    for (const bad of ["", "   ", "not a date", "31/01/2027", "2027-1-3"]) {
      expect(daysUntil(bad, "2026-12-02"), bad).toBeNull();
      expect(daysUntil("2027-01-31", bad), bad).toBeNull();
    }
  });
});

describe("what is never chased", () => {
  it("NEVER CHASES A PERPETUAL LICENCE, by type or by status", () => {
    /* It does not expire. A date left on the row is stale data, and both
       fields have carried this meaning. */
    expect(chasable(sub({ type: "Perpetual" })).ok).toBe(false);
    expect(chasable(sub({ status: "Perpetual License" })).ok).toBe(false);
    expect(renewalStepDue(sub({ type: "Perpetual", expiryDate: "2027-01-31" }), "2026-12-02")).toBeNull();
  });

  it("NEVER CHASES ONE ALREADY RENEWED OR CANCELLED", () => {
    expect(chasable(sub({ status: "Renewed" })).ok).toBe(false);
    expect(chasable(sub({ status: "Cancelled" })).ok).toBe(false);
    expect(renewalStepDue(sub({ status: "Cancelled" }), "2026-12-02")).toBeNull();
  });

  it("NEVER CHASES ONE STILL MARKED EXPIRED, even with a future date on it", () => {
    /* A row left reading "Expired" from a previous term while somebody rolled
       the date forward. The record contradicts itself, and the automated
       system is the wrong place to guess which half is true — a customer
       told "renew by 24 Jan" on a licence the CRM calls expired gets a
       confusing message nobody here saw first. */
    const stale = sub({ status: "Expired", expiryDate: "2027-01-31" });
    expect(chasable(stale).ok).toBe(false);
    expect(chasable(stale).why).toContain("expired");
    expect(renewalStepDue(stale, "2026-12-02")).toBeNull();
  });

  it("NEVER CHASES A RENEWAL MARKED LOST", () => {
    /* dueForRenewal already drops it from the list on screen. Chasing the
       customer anyway would have the CRM saying two different things about
       one record. */
    expect(chasable(sub({ renewalStage: "Lost" })).ok).toBe(false);
    expect(renewalStepDue(sub({ renewalStage: "Lost" }), "2026-12-02")).toBeNull();
  });

  it("NEVER CHASES ONE WITH NO CUSTOMER ON IT", () => {
    expect(chasable(sub({ customerId: "" })).ok).toBe(false);
    expect(chasable(sub({ customerId: undefined })).ok).toBe(false);
  });

  it("never chases one with no expiry date", () => {
    expect(chasable(sub({ expiryDate: "" })).ok).toBe(false);
    expect(chasable(sub({ expiryDate: undefined })).ok).toBe(false);
  });

  it("SAYS WHY IT SKIPPED, in words, and only when it skipped", () => {
    /* The job logs this. "Skipped 41 subscriptions" with no reasons is how
       a silently broken reminder goes unnoticed for a quarter. */
    expect(chasable(sub({ type: "Perpetual" })).why).toContain("perpetual");
    expect(chasable(sub({ renewalStage: "Lost" })).why).toContain("Lost");
    expect(chasable(sub({ customerId: "" })).why).toContain("customer");
    expect(chasable(sub()).why).toBe("");
  });

  it("DOES chase an ordinary active subscription", () => {
    /* The guard above is worthless if it also refuses the normal case. */
    expect(chasable(sub()).ok).toBe(true);
    expect(chasable(sub({ status: "Upcoming Renewal" })).ok).toBe(true);
  });
});

describe("which reminder falls today", () => {
  /* Expiry 31 Jan 2027, so: 60 days out is 2 Dec 2026, 30 days out is
     1 Jan 2027, 7 days out is 24 Jan 2027. */
  const s = sub({ expiryDate: "2027-01-31" });

  it("FIRES AT SIXTY, THIRTY AND SEVEN DAYS", () => {
    expect(renewalStepDue(s, "2026-12-02")).toBe(60);
    expect(renewalStepDue(s, "2027-01-01")).toBe(30);
    expect(renewalStepDue(s, "2027-01-24")).toBe(7);
  });

  it("FIRES ON THE DAY ONLY — NOT EVERY DAY THE WINDOW IS OPEN", () => {
    /* This is the whole difference between three messages and sixty. A
       `<=` here would chase the customer every morning for two months. */
    for (const day of ["2026-12-01", "2026-12-03", "2026-12-15", "2027-01-02", "2027-01-23", "2027-01-25"]) {
      expect(renewalStepDue(s, day), day).toBeNull();
    }
  });

  it("SENDS NOTHING ON THE EXPIRY DAY OR AFTER", () => {
    /* Seven days is the last call, deliberately. "Your licences expired
       yesterday" is not a renewal reminder, and the automated system is not
       the right thing to deliver it. */
    expect(renewalStepDue(s, "2027-01-31")).toBeNull();
    expect(renewalStepDue(s, "2027-02-05")).toBeNull();
  });

  it("the three steps are 60, 30 and 7, in the order a customer meets them", () => {
    expect([...RENEWAL_STEPS]).toEqual([60, 30, 7]);
  });
});

describe("collecting a day's work", () => {
  it("RETURNS EACH DUE SUBSCRIPTION WITH ITS STEP, and leaves the rest out", () => {
    const due60 = sub({ id: "a", expiryDate: "2027-01-31" });   // 60 days from 2 Dec
    const due7 = sub({ id: "b", expiryDate: "2026-12-09" });    // 7 days from 2 Dec
    const notDue = sub({ id: "c", expiryDate: "2026-12-20" });  // 18 days
    const cancelled = sub({ id: "d", expiryDate: "2027-01-31", status: "Cancelled" });

    const out = dueToday([due60, due7, notDue, cancelled], "2026-12-02");
    expect(out.map((r) => [r.sub.id, r.step])).toEqual([["a", 60], ["b", 7]]);
  });

  it("returns nothing on a day nothing is due", () => {
    expect(dueToday([sub({ expiryDate: "2026-12-20" })], "2026-12-02")).toEqual([]);
  });

  it("SURVIVES A ROW WITH RUBBISH IN THE DATE instead of throwing", () => {
    /* One bad row must not stop the other forty reminders going out. */
    const out = dueToday([
      sub({ id: "bad", expiryDate: "31-01-2027" }),
      sub({ id: "good", expiryDate: "2027-01-31" }),
    ], "2026-12-02");
    expect(out.map((r) => r.sub.id)).toEqual(["good"]);
  });
});

describe("the wording of each step", () => {
  it("HAS A DISTINCT PHRASE FOR EVERY STEP", () => {
    /* A customer who gets the same sentence three times learns to ignore
       all three. */
    const customer = RENEWAL_STEPS.map((s) => STEP_WORDING[s].urgency);
    const owner = RENEWAL_STEPS.map((s) => STEP_WORDING[s].owner);
    expect(new Set(customer).size).toBe(RENEWAL_STEPS.length);
    expect(new Set(owner).size).toBe(RENEWAL_STEPS.length);
  });

  it("covers every step, so no step can be added without wording", () => {
    for (const step of RENEWAL_STEPS) {
      expect(STEP_WORDING[step]?.urgency, String(step)).toBeTruthy();
      expect(STEP_WORDING[step]?.owner, String(step)).toBeTruthy();
    }
  });

  it("GETS MORE URGENT, not just different", () => {
    /* The seven-day notice is the one that has to read as a deadline. */
    expect(STEP_WORDING[7].urgency).toMatch(/week/);
    expect(STEP_WORDING[7].owner).toMatch(/Last call/i);
    expect(STEP_WORDING[60].urgency).not.toMatch(/week/);
  });
});

describe("the two places that must not drift apart", () => {
  it("DEFINES PERPETUAL THE SAME WAY THE REST OF THE CRM DOES", () => {
    /* isPerpetual lives in src/domain/subscriptions/expiry.ts for the
       screens, and is repeated as one line here because the job is .mjs and
       cannot import TypeScript. Repeated code with nothing watching it is
       how the Subscriptions list and the ten-o'clock job start disagreeing
       about which licences expire — so this reads the real file. */
    const ts = readFileSync("src/domain/subscriptions/expiry.ts", "utf8");
    expect(ts).toContain('sub.type === "Perpetual" || sub.status === "Perpetual License"');

    /* And the behaviour, not just the text. */
    expect(chasable(sub({ type: "Perpetual" })).ok).toBe(false);
    expect(chasable(sub({ status: "Perpetual License" })).ok).toBe(false);
  });

  it("USES ONLY STATUSES THE PRODUCT ACTUALLY HAS", () => {
    /* A guard against a status this file invented — "Lapsed", say — which
       would never match a stored row and would quietly guard nothing. */
    const ts = readFileSync("src/domain/subscriptions/expiry.ts", "utf8");
    for (const status of ["Renewed", "Cancelled", "Expired", "Perpetual License"]) {
      expect(ts, status).toContain(`"${status}"`);
    }
    expect(ts).toContain('"Lost"');
  });

  it("NAMES THE SAME DAYS THE SETTINGS SCREEN PROMISES", () => {
    /* The panel tells an admin "60, 30 and 7 days before the term ends"
       before they switch this on. It cannot import this file — it is
       browser TypeScript and this is server JavaScript — so the sentence is
       written out there. Changing the steps here without changing that
       sentence would have the CRM promising one thing on screen and doing
       another at ten in the morning, which is worse than either. */
    const panel = readFileSync("src/features/settings/RenewalRemindersPanel.tsx", "utf8");
    const sentence = /const STEPS_SENTENCE = "([^"]+)"/.exec(panel)?.[1] ?? "";
    expect(sentence, "RenewalRemindersPanel has no STEPS_SENTENCE to check").toBeTruthy();
    for (const step of RENEWAL_STEPS) {
      expect(sentence, `the Settings copy does not mention ${step} days`).toContain(String(step));
    }
    /* And no day it does not send on. */
    for (const notAStep of [14, 45, 90]) {
      expect(sentence, `the Settings copy promises ${notAStep} days, which nothing sends`)
        .not.toContain(String(notAStep));
    }
  });
});

describe("the step list the job matches against", () => {
  it("IS EXACTLY 60, 30 AND 7 — AND MUST NOT CONTAIN 0", () => {
    /* There is a fourth wording, STEP_WORDING[0], for a person pressing
       Send at whatever point in the term they are at. It is kept out of
       this list on purpose: the job matches days-remaining against it, so
       a 0 here mails every customer on the morning their licence lapses —
       useless, and the one message that cannot be acted on.

       ASSERTED ON THE CONSTANT, not through the job, because the job
       happens to be protected twice over: `dueToday` keeps a step only
       `if (step)`, and 0 is falsy. Either guard alone is enough, so no
       single change to one of them is visible in behaviour — which is
       exactly the shape of thing that survives until both have drifted. */
    expect(RENEWAL_STEPS).toEqual([60, 30, 7]);
    expect(RENEWAL_STEPS).not.toContain(0);
  });

  it("has wording for every step it will fire on, and for the on-demand send", () => {
    for (const step of RENEWAL_STEPS) {
      expect(STEP_WORDING[step], `no wording for ${step}`).toBeTruthy();
    }
    expect(STEP_WORDING[0], "no wording for an on-demand send").toBeTruthy();
  });

  it("NEVER CLAIMS A DEADLINE IN THE ON-DEMAND WORDING", () => {
    /* The three scheduled ones each name a distance — "in about two
       months", "in a week" — which is the point of having three. A person
       sends at 34 days, or 81, or the afternoon of a phone call, so any of
       those would be untrue. */
    /* The CUSTOMER-FACING fields only. `owner` is the note on the account
       owner's digest and says "outside the 60/30/7 reminders", which is
       exactly what that reader needs to know. */
    const seen = `${STEP_WORDING[0].subject} ${STEP_WORDING[0].urgency}`.toLowerCase();
    for (const claim of ["week", "month", "day", "60", "30", "7"]) {
      expect(seen, `the on-demand wording claims "${claim}"`).not.toContain(claim);
    }
  });
});
