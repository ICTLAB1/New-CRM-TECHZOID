import { describe, it, expect } from "vitest";
import { parseFrom, sendPlatformMail } from "./support.mjs";

describe("support email sender", () => {
  it("reads the address out of a display-name From", () => {
    expect(parseFrom("ZoidFlow Support <no-reply@techzoidtechnologies.com>")).toBe("no-reply@techzoidtechnologies.com");
    expect(parseFrom("DoNotReply@abc.azurecomm.net")).toBe("DoNotReply@abc.azurecomm.net");
    expect(parseFrom("")).toBe("");
  });
  it("does not send, and does not throw, when Azure email is not configured", async () => {
    const before = process.env.ACS_CONNECTION_STRING;
    delete process.env.ACS_CONNECTION_STRING;
    await expect(sendPlatformMail({ to: "a@b.in", subject: "s", text: "t" })).resolves.toEqual({ ok: false });
    if (before !== undefined) process.env.ACS_CONNECTION_STRING = before;
  });
});

describe("welcome email to a new customer's Admin", () => {
  it("carries the sign-in link, workspace code, email and temporary password", async () => {
    const { setMailer, sendAccessEmail, sendPlatformMail: original } = await import("./support.mjs");
    const sent = [];
    setMailer(async (m) => { sent.push(m); return { ok: true }; });
    process.env.SAAS_APP_URL = "https://app.example.test/";
    const r = await sendAccessEmail({ companyName: "Demo Traders", slug: "demo", adminName: "Asha", adminEmail: "asha@demo.in", password: "Temp#1234", seats: 3, endsOn: "2027-12-20" });
    setMailer(original);
    expect(r.ok).toBe(true);
    expect(sent[0].to).toBe("asha@demo.in");
    expect(sent[0].subject).toMatch(/ready/);
    expect(sent[0].text).toContain("https://app.example.test/?w=demo");
    expect(sent[0].text).toContain("Workspace code: demo");
    expect(sent[0].text).toContain("Temp#1234");
    expect(sent[0].text).toContain("3 users");
  });
});

describe("platform email look", () => {
  it("puts the ZoidFlow logo on top when the app has an https address", async () => {
    const { platformHtml } = await import("./support.mjs");
    process.env.SAAS_APP_URL = "https://app.zoidflow.com";
    expect(platformHtml("Hi <b>")).toContain('src="https://app.zoidflow.com/saas/zoidflow-logo-900.png"');
    expect(platformHtml("Hi <b>")).toContain("Hi &lt;b&gt;");
  });
});
