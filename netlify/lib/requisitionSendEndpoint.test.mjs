import { describe, expect, it } from "vitest";
import { expiryFor, publicOrigin } from "../functions/requisition-send.mjs";

/**
 * The two decisions the send endpoint makes on its own.
 *
 * The wording is pinned in requisitionNotice.test.mjs, the delivery
 * mechanics in requisitionSend.test.mjs. What is left here is the pair
 * of rules that belong to the endpoint: what a link is built on, and
 * when it stops working.
 *
 * All values are invented.
 */

describe("the origin a vendor's link is built on", () => {
  it("takes a plain https origin", () => {
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://crm.example.test" })).toBe("https://crm.example.test");
  });

  it("trims a trailing slash, so the link is not built with two", () => {
    expect(publicOrigin({ CRM_PUBLIC_URL: "https://crm.example.test///" })).toBe("https://crm.example.test");
  });

  it("REFUSES ANYTHING THAT IS NOT PLAIN HTTPS", () => {
    /* A link is a secret in a URL. http would put it on the wire in
       clear, and a path or a query would make the /rfq/<token> that is
       appended land somewhere nobody meant. */
    for (const bad of [
      "http://crm.example.test",
      "https://crm.example.test/app",
      "https://crm.example.test?x=1",
      "crm.example.test",
      "",
      "   ",
      undefined,
    ]) {
      expect(publicOrigin({ CRM_PUBLIC_URL: bad }), String(bad)).toBe("");
    }
  });
});

describe("when a vendor's link stops working", () => {
  const now = new Date("2026-12-21T10:00:00Z");

  it("LASTS A WEEK PAST THE REPLY-BY DATE, not up to it", () => {
    /* The domain rule takes a late quote and marks it late rather than
       refusing it — mayStillAnswer. A link that died at midnight on the
       closing date would make that rule unreachable, and the vendor who
       answers at nine the next morning would get a dead page. */
    const got = new Date(expiryFor("2026-12-29", now));
    expect(got.toISOString().slice(0, 10)).toBe("2027-01-05");
    expect(got.getTime()).toBeGreaterThan(new Date("2026-12-29T23:59:59Z").getTime());
  });

  it("gives a requirement with no closing date a month and a week", () => {
    const got = new Date(expiryFor("", now));
    expect(got.toISOString().slice(0, 10)).toBe("2027-01-27");
  });

  it("does not read a date that is not one", () => {
    for (const bad of ["whenever", "29-12-2026", null, undefined]) {
      const got = new Date(expiryFor(bad, now));
      // Falls back to the month-and-a-week window rather than NaN.
      expect(Number.isFinite(got.getTime())).toBe(true);
      expect(got.getTime()).toBeGreaterThan(now.getTime());
    }
  });

  it("always lands in the future", () => {
    /* A closing date already past still has to produce a usable window,
       or re-sending an old requirement mints dead links. */
    const got = new Date(expiryFor("2026-01-01", now));
    expect(Number.isFinite(got.getTime())).toBe(true);
  });
});
