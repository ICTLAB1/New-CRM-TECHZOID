import { describe, expect, it } from "vitest";
import {
  agoLabel, askedRecently, daysSince, lastRequest, QUIET_DAYS, splitForBulk,
  type FeedbackRequest,
} from "./history";

const NOW = new Date("2026-11-30T10:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

const req = (over: Partial<FeedbackRequest>): FeedbackRequest => ({
  id: "r", customerId: "c1", sentTo: "someone@example.invalid", channel: "email",
  sentBy: "u1", sentAt: daysAgo(10), status: "sent", ...over,
});

describe("has this customer been asked", () => {
  it("finds the most recent request, not the first", () => {
    const rows = [req({ id: "a", sentAt: daysAgo(40) }), req({ id: "b", sentAt: daysAgo(3) })];
    expect(lastRequest(rows, "c1")?.id).toBe("b");
  });

  it("A FAILED REQUEST DOES NOT HOLD THEM BACK", () => {
    /* It never reached them. Blocking for ninety days would punish the
       customer for our outage: nobody asked, so nobody should be stopped
       from asking. */
    expect(askedRecently([req({ status: "failed", sentAt: daysAgo(2) })], "c1", NOW)).toBeNull();
  });

  it("AN UNFINISHED ONE DOES", () => {
    /* `sending` means we do not know — the tab closed mid-send. They may
       well have received it, and asking again on the strength of our own
       uncertainty is how somebody gets two requests for a favour. */
    expect(askedRecently([req({ status: "sending", sentAt: daysAgo(2) })], "c1", NOW)).not.toBeNull();
  });

  it("goes quiet for ninety days and not a day longer", () => {
    expect(askedRecently([req({ sentAt: daysAgo(QUIET_DAYS - 1) })], "c1", NOW)).not.toBeNull();
    expect(askedRecently([req({ sentAt: daysAgo(QUIET_DAYS) })], "c1", NOW)).toBeNull();
    expect(askedRecently([req({ sentAt: daysAgo(QUIET_DAYS + 1) })], "c1", NOW)).toBeNull();
  });

  it("does not confuse one customer with another", () => {
    expect(askedRecently([req({ customerId: "c2", sentAt: daysAgo(1) })], "c1", NOW)).toBeNull();
  });
});

describe("saying how long ago", () => {
  it("counts whole days", () => {
    expect(daysSince(daysAgo(12), NOW)).toBe(12);
    expect(agoLabel(daysAgo(12), NOW)).toBe("12 days ago");
    expect(agoLabel(daysAgo(1), NOW)).toBe("1 day ago");
    expect(agoLabel(daysAgo(0), NOW)).toBe("today");
  });

  it("does not crash on a timestamp it cannot read", () => {
    expect(agoLabel("not a date", NOW)).toBe("at an unknown time");
  });
});

describe("a bulk send", () => {
  const rows = [req({ customerId: "c2", sentAt: daysAgo(12) })];

  it("SKIPS THE RECENTLY ASKED BY DEFAULT", () => {
    /* One click, forty customers, and the dozen asked last month are asked
       again before anybody notices. */
    const { send, skipped } = splitForBulk(["c1", "c2", "c3"], rows, { now: NOW });
    expect(send).toEqual(["c1", "c3"]);
    expect(skipped.map((s) => s.customerId)).toEqual(["c2"]);
  });

  it("includes them when that is chosen deliberately", () => {
    const { send, skipped } = splitForBulk(["c1", "c2"], rows, { now: NOW, includeRecent: true });
    expect(send).toEqual(["c1", "c2"]);
    expect(skipped).toEqual([]);
  });

  it("says which request it is skipping for, so the screen can show it", () => {
    const { skipped } = splitForBulk(["c2"], rows, { now: NOW });
    expect(agoLabel(skipped[0]!.last.sentAt, NOW)).toBe("12 days ago");
  });
});
