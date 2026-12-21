import { describe, expect, it } from "vitest";
import { allows, licenceState, proratedSeats, quote, seatCheck, termEnd } from "./licence.mjs";

const sub = (starts_on, ends_on, extra = {}) => ({ plan_code: "standard", seats: 10, starts_on, ends_on, ...extra });

describe("term dates", () => {
  it("a year runs to the day before the anniversary", () => {
    expect(termEnd("2026-01-01", 12)).toBe("2026-12-31");
    expect(termEnd("2026-12-20", 12)).toBe("2027-12-19");
  });
  it("three years likewise", () => {
    expect(termEnd("2026-04-01", 36)).toBe("2029-03-31");
  });
  it("a trial is fourteen days", () => {
    expect(termEnd("2026-12-20", 0)).toBe("2027-01-02");
  });
  it("month-end starts do not spill into the month after", () => {
    expect(termEnd("2026-01-31", 1)).toBe("2026-02-27");
  });
});

describe("licence state", () => {
  const subs = [sub("2026-01-01", "2026-12-31")];

  it("is active inside the term, with days left", () => {
    const s = licenceState({ subscriptions: subs, today: "2026-06-01" });
    expect(s.status).toBe("active");
    expect(s.daysLeft).toBe(213);
    expect(s.expiringSoon).toBe(false);
    expect(s.seats).toBe(10);
  });
  it("warns in the last 30 days", () => {
    expect(licenceState({ subscriptions: subs, today: "2026-12-05" }).expiringSoon).toBe(true);
  });
  it("gives 15 days' grace, then 30 read-only, then locks", () => {
    expect(licenceState({ subscriptions: subs, today: "2027-01-15" }).status).toBe("grace");
    expect(licenceState({ subscriptions: subs, today: "2027-01-16" }).status).toBe("readonly");
    expect(licenceState({ subscriptions: subs, today: "2027-02-14" }).status).toBe("readonly");
    expect(licenceState({ subscriptions: subs, today: "2027-02-15" }).status).toBe("locked");
  });
  it("a renewal booked in advance extends the end date shown", () => {
    const s = licenceState({ subscriptions: [...subs, sub("2027-01-01", "2029-12-31")], today: "2026-12-20" });
    expect(s.status).toBe("active");
    expect(s.endsOn).toBe("2029-12-31");
    expect(s.expiringSoon).toBe(false);
  });
  it("suspension wins over any dates", () => {
    expect(licenceState({ subscriptions: subs, suspended: true, today: "2026-06-01" }).status).toBe("suspended");
  });
  it("nothing bought is locked; only a future term is pending", () => {
    expect(licenceState({ subscriptions: [], today: "2026-06-01" }).status).toBe("locked");
    expect(licenceState({ subscriptions: [sub("2027-01-01", "2027-12-31")], today: "2026-06-01" }).status).toBe("pending");
  });
  it("a cancelled term counts for nothing", () => {
    expect(licenceState({ subscriptions: [sub("2026-01-01", "2026-12-31", { cancelled: true })], today: "2026-06-01" }).status).toBe("locked");
  });
  it("trial is its own status", () => {
    expect(licenceState({ subscriptions: [sub("2026-12-20", "2027-01-02", { plan_code: "trial" })], today: "2026-12-21" }).status).toBe("trial");
  });
});

describe("what each status allows", () => {
  it("active, trial and grace allow everything", () => {
    for (const s of ["active", "trial", "grace"]) for (const k of ["auth", "read", "write", "job"]) expect(allows(s, k)).toBe(true);
  });
  it("read-only allows signing in and reading, nothing else", () => {
    expect(allows("readonly", "auth")).toBe(true);
    expect(allows("readonly", "read")).toBe(true);
    expect(allows("readonly", "write")).toBe(false);
    expect(allows("readonly", "job")).toBe(false);
  });
  it("locked, suspended and pending allow only signing in", () => {
    for (const s of ["locked", "suspended", "pending", undefined]) {
      expect(allows(s, "auth")).toBe(true);
      expect(allows(s, "read")).toBe(false);
      expect(allows(s, "write")).toBe(false);
      expect(allows(s, "job")).toBe(false);
    }
  });
});

describe("seats", () => {
  it("allows up to the number bought", () => {
    expect(seatCheck({ seats: 5, used: 4, plan: "standard" }).allowed).toBe(true);
    expect(seatCheck({ seats: 5, used: 5, plan: "standard" }).allowed).toBe(false);
  });
  it("caps a trial at three whatever the row says", () => {
    expect(seatCheck({ seats: 50, used: 3, plan: "trial" }).allowed).toBe(false);
  });
});

describe("prices", () => {
  it("one year at list price, GST separate", () => {
    expect(quote({ pricePerUserMonth: 999, seats: 10, termMonths: 12 })).toEqual(
      { unitPrice: 999, amount: 119880, gst: 21578.4, total: 141458.4, discountPct: 0 });
  });
  it("three years takes the three-year discount", () => {
    const q = quote({ pricePerUserMonth: 999, seats: 10, termMonths: 36, threeYearDiscountPct: 20 });
    expect(q.unitPrice).toBe(799.2);
    expect(q.amount).toBe(287712);
  });
  it("extra seats mid-term are charged for the days left", () => {
    const p = proratedSeats({ addSeats: 2, unitPrice: 1000, startsOn: "2026-01-01", endsOn: "2026-12-31", today: "2026-07-02", termMonths: 12 });
    expect(p.daysLeft).toBe(183);
    expect(p.amount).toBeCloseTo(24000 * 183 / 365, 2);
  });
});

import { applyCoupon, couponProblem } from "./licence.mjs";
describe("coupons", () => {
  const base = { unitPrice: 999, amount: 35964, gst: 6473.52, total: 42437.52, discountPct: 0 };
  it("takes a percentage off the term and redoes GST", () => {
    const q = applyCoupon(base, { code: "LAUNCH20", kind: "percent", value: 20 });
    expect(q).toMatchObject({ couponCode: "LAUNCH20", couponDiscount: 7192.8, amount: 28771.2, gst: 5178.82, listAmount: 35964 });
  });
  it("a flat amount never takes the price below zero", () => {
    expect(applyCoupon({ ...base, amount: 500 }, { code: "BIG", kind: "flat", value: 1000 }).amount).toBe(0);
  });
  it("refuses with a reason", () => {
    const c = { code: "X", active: true, kind: "percent", value: 10, plans: ["professional"], terms: [36], applies_to: "new", valid_until: "2026-12-01", max_uses: 2 };
    const ctx = { plan: "professional", termMonths: 36, kind: "new", today: "2026-11-01", uses: 0 };
    expect(couponProblem(c, ctx)).toBeNull();
    expect(couponProblem(c, { ...ctx, plan: "standard" })).toMatch(/standard plan/);
    expect(couponProblem(c, { ...ctx, termMonths: 12 })).toMatch(/3-year/);
    expect(couponProblem(c, { ...ctx, kind: "renewal" })).toMatch(/new customers only/);
    expect(couponProblem(c, { ...ctx, today: "2026-12-21" })).toMatch(/expired/);
    expect(couponProblem(c, { ...ctx, uses: 2 })).toMatch(/used up/);
    expect(couponProblem(null, ctx)).toMatch(/doesn't exist/);
  });
});
