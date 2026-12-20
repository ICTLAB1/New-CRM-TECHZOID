import { describe, it, expect } from "vitest";
import { parseFrom, sendPlatformMail } from "./support.mjs";

describe("support email sender", () => {
  it("reads the address out of a display-name From", () => {
    expect(parseFrom("Nexora CRM Support <no-reply@techzoidtechnologies.com>")).toBe("no-reply@techzoidtechnologies.com");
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
