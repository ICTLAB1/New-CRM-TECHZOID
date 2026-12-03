import { describe, expect, it } from "vitest";
import { sendMail } from "./mailer.mjs";

/**
 * A stand-in for the admin client, answering only the two table reads
 * `sendMail` makes. `rows` maps a table name to what `maybeSingle()` finds.
 */
function adminWith(rows) {
  return {
    from: (table) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: rows[table] ?? null }) }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  };
}

const base = { to: "customer@example.com", subject: "Payment due", message: "Please pay." };

describe("sendMail and the mailbox it was told to use", () => {
  it("refuses rather than sending a reminder from the wrong person", async () => {
    /* The whole point of "all reminders come from accounts@". If that mailbox
       is gone, falling back to the bill owner's would put a wrong From on mail
       already in a customer's inbox — unsendable once it has left. */
    const result = await sendMail({
      admin: adminWith({ ms_mail_accounts: { refresh_token: "owner-token", ms_email: "chandan.s@techzoidtechnologies.com" } }),
      accountId: "a-mailbox-that-was-deleted",
      userId: "the-bill-owner",
      ...base,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not connected any more/i);
  });

  it("does not fall back even when the named mailbox exists but never finished connecting", async () => {
    const result = await sendMail({
      admin: adminWith({
        email_accounts: { id: "acc-1", email: "accounts@techzoidtechnologies.com", refresh_token: null },
        ms_mail_accounts: { refresh_token: "owner-token", ms_email: "chandan.s@techzoidtechnologies.com" },
      }),
      accountId: "acc-1",
      userId: "the-bill-owner",
      ...base,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not connected any more/i);
  });

  it("still uses the sender's own mailbox when no mailbox was named", async () => {
    /* The interactive path, unchanged: no accountId means the old behaviour,
       and with no Microsoft credentials configured it reaches Resend. */
    const result = await sendMail({
      admin: adminWith({}),
      userId: "somebody",
      ...base,
    });
    /* Not asserting success — there is no Resend key in a test run. Asserting
       it got PAST the named-mailbox guard and tried to send at all. */
    expect(result.error ?? "").not.toMatch(/not connected any more/i);
  });
});

describe("asking for a particular From address", () => {
  /* A renewal reminder the company decided should come from no-reply.
     Microsoft Graph sends as the mailbox it authenticated with and cannot
     be told to say anything else, so a From can only be honoured on the
     company transport. */

  const withMailbox = () => adminWith({
    ms_mail_accounts: { refresh_token: "owner-token", ms_email: "rep@techzoidtechnologies.com" },
  });

  it("DOES NOT SEND FROM THE MAILBOX INSTEAD, which would ignore the decision silently", async () => {
    /* The failure this guards. With MS credentials present and a connected
       mailbox, the old routing would have taken the Graph path and the
       reminder would have gone out under the salesperson's own name —
       exactly what the company turned off, and unsendable once it has
       left. Reaching Resend without a key is a refusal somebody can read;
       sending as the wrong person is not. */
    const saved = { id: process.env.MS_CLIENT_ID, secret: process.env.MS_CLIENT_SECRET, key: process.env.RESEND_API_KEY };
    process.env.MS_CLIENT_ID = "an-app";
    process.env.MS_CLIENT_SECRET = "a-secret";
    delete process.env.RESEND_API_KEY;
    try {
      const result = await sendMail({
        admin: withMailbox(), userId: "the-owner", from: "no-reply@techzoidtechnologies.com", ...base,
      });
      expect(result.ok).toBe(false);
      /* The Resend path's own refusal: proof of which road it took. Graph
         with these fake credentials fails differently. */
      expect(result.error).toMatch(/RESEND_API_KEY|isn't connected yet/i);
    } finally {
      if (saved.id === undefined) delete process.env.MS_CLIENT_ID; else process.env.MS_CLIENT_ID = saved.id;
      if (saved.secret === undefined) delete process.env.MS_CLIENT_SECRET; else process.env.MS_CLIENT_SECRET = saved.secret;
      if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
    }
  });

  it("still uses the mailbox when no From was asked for", async () => {
    /* The other direction, so the guard cannot be "always use Resend".
       Every ordinary reminder must keep going out from the person's own
       mailbox and landing in their Sent Items. */
    const saved = { id: process.env.MS_CLIENT_ID, secret: process.env.MS_CLIENT_SECRET, key: process.env.RESEND_API_KEY };
    process.env.MS_CLIENT_ID = "an-app";
    process.env.MS_CLIENT_SECRET = "a-secret";
    delete process.env.RESEND_API_KEY;
    try {
      const result = await sendMail({ admin: withMailbox(), userId: "the-owner", ...base });
      expect(result.ok).toBe(false);
      /* NOT the Resend refusal: it tried Graph, which is the point. */
      expect(result.error ?? "").not.toMatch(/isn't connected yet/i);
    } finally {
      if (saved.id === undefined) delete process.env.MS_CLIENT_ID; else process.env.MS_CLIENT_ID = saved.id;
      if (saved.secret === undefined) delete process.env.MS_CLIENT_SECRET; else process.env.MS_CLIENT_SECRET = saved.secret;
      if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
    }
  });
});

describe("what the company transport is actually told", () => {
  /* The tests above prove which road a send takes. This one proves what is
     in the envelope when it gets there — the From the customer sees, and
     the Reply-To that decides whether their answer reaches anybody. */

  async function capture(extra) {
    const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
    const realFetch = globalThis.fetch;
    let sent = null;
    process.env.RESEND_API_KEY = "a-key";
    process.env.EMAIL_FROM = "sales@techzoidtechnologies.com";
    globalThis.fetch = async (_url, init) => {
      sent = JSON.parse(init.body);
      return { ok: true, json: async () => ({ id: "msg-1" }) };
    };
    try {
      await sendMail({ admin: adminWith({}), userId: null, ...base, ...extra });
      return sent;
    } finally {
      globalThis.fetch = realFetch;
      if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
      if (saved.from === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = saved.from;
    }
  }

  it("PUTS THE REQUESTED ADDRESS IN THE FROM HEADER", async () => {
    const sent = await capture({ from: "no-reply@techzoidtechnologies.com" });
    expect(sent.from).toContain("no-reply@techzoidtechnologies.com");
    expect(sent.from, "the company address was used instead").not.toContain("sales@techzoidtechnologies.com");
  });

  it("CARRIES THE REPLY-TO, which is what makes a no-reply answerable", async () => {
    /* The email asks the customer to reply. Without this the reminder is a
       dead end and the renewal is lost in the one case where they said
       yes. */
    const sent = await capture({ from: "no-reply@techzoidtechnologies.com", replyTo: "rep@techzoidtechnologies.com" });
    expect(sent.reply_to).toBe("rep@techzoidtechnologies.com");
  });

  it("still uses the company address when none was asked for", async () => {
    const sent = await capture({});
    expect(sent.from).toContain("sales@techzoidtechnologies.com");
  });
});
