import { describe, expect, it } from "vitest";
import { dashboardView, tenantCount, type PortalPayload, type ViewSubscription } from "./view";

const sub = (over: Partial<ViewSubscription> = {}): ViewSubscription => ({
  id: "s1", product: "Microsoft 365", plan: "Business Premium",
  licences: 50, status: "Active", renewsOn: "2027-03-15", startedOn: "2026-03-15",
  ...over,
});

describe("the four figures", () => {
  it("says nothing rather than zero when the list never arrived", () => {
    /* A portal whose subscription list failed to load and shows 0 is
       telling the customer they have no subscriptions. That is a
       different and much worse statement than saying nothing. */
    const v = dashboardView({});
    expect(v.activeSubscriptions.value).toBe("—");
    expect(v.totalLicences.value).toBe("—");
    expect(v.renewalsDue.value).toBe("—");
    expect(v.openTickets.value).toBe("—");
  });

  it("says zero when the list arrived and was empty", () => {
    const v = dashboardView({
      subscriptions: [], licences: 0, renewals: [], tickets: [],
    });
    expect(v.activeSubscriptions.value).toBe("0");
    expect(v.renewalsDue.value).toBe("0");
  });

  it("NEVER invents a trend line", () => {
    /* The design shows "↑ 2 new this quarter" and "↑ +15 this month".
       Nothing in the payload records when a subscription was added or a
       seat count changed. An invented trend is worse than no trend: the
       customer cannot tell it is invented, and will repeat it. */
    const v = dashboardView({
      subscriptions: [sub(), sub({ id: "s2" })], licences: 125,
    });
    expect(v.activeSubscriptions.note).toBe("");
    expect(v.totalLicences.note).toBe("");
    /* Checked across every note, not the whole object: "renewsOn" is a
       field name containing "new", and a greedy pattern that matches it
       would pass for the wrong reason and go on passing once a real
       trend line was added. */
    const notes = [
      v.activeSubscriptions.note, v.totalLicences.note,
      v.renewalsDue.note, v.openTickets.note,
    ].join(" ");
    expect(notes).not.toMatch(/this quarter|this month|\bnew\b|[+↑]\s*\d/);
  });

  it("does not count a cancelled or lost subscription as active", () => {
    const v = dashboardView({
      subscriptions: [
        sub(), sub({ id: "2", status: "Cancelled" }),
        sub({ id: "3", status: "Lost" }), sub({ id: "4", status: "Expired" }),
      ],
    });
    expect(v.activeSubscriptions.value).toBe("1");
    expect(v.subscriptions).toHaveLength(1);
  });

  it("warns when a renewal is due and reassures when none is", () => {
    expect(dashboardView({ renewals: [sub()] }).renewalsDue).toMatchObject({
      value: "1", note: "Action required", tone: "warn",
    });
    expect(dashboardView({ renewals: [] }).renewalsDue).toMatchObject({
      value: "0", note: "Nothing due", tone: "good",
    });
  });

  it("counts open tickets and says how many are being worked", () => {
    const v = dashboardView({
      tickets: [
        { id: "1", reference: "TK-1", subject: "a", status: "open", createdAt: "" },
        { id: "2", reference: "TK-2", subject: "b", status: "in_progress", createdAt: "" },
        { id: "3", reference: "TK-3", subject: "c", status: "resolved", createdAt: "" },
      ],
    });
    expect(v.openTickets.value).toBe("2");
    expect(v.openTickets.note).toBe("1 in progress");
  });

  it("treats a status it does not recognise as NOT open", () => {
    const v = dashboardView({
      tickets: [{ id: "1", reference: "", subject: "", status: "escalated", createdAt: "" }],
    });
    expect(v.openTickets.value).toBe("0");
  });
});

describe("the tenant card", () => {
  const t = (id: string) => ({ id, tenantId: "g", primaryDomain: "d", orderRef: "" });

  it("shows the first and reports how many there are", () => {
    /* Most customers have one; a holding company may have several.
       Showing the first silently would hide the others. */
    const payload: PortalPayload = { tenants: [t("a"), t("b")] };
    expect(dashboardView(payload).tenant?.id).toBe("a");
    expect(tenantCount(payload)).toBe(2);
  });

  it("is null when there is none, not an empty shell", () => {
    expect(dashboardView({ tenants: [] }).tenant).toBeNull();
    expect(dashboardView({}).tenant).toBeNull();
  });
});

describe("invoices on the dashboard", () => {
  it("takes only the invoices out of the document list", () => {
    const v = dashboardView({
      documents: [
        { id: "1", kind: "invoice", number: "INV-1", date: "2027-01-01" },
        { id: "2", kind: "quotation", number: "QT-1", date: "2027-01-02" },
      ],
    });
    expect(v.invoices.map((d) => d.number)).toEqual(["INV-1"]);
  });
});
