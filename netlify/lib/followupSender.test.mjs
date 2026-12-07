import { describe, expect, it } from "vitest";
import { followupCc, followupSender } from "./followupSender.mjs";
import { DEFAULT_NO_REPLY } from "./renewalSender.mjs";
import { MAX_CC } from "./renewalCc.mjs";

const OWNER = "11111111-1111-1111-1111-111111111111";
const agent = "ayush@techzoid.example";

describe("where a follow-up goes out from", () => {
  it("IS THE AGENT'S OWN MAILBOX UNLESS TOLD OTHERWISE", () => {
    /* The behaviour every existing follow-up already has. Nothing about
       this change may alter what a company that has not asked for it
       gets. */
    expect(followupSender({ settings: {}, ownerId: OWNER, ownerEmail: agent }))
      .toEqual({ userId: OWNER, from: "", replyTo: "" });
  });

  it("goes from no-reply once the company switches it on", () => {
    expect(followupSender({
      settings: { followups: { fromNoReply: true } }, ownerId: OWNER, ownerEmail: agent,
    })).toEqual({ userId: null, from: DEFAULT_NO_REPLY, replyTo: agent });
  });

  it("DROPS THE MAILBOX WHEN IT SENDS FROM NO-REPLY", () => {
    /* Graph sends as the mailbox it authenticated with and cannot be told
       to say anything else. A userId left set here would win, and the
       company's choice would be ignored with nothing to show for it. */
    const out = followupSender({
      settings: { followups: { fromNoReply: true } }, ownerId: OWNER, ownerEmail: agent,
    });
    expect(out.userId).toBeNull();
  });

  it("WILL NOT SEND AN UNANSWERABLE FOLLOW-UP", () => {
    /* The one guard that matters. A follow-up exists to get a reply; from
       no-reply with no Reply-To, the customer answers into a hole and the
       live deal is lost silently. With no owner address, the ordinary
       mailbox send is the correct outcome, not no-reply. */
    const out = followupSender({
      settings: { followups: { fromNoReply: true } }, ownerId: OWNER, ownerEmail: "",
    });
    expect(out.from, "sent from no-reply with nowhere to reply").toBe("");
    expect(out.userId).toBe(OWNER);
  });

  it("ONLY `true` SWITCHES IT ON", () => {
    for (const v of [undefined, null, 0, "", "true", "yes", 1]) {
      expect(
        followupSender({ settings: { followups: { fromNoReply: v } }, ownerId: OWNER, ownerEmail: agent }).from,
        JSON.stringify(v),
      ).toBe("");
    }
  });

  it("uses its own no-reply address, then the renewals one, then the default", () => {
    const S = (followups, renewals) => followupSender({
      settings: { followups, renewals }, ownerId: OWNER, ownerEmail: agent,
    }).from;

    expect(S({ fromNoReply: true, noReplyAddress: "a@x.com" }, { noReplyAddress: "b@x.com" })).toBe("a@x.com");
    /* One address to configure: a company that set one for its renewal
       reminders should not have to type it again here. */
    expect(S({ fromNoReply: true }, { noReplyAddress: "b@x.com" })).toBe("b@x.com");
    expect(S({ fromNoReply: true }, {})).toBe(DEFAULT_NO_REPLY);
  });
});

describe("who is copied", () => {
  const company = { email: "sales@techzoid.example" };

  it("THE AGENT AND THE ADMIN", () => {
    expect(followupCc({ settings: { company }, ownerEmail: agent, to: "buyer@acme.example" }))
      .toEqual([agent, company.email]);
  });

  it("THE ADMIN DEFAULTS TO THE COMPANY ADDRESS, NOT TO SOMETHING INVENTED", () => {
    /* There is no separate admin address in settings. The company's own —
       which somebody entered — is the only honest default; the alternative
       was making one up and putting it on customer mail. */
    expect(followupCc({ settings: { company }, ownerEmail: "" })).toEqual([company.email]);
  });

  it("a company can name somebody else, or nobody", () => {
    expect(followupCc({
      settings: { company, followups: { ccAdmin: "director@techzoid.example" } }, ownerEmail: agent,
    })).toEqual([agent, "director@techzoid.example"]);

    expect(followupCc({
      settings: { company, followups: { ccAdmin: "" } }, ownerEmail: agent,
    })).toEqual([agent]);

    expect(followupCc({
      settings: { company, followups: { ccAgent: false } }, ownerEmail: agent,
    })).toEqual([company.email]);
  });

  it("KEEPS WHOEVER THE SALESPERSON PUT ON THE DOCUMENT", () => {
    expect(followupCc({
      settings: { company }, ownerEmail: agent, existing: "pm@acme.example, finance@acme.example",
    })).toEqual(["pm@acme.example", "finance@acme.example", agent, company.email]);
  });

  it("takes the document's list however it was stored", () => {
    /* Text as typed is the normal case; an array is what a row written by
       another build can hold. */
    for (const stored of ["pm@acme.example", ["pm@acme.example"], "pm@acme.example;"]) {
      expect(followupCc({ settings: {}, existing: stored }), JSON.stringify(stored))
        .toEqual(["pm@acme.example"]);
    }
  });

  it("NEVER COPIES THE PERSON IT IS BEING SENT TO", () => {
    /* A duplicate in one inbox, and a reply thread showing the same person
       twice. */
    expect(followupCc({
      settings: {}, existing: "buyer@acme.example", to: "BUYER@acme.example",
    })).toEqual([]);
  });

  it("does not copy the same address twice, whatever its spelling", () => {
    expect(followupCc({
      settings: { company: { email: agent.toUpperCase() } }, ownerEmail: agent,
    })).toEqual([agent]);
  });

  it("DROPS ANYTHING THAT IS NOT AN ADDRESS", () => {
    /* The document's Cc is free text somebody typed. One "ask Rahul" in a
       Cc header and the mail API rejects the whole message, so the
       follow-up does not go at all. */
    expect(followupCc({ settings: {}, existing: "ask Rahul, pm@acme.example, <>" }))
      .toEqual(["pm@acme.example"]);
  });

  it("IS CAPPED, AND THE CAP FALLS ON THE STANDING COPIES", () => {
    /* The document's own list is people somebody chose for this deal. The
       agent and the admin are on every message anyway, so if something has
       to be cut it is them. */
    const many = Array.from({ length: MAX_CC }, (_, i) => `p${i}@acme.example`);
    const out = followupCc({
      settings: { company }, ownerEmail: agent, existing: many.join(","),
    });
    expect(out).toHaveLength(MAX_CC);
    expect(out).toEqual(many);
  });
});
