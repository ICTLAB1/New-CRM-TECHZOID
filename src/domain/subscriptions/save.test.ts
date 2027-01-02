import { describe, expect, it } from "vitest";
import { blankSubscription, saveSubscription } from "./save";
import type { Subscription } from "./expiry";

const sub = (o: Partial<Subscription> = {}): Subscription =>
  ({ id: "s1", ownerId: "u1", status: "Active", ...o }) as Subscription;

describe("putting a saved subscription back in the list", () => {
  it("adds a new one at the top, where somebody will see it", () => {
    const out = saveSubscription([sub({ id: "old" })], sub({ id: "new" }));
    expect(out.map((s) => s.id)).toEqual(["new", "old"]);
  });

  it("REPLACES by id rather than appending", () => {
    /* The same editor both creates and edits. An edit that appended would
       leave the old row beside the new one and double the customer's
       licence count. */
    const out = saveSubscription(
      [sub({ id: "s1", product: "Old name" }), sub({ id: "s2" })],
      sub({ id: "s1", product: "New name" }),
    );
    expect(out).toHaveLength(2);
    expect(out.find((s) => s.id === "s1")?.product).toBe("New name");
  });

  it("keeps the other rows exactly as they were", () => {
    const other = sub({ id: "s2", product: "Untouched" });
    const out = saveSubscription([other], sub({ id: "s1" }));
    expect(out.find((s) => s.id === "s2")).toEqual(other);
  });

  it("does not modify the list it was given", () => {
    const list = [sub({ id: "s1" })];
    saveSubscription(list, sub({ id: "s2" }));
    expect(list).toHaveLength(1);
  });

  it("STRIPS THE TERM off a licence bought outright", () => {
    /* A perpetual licence never lapses. A countdown left on one is a row
       the renewals screen then chases for a renewal that cannot happen. */
    const out = saveSubscription([], sub({ type: "Perpetual", expiryDate: "2027-08-31" }));
    expect(out[0]?.expiryDate).toBeFalsy();
  });

  it("leaves a termed subscription's expiry alone", () => {
    const out = saveSubscription([], sub({ type: "Subscription", expiryDate: "2027-08-31" }));
    expect(out[0]?.expiryDate).toBe("2027-08-31");
  });
});

describe("a blank subscription", () => {
  it("is born active, upcoming and owned", () => {
    const s = blankSubscription("u-7");
    expect(s.ownerId).toBe("u-7");
    expect(s.status).toBe("Active");
    expect(s.renewalStage).toBe("Upcoming");
    expect(s.id).toBeTruthy();
  });

  it("carries the customer when one is already known", () => {
    /* Raised from a customer's own account: asking which customer, on
       their account, is asking a question the screen can already see the
       answer to. */
    const s = blankSubscription("u-7", { id: "c1", name: "Renergy Dynamics" });
    expect(s.customerId).toBe("c1");
    expect(s.customerName).toBe("Renergy Dynamics");
  });

  it("leaves the customer unset when nobody was named", () => {
    const s = blankSubscription("u-7");
    expect(s.customerId).toBeUndefined();
  });

  it("gives each one its own id", () => {
    const ids = new Set(Array.from({ length: 50 }, () => blankSubscription("u-7").id));
    expect(ids.size).toBe(50);
  });
});
