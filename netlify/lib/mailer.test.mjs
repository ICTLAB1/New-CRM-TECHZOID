import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("a named From with nowhere to go", () => {
  /**
   * THE OUTAGE THIS PREVENTS. Follow-ups were switched to go out from
   * sales@, and naming a From commits the send to Resend — Graph sends as
   * the mailbox it authenticated with and cannot be told to say anything
   * else. With no RESEND_API_KEY on the Function App there was then no
   * transport at all, and every follow-up failed at half past nine with
   * nobody watching.
   *
   * A follow-up that cannot leave is worse than one from the wrong
   * address: the quotation is worth more than the letterhead on the
   * chaser. So a SCHEDULED sender may borrow the agent's mailbox, and it
   * is reported rather than swallowed.
   *
   * An INTERACTIVE send still fails. The person chose the From and is
   * there to be told; quietly sending as somebody else is the mistake
   * the named-mailbox rule above exists to prevent.
   */
  const MAILBOX = { user_id: "u1", refresh_token: "r", ms_email: "agent@techzoid.test" };

  const adminWith = (mailbox) => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: mailbox, error: null }) }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  });

  const args = (extra) => ({
    admin: adminWith(MAILBOX), userId: null, to: "c@example.com",
    subject: "s", message: "m", from: "sales@techzoidtechnologies.com", ...extra,
  });

  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("FAILS RATHER THAN GUESSING, when nobody armed the fallback", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const out = await sendMail(args({}));
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/RESEND_API_KEY/);
  });

  it("BORROWS THE AGENT'S MAILBOX FOR A SCHEDULED SEND, and says so", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("MS_CLIENT_ID", "id");
    vi.stubEnv("MS_CLIENT_SECRET", "secret");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      { ok: true, status: 200, json: async () => ({ access_token: "t" }), text: async () => "" },
    );
    const out = await sendMail(args({ fallbackToMailbox: true, fallbackUserId: "u1" }));
    expect(out.ok).toBe(true);
    expect(out.via).toBe("microsoft");
    expect(out.fellBack).toMatch(/RESEND_API_KEY/);
  });

  it("does NOT borrow one when Resend is configured — the company's From wins", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_live_x");
    vi.stubEnv("MS_CLIENT_ID", "id");
    vi.stubEnv("MS_CLIENT_SECRET", "secret");
    const seen = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      seen.push(String(url));
      return { ok: true, status: 200, json: async () => ({ id: "m1" }), text: async () => "" };
    });
    const out = await sendMail(args({ fallbackToMailbox: true, fallbackUserId: "u1" }));
    expect(out.via).toBe("resend");
    expect(out.fellBack).toBeUndefined();
    expect(seen.join(" ")).toContain("api.resend.com");
  });

  it("BORROWS IT WHEN THE KEY IS SET BUT DEAD — the outage this was written for", async () => {
    /* The first cut only covered a MISSING key. The real failure was a key
       that was present and rejected: Resend answered 401 to all fourteen
       follow-ups that morning, and the fallback never fired because
       process.env.RESEND_API_KEY was perfectly well set. */
    vi.stubEnv("RESEND_API_KEY", "re_dead_key");
    vi.stubEnv("MS_CLIENT_ID", "id");
    vi.stubEnv("MS_CLIENT_SECRET", "secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => String(url).includes("resend")
      ? { ok: false, status: 401, json: async () => ({ name: "validation_error", message: "API key is invalid" }), text: async () => "" }
      : { ok: true, status: 200, json: async () => ({ access_token: "t" }), text: async () => "" });
    const out = await sendMail(args({ fallbackToMailbox: true, fallbackUserId: "u1" }));
    expect(out.ok).toBe(true);
    expect(out.via).toBe("microsoft");
    expect(out.fellBack).toMatch(/401/);
  });

  it("DOES NOT RE-SEND A MESSAGE RESEND REJECTED ON ITS MERITS", async () => {
    /* 422 is about this message — a malformed address, an attachment too
       big. Sending it again from somewhere else just delivers the same
       bad message, or delivers it twice. Only a refusal of our
       CREDENTIALS justifies changing transport. */
    vi.stubEnv("RESEND_API_KEY", "re_live_x");
    vi.stubEnv("MS_CLIENT_ID", "id");
    vi.stubEnv("MS_CLIENT_SECRET", "secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      { ok: false, status: 422, json: async () => ({ name: "validation_error", message: "bad recipient" }), text: async () => "" },
    );
    const out = await sendMail(args({ fallbackToMailbox: true, fallbackUserId: "u1" }));
    expect(out.ok).toBe(false);
    expect(out.fellBack).toBeUndefined();
  });

  it("still fails when there is no mailbox to borrow either", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const out = await sendMail({
      ...args({ fallbackToMailbox: true, fallbackUserId: "u1" }), admin: adminWith(null),
    });
    expect(out.ok).toBe(false);
  });
});

