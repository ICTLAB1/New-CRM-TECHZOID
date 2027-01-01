import { describe, expect, it } from "vitest";
import {
  dueForRenewal, licenceTotal, publicSubscription, publicTenant,
} from "./portalAccount.mjs";

const subRow = (data = {}) => ({
  id: "s1",
  owner_id: "u1",
  customer_id: "C1",
  data: {
    vendor: "Microsoft", product: "365 Business Premium", type: "Annual",
    seats: 50, expiryDate: "2027-03-15", startDate: "2026-03-15",
    status: "Active",
    /* None of the following may reach the customer. */
    sellPrice: 412000, cost: 331000, notes: "Chase Vivek, slow payer",
    renewalStage: "At risk", ...data,
  },
});

describe("what a customer may see of their subscriptions", () => {
  it("NEVER sends the price, the cost or the margin", () => {
    /* The single most damaging field here. What we charge and what we
       pay are not theirs to read, and a select * drifting into the
       portal is the leak nobody notices until it has happened. */
    const out = JSON.stringify(publicSubscription(subRow()));
    expect(out).not.toContain("412000");
    expect(out).not.toContain("331000");
    expect(out).not.toContain("sellPrice");
    expect(out).not.toContain("cost");
  });

  it("never sends our notes or our view of whether they will renew", () => {
    const out = JSON.stringify(publicSubscription(subRow()));
    expect(out).not.toContain("slow payer");
    expect(out).not.toContain("At risk");
    expect(out).not.toContain("owner_id");
  });

  it("sends exactly these keys and no others", () => {
    expect(Object.keys(publicSubscription(subRow())).sort()).toEqual([
      "id", "licences", "plan", "product", "renewsOn", "startedOn", "status",
    ]);
  });

  it("reads as the customer would name it", () => {
    const out = publicSubscription(subRow());
    expect(out.product).toBe("Microsoft 365 Business Premium");
    expect(out.licences).toBe(50);
    expect(out.renewsOn).toBe("2027-03-15");
  });

  it("says nothing rather than zero when the seat count is missing", () => {
    /* A perpetual licence and "we lost the seat count" are different
       facts. Rendering both as 0 is lying about one of them. */
    expect(publicSubscription(subRow({ seats: undefined })).licences).toBeNull();
    expect(publicSubscription(subRow({ seats: "" })).licences).toBeNull();
    expect(publicSubscription(subRow({ seats: 0 })).licences).toBeNull();
  });
});

describe("what a customer may see of their tenant", () => {
  const row = {
    id: "t1", customer_id: "C1",
    tenant_id: "a3f1d9e2-7b4c-4e9f-8d12-9c6e7b4d1a2e",
    tenant_domain: "renergy.onmicrosoft.com",
    admin_user: "admin@renergy.onmicrosoft.com",
    admin_secret: "SEALED-ENVELOPE-BASE64",
    order_ref: "QT-1128", notes: "password still ours",
  };

  it("NEVER sends the sealed password or the admin sign-in", () => {
    const out = JSON.stringify(publicTenant(row));
    expect(out).not.toContain("SEALED");
    expect(out).not.toContain("admin@");
    expect(out).not.toContain("admin_secret");
  });

  it("does not claim the tenant is verified, because nothing checks that", () => {
    /* The design shows a green Verified chip. customer_tenants records
       created, welcome-sent and handed-over — and nothing about domain
       verification. false would be a claim we cannot support; true
       would be untrue. The field is simply absent. */
    expect(Object.keys(publicTenant(row))).not.toContain("verified");
  });

  it("sends exactly these keys and no others", () => {
    expect(Object.keys(publicTenant(row)).sort()).toEqual([
      "id", "orderRef", "primaryDomain", "tenantId",
    ]);
  });
});

describe("renewals coming up", () => {
  const sub = (renewsOn, status = "Active") =>
    publicSubscription(subRow({ expiryDate: renewsOn, status }));

  it("covers the next 90 days", () => {
    const list = dueForRenewal(
      [sub("2027-02-01"), sub("2027-09-01")], "2027-01-10");
    expect(list.map((s) => s.renewsOn)).toEqual(["2027-02-01"]);
  });

  it("INCLUDES something that already lapsed", () => {
    /* A portal that silently drops a lapsed subscription belongs to a
       customer who finds out from an outage. "It wasn't in the list" is
       not a defence. */
    const list = dueForRenewal([sub("2026-11-01")], "2027-01-10");
    expect(list).toHaveLength(1);
  });

  it("leaves out what was already cancelled or lost", () => {
    const list = dueForRenewal([
      sub("2027-02-01", "Cancelled"), sub("2027-02-02", "Lost"),
    ], "2027-01-10");
    expect(list).toHaveLength(0);
  });

  it("puts the soonest first", () => {
    const list = dueForRenewal(
      [sub("2027-03-01"), sub("2027-01-20"), sub("2027-02-10")], "2027-01-10");
    expect(list.map((s) => s.renewsOn))
      .toEqual(["2027-01-20", "2027-02-10", "2027-03-01"]);
  });

  it("ignores a subscription with no end date rather than guessing one", () => {
    expect(dueForRenewal([sub("")], "2027-01-10")).toHaveLength(0);
  });

  it("returns nothing rather than throwing on a bad date", () => {
    expect(dueForRenewal([sub("2027-02-01")], "not-a-date")).toEqual([]);
    expect(dueForRenewal([sub("2027-02-01")], "")).toEqual([]);
  });
});

describe("the licence total", () => {
  it("adds up what is still running", () => {
    const subs = [
      publicSubscription(subRow({ seats: 50 })),
      publicSubscription(subRow({ seats: 25 })),
    ];
    expect(licenceTotal(subs)).toBe(75);
  });

  it("does not count seats on something cancelled, lost or expired", () => {
    const subs = [
      publicSubscription(subRow({ seats: 50 })),
      publicSubscription(subRow({ seats: 999, status: "Cancelled" })),
      publicSubscription(subRow({ seats: 999, status: "Lost" })),
      publicSubscription(subRow({ seats: 999, status: "Expired" })),
    ];
    expect(licenceTotal(subs)).toBe(50);
  });

  it("treats a missing seat count as nothing to add, not as a failure", () => {
    const subs = [
      publicSubscription(subRow({ seats: 10 })),
      publicSubscription(subRow({ seats: undefined })),
    ];
    expect(licenceTotal(subs)).toBe(10);
  });
});
