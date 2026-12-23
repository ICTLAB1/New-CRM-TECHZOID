import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { DEFAULT_NO_REPLY, welcomeSender } from "./tenantWelcome.mjs";

/**
 * Where the tenant welcome email comes from, and where an answer goes.
 *
 * ASKED FOR: "this email must be sent from noreply email id, and reply
 * to the sales agent".
 *
 * It hands a customer an administrator account and a password, so it
 * should read as a letter from the company rather than a note from
 * whoever pressed the button — and it must still be answerable, because
 * somebody holding a new admin password and a question needs a way to
 * ask it.
 *
 * Every address below is invented.
 */

const AGENT = "someone@example.test";

describe("the welcome email's addresses", () => {
  it("GOES OUT FROM THE NO-REPLY, ANSWERED BY THE AGENT", () => {
    const out = welcomeSender({ settings: {}, agentEmail: AGENT, userId: "u1" });
    expect(out.from).toBe(DEFAULT_NO_REPLY);
    expect(out.replyTo).toBe(AGENT);
  });

  it("DROPS THE MAILBOX, or the no-reply would be ignored", () => {
    /* Microsoft Graph sends as the mailbox it authenticated with and
       cannot be told to say anything else. Leaving the user set would
       have the mailbox win and the company's decision vanish without a
       word. */
    const out = welcomeSender({ settings: {}, agentEmail: AGENT, userId: "u1" });
    expect(out.userId).toBe(null);
    expect(out.fallbackToMailbox).toBe(false);
  });

  it("takes the company's own no-reply address when one is set", () => {
    expect(welcomeSender({
      settings: { tenants: { noReplyAddress: "donotreply@example.test" } },
      agentEmail: AGENT,
    }).from).toBe("donotreply@example.test");

    expect(welcomeSender({
      settings: { noReplyAddress: "system@example.test" },
      agentEmail: AGENT,
    }).from).toBe("system@example.test");
  });

  it("WILL NOT USE THE NO-REPLY WITH NOWHERE TO REPLY", () => {
    /* The worst outcome this guards: a customer sitting on a new
       administrator password, invited to get in touch, answering a
       mailbox nobody reads. Worse branding is recoverable; an
       unanswerable handover is not. */
    const out = welcomeSender({ settings: {}, agentEmail: "", userId: "u1" });
    expect(out.from).toBe("");
    expect(out.userId).toBe("u1");
    expect(out.fallbackToMailbox).toBe(true);
  });

  it("falls back to the company reply-to on that path, if there is one", () => {
    const out = welcomeSender({ settings: { replyTo: "hello@example.test" }, agentEmail: " " });
    expect(out.replyTo).toBe("hello@example.test");
  });

  it("is not fooled by an address that is only spaces", () => {
    expect(welcomeSender({ settings: {}, agentEmail: "   ", userId: "u1" }).from).toBe("");
  });
});

describe("the endpoint actually uses it", () => {
  /* The rule is worth nothing if the send does not go through it. */
  const SOURCE = readFileSync(new URL("../functions/tenant-welcome-send.mjs", import.meta.url), "utf8");

  it("routes the send through the rule", () => {
    expect(SOURCE).toMatch(/const route = welcomeSender\(\{[^}]*agentEmail: sender\.email/);
  });

  it("HANDS SENDMAIL WHAT THE RULE DECIDED, not its own idea", () => {
    expect(SOURCE).toMatch(/userId: route\.userId/);
    expect(SOURCE).toMatch(/from: route\.from/);
    expect(SOURCE).toMatch(/replyTo: route\.replyTo/);
    expect(SOURCE).toMatch(/fallbackToMailbox: route\.fallbackToMailbox/);
  });
});
