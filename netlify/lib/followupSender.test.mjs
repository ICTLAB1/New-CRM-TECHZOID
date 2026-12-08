import { describe, expect, it } from "vitest";
import { DEFAULT_FROM, followupCc, followupSender } from "./followupSender.mjs";
import { MAX_CC } from "./renewalCc.mjs";

const OWNER = "11111111-1111-1111-1111-111111111111";
const agent = "ayush@techzoid.example";

describe("where a follow-up goes out from", () => {
  it("IS THE COMPANY'S SALES ADDRESS", () => {
    /* What was asked for: every chaser leaves from one address, whichever
       salesperson armed it. */
    expect(followupSender({ settings: {}, ownerId: OWNER, ownerEmail: agent }))
      .toEqual({ accountId: null, userId: null, from: DEFAULT_FROM, replyTo: agent });
  });

  it("is the address sendViaResend already falls back to", () => {
    /* Not a new address somebody has to get verified with the mail
       provider before any of this works. */
    expect(DEFAULT_FROM).toBe("sales@techzoidtechnologies.com");
  });

  it("DROPS THE AGENT'S MAILBOX WHEN IT NAMES A FROM", () => {
    /* Graph sends as the mailbox it authenticated with and cannot be told
       to say anything else. A userId left set here would win, and the
       company's choice would be ignored with nothing to show for it. */
    expect(followupSender({ settings: {}, ownerId: OWNER, ownerEmail: agent }).userId)
      .toBeNull();
  });

  it("STILL SENDS WHEN THE AGENT HAS NO ADDRESS", () => {
    /* The rule this inherited from the renewal reminders refused to send
       in this case, because THAT From is a no-reply and a reply to it
       reaches nobody. This one is a mailbox somebody reads, so refusing
       would mean not using the company's own address because one
       salesperson has no email on file. */
    expect(followupSender({ settings: {}, ownerId: OWNER, ownerEmail: "" }))
      .toEqual({ accountId: null, userId: null, from: DEFAULT_FROM, replyTo: "" });
  });

  it("points a reply at the agent, then at the company, then at the From", () => {
    const R = (ownerEmail, replyTo) =>
      followupSender({ settings: { replyTo }, ownerId: OWNER, ownerEmail }).replyTo;

    expect(R(agent, "office@techzoid.example")).toBe(agent);
    expect(R("", "office@techzoid.example")).toBe("office@techzoid.example");
    /* Nothing in Reply-To means the reply goes to sales@, which is read. */
    expect(R("", "")).toBe("");
  });

  it("a company can name a different address", () => {
    expect(followupSender({
      settings: { followups: { fromAddress: "renewals@techzoid.example" } },
      ownerId: OWNER, ownerEmail: agent,
    }).from).toBe("renewals@techzoid.example");
  });

  it("AN EMPTY FIELD MEANS THE AGENT'S OWN MAILBOX, NOT THE DEFAULT", () => {
    /* Unset and cleared have to be different, or a company that
       deliberately emptied the field gets it handed straight back and
       cannot turn this off at all. */
    expect(followupSender({
      settings: { followups: { fromAddress: "" } }, ownerId: OWNER, ownerEmail: agent,
    })).toEqual({ accountId: null, userId: OWNER, from: "", replyTo: "" });
  });

  it("FALLS BACK RATHER THAN SENDING A FROM THE TRANSPORT WILL REFUSE", () => {
    /* The field is free text. A typo is not a worse-looking follow-up, it
       is no follow-up — the send is rejected and nothing on the row says
       why. The agent's own mailbox is the safe answer. */
    for (const bad of ["sales@", "not an address", "sales at techzoid.example", "<>"]) {
      const out = followupSender({
        settings: { followups: { fromAddress: bad } }, ownerId: OWNER, ownerEmail: agent,
      });
      expect(out.from, bad).toBe("");
      expect(out.userId, bad).toBe(OWNER);
    }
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

describe("sending through a connected shared mailbox", () => {
  /**
   * WHY THIS IS THE RIGHT ANSWER FOR A MICROSOFT COMPANY.
   *
   * A typed From rules Microsoft out — Graph sends as the mailbox it
   * signed in with — so the message has to go through the fallback
   * provider. That provider then has to be configured and working, and
   * when its key died, every follow-up for a day failed at 04:00 with
   * nobody watching.
   *
   * A CONNECTED sales@ gives the same single From address through
   * Microsoft itself: nothing third-party, and a copy in the shared
   * mailbox's Sent Items, which the typed route loses.
   */
  const withBox = (extra = {}) => followupSender({
    settings: { followups: { sendFromAccountId: "acc-1", ...extra } },
    ownerId: "owner-1", ownerEmail: "ayush@techzoid.test",
  });

  it("NAMES THE MAILBOX AND NOT AN ADDRESS", () => {
    const out = withBox();
    expect(out.accountId).toBe("acc-1");
    /* Both would commit the send to the provider path this exists to
       avoid; sendMail reads the address off the mailbox itself. */
    expect(out.from).toBe("");
    expect(out.userId).toBeNull();
  });

  it("STILL POINTS A REPLY AT THE AGENT", () => {
    expect(withBox().replyTo).toBe("ayush@techzoid.test");
  });

  it("WINS OVER A TYPED ADDRESS when a company has set both", () => {
    /* The two express the same wish. One of them keeps the mail inside
       Microsoft and leaves a sent copy, so it is not a coin toss. */
    const out = withBox({ fromAddress: "sales@techzoidtechnologies.com" });
    expect(out.accountId).toBe("acc-1");
    expect(out.from).toBe("");
  });

  it("falls back to the typed address when no mailbox is chosen", () => {
    const out = followupSender({
      settings: { followups: { sendFromAccountId: "" } },
      ownerId: "owner-1", ownerEmail: "ayush@techzoid.test",
    });
    expect(out.accountId).toBeNull();
    expect(out.from).toBe("sales@techzoidtechnologies.com");
  });
});