describe("when the provider refuses and there is no mailbox to fall back on", () => {
  /* REPORTED from production: a manager pressed Send on a receipt
     voucher and read "The email provider refused that message. API key
     is invalid." True, and useless — the thing he could have done about
     it was connect his own mailbox, which the message never mentioned. */

  const refusingProvider = () => vi.fn(async () => ({
    ok: false,
    status: 401,
    json: async () => ({ name: "validation_error", message: "API key is invalid" }),
    text: async () => "",
  }));

  let saved;
  beforeEach(() => {
    saved = {
      id: process.env.MS_CLIENT_ID,
      secret: process.env.MS_CLIENT_SECRET,
      key: process.env.RESEND_API_KEY,
    };
    process.env.MS_CLIENT_ID = "an-app";
    process.env.MS_CLIENT_SECRET = "a-secret";
    process.env.RESEND_API_KEY = "a-key-that-is-set-but-dead";
  });
  afterEach(() => {
    if (saved.id === undefined) delete process.env.MS_CLIENT_ID; else process.env.MS_CLIENT_ID = saved.id;
    if (saved.secret === undefined) delete process.env.MS_CLIENT_SECRET; else process.env.MS_CLIENT_SECRET = saved.secret;
    if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
    vi.unstubAllGlobals();
  });

  it("names the step that would fix it, and the other one too", async () => {
    vi.stubGlobal("fetch", refusingProvider());
    const result = await sendMail({
      /* Nobody's mailbox is connected — the state the manager was in. */
      admin: adminWith({}),
      userId: "u1",
      to: "rajesh@acme.example",
      subject: "Receipt voucher RV/26-27/0001",
      message: "Attached.",
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/your own mailbox is not connected/i);
    expect(result.error).toMatch(/Settings → Integrations/);
    /* The admin's half, for whoever is reading over their shoulder. */
    expect(result.error).toMatch(/renew the provider's API key/i);
  });

  it("leaves the message alone when a mailbox IS connected", async () => {
    /* Then the refusal really is about this message, and rewriting it
       would send somebody to reconnect a mailbox that is fine. */
    vi.stubGlobal("fetch", refusingProvider());
    const result = await sendMail({
      admin: adminWith({ ms_mail_accounts: { refresh_token: "a-token", ms_email: "kuldeep@techzoid.example" } }),
      userId: "u1",
      from: "no-reply@techzoid.example",
      to: "rajesh@acme.example",
      subject: "Hello",
      message: "Attached.",
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/refused that message/i);
    expect(result.error).not.toMatch(/Settings → Integrations/);
  });
});

/**
 * Both versions on the wire, which is what MIME is for.
 *
 * Graph's JSON message carries one body with one contentType, so a
 * designed email posted that way drops the plain text we built. These
 * pin which of the two routes a message takes, because taking the wrong
 * one is silent: the mail still sends, it just arrives as HTML only.
 */
describe("how a designed email is posted to Graph", () => {
  const MAILBOX = { ms_mail_accounts: { refresh_token: "t", ms_email: "vikas@techzoidtechnologies.com" } };

  /* The mailbox path is only taken when the app's own Microsoft
     credentials are configured — without them sendMail goes to Resend
     and none of this is exercised. */
  beforeEach(() => {
    vi.stubEnv("MS_CLIENT_ID", "client");
    vi.stubEnv("MS_CLIENT_SECRET", "secret");
  });
  afterEach(() => vi.unstubAllEnvs());

  /** Records what was posted to sendMail and answers 202. */
  function capture() {
    const seen = {};
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).includes("login.microsoftonline.com")) {
        return { ok: true, status: 200, json: async () => ({ access_token: "a" }) };
      }
      seen.contentType = init?.headers?.["Content-Type"];
      seen.body = init?.body;
      return { ok: true, status: 202, json: async () => ({}) };
    });
    return seen;
  }

  afterEach(() => vi.restoreAllMocks());

  it("POSTS MIME CARRYING BOTH VERSIONS when there is a designed one", async () => {
    const seen = capture();
    const got = await sendMail({
      admin: adminWith(MAILBOX), userId: "u1",
      to: "buyer@example.com", subject: "Quotation TZ/QT/1",
      message: "Dear Rajesh, our quotation is attached.",
      html: "<p>Dear Rajesh</p>",
    });
    expect(got.ok).toBe(true);
    expect(seen.contentType).toBe("text/plain");
    const mime = Buffer.from(seen.body, "base64").toString("utf8");
    expect(mime).toContain("multipart/alternative");
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(mime).toContain('Content-Type: text/html; charset="UTF-8"');
    /* The text WE wrote, not Exchange's own reading of the markup —
       which is the entire reason for going the MIME way. */
    const at = mime.indexOf('Content-Type: text/plain');
    const blank = mime.indexOf("\r\n\r\n", at);
    const end = mime.indexOf("\r\n--", blank + 4);
    const plain = Buffer.from(mime.slice(blank + 4, end).replace(/\s+/g, ""), "base64").toString("utf8");
    expect(plain).toBe("Dear Rajesh, our quotation is attached.");
  });

  it("STILL POSTS JSON for a plain note with no designed version", async () => {
    /* Simpler, and it avoids encoding any attachment twice. */
    const seen = capture();
    await sendMail({
      admin: adminWith(MAILBOX), userId: "u1",
      to: "buyer@example.com", subject: "A quick note", message: "Just a line.",
    });
    expect(seen.contentType).toBe("application/json");
    expect(JSON.parse(seen.body).message.body.contentType).toBe("Text");
  });

  it("carries the attachments inside the MIME, not beside it", async () => {
    const seen = capture();
    await sendMail({
      admin: adminWith(MAILBOX), userId: "u1",
      to: "buyer@example.com", subject: "Quotation", message: "Text", html: "<p>HTML</p>",
      attachment: { base64: "QUJD", name: "quote.pdf" },
      extras: [{ base64: "REVG", name: "profile.pdf" }],
    });
    const mime = Buffer.from(seen.body, "base64").toString("utf8");
    expect(mime).toContain("multipart/mixed");
    expect(mime).toContain('filename="quote.pdf"');
    expect(mime).toContain('filename="profile.pdf"');
  });
});
