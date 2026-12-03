import { describe, expect, it } from "vitest";
import { DEFAULT_NO_REPLY, renewalSender } from "./renewalSender.mjs";

/**
 * Which address a renewal reminder leaves from.
 *
 * A wrong From address is on mail already in a customer's inbox: unsendable
 * and invisible until somebody reads the headers. So the cases that matter
 * are the ones where the configured address is NOT used.
 *
 * Every address here is invented.
 */

const OWNER = "rep@example.invalid";

describe("the ordinary paths, unchanged", () => {
  it("sends from the account owner, so the customer hears from their own rep", () => {
    expect(renewalSender({ settings: {}, ownerId: "user-1", ownerEmail: OWNER }))
      .toEqual({ userId: "user-1", from: "", replyTo: "" });
  });

  it("lets a company put every renewal through one mailbox", () => {
    expect(renewalSender({
      settings: { renewals: { sendFromUserId: "user-shared" } },
      ownerId: "user-1", ownerEmail: OWNER,
    })).toEqual({ userId: "user-shared", from: "", replyTo: "" });
  });

  it("carries the company reply-to on those paths", () => {
    expect(renewalSender({ settings: { replyTo: "sales@example.invalid" }, ownerId: "user-1" }).replyTo)
      .toBe("sales@example.invalid");
  });
});

describe("from no-reply, replies to the agent", () => {
  const on = (extra = {}) => ({ renewals: { fromNoReply: true, ...extra } });

  it("SENDS FROM NO-REPLY AND POINTS THE REPLY AT THE AGENT", () => {
    expect(renewalSender({ settings: on(), ownerId: "user-1", ownerEmail: OWNER }))
      .toEqual({ userId: null, from: DEFAULT_NO_REPLY, replyTo: OWNER });
  });

  it("uses the company's own no-reply address when it names one", () => {
    expect(renewalSender({
      settings: on({ noReplyAddress: "renewals@example.invalid" }),
      ownerId: "user-1", ownerEmail: OWNER,
    }).from).toBe("renewals@example.invalid");
  });

  it("DROPS THE MAILBOX, or the mailbox would win and the decision be ignored", () => {
    /* Graph sends as the mailbox it authenticated with and cannot be told
       to say anything else. Leaving userId set would quietly put the
       salesperson's own name on mail the company decided should come from
       no-reply. */
    expect(renewalSender({
      settings: on({ sendFromUserId: "user-shared" }),
      ownerId: "user-1", ownerEmail: OWNER,
    }).userId).toBeNull();
  });

  it("NEVER SENDS FROM NO-REPLY WITH NOWHERE TO REPLY", () => {
    /* The email asks the customer, in as many words, to reply. A no-reply
       From with no Reply-To makes that sentence a lie and loses the
       renewal in the one case where they said yes. Worse branding is
       recoverable; an unanswerable reminder is not — so it falls back to
       the ordinary mailbox path. */
    for (const ownerEmail of ["", "   ", null, undefined]) {
      const out = renewalSender({ settings: on(), ownerId: "user-1", ownerEmail });
      expect(out.from, JSON.stringify(ownerEmail)).toBe("");
      expect(out.userId).toBe("user-1");
    }
  });

  it("DOES NOT FALL BACK TO THE COMPANY ADDRESS for the reply", () => {
    /* settings.replyTo is a shared mailbox. "Replies go to the agent" means
       the agent — routing them to a group inbox instead is a different
       decision nobody made here. */
    const out = renewalSender({
      settings: { replyTo: "sales@example.invalid", renewals: { fromNoReply: true } },
      ownerId: "user-1", ownerEmail: OWNER,
    });
    expect(out.replyTo).toBe(OWNER);
  });

  it("stays off until it is explicitly switched on", () => {
    /* Anything other than true is off. A truthy string from a half-written
       settings row must not start rebranding the company's mail. */
    for (const v of [undefined, null, false, "", "true", 1, "yes"]) {
      const out = renewalSender({
        settings: { renewals: { fromNoReply: v } }, ownerId: "user-1", ownerEmail: OWNER,
      });
      expect(out.from, JSON.stringify(v)).toBe("");
    }
  });
});
