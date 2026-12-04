import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The "send it now" button's door.
 *
 * This endpoint mails a CUSTOMER on request, so the cases that matter most
 * are the refusals: who may not send, what may not be sent, and what
 * happens when the question cannot be answered at all.
 *
 * WHO MAY IS NOT DECIDED HERE. may_remind_renewal in supabase/074 decides
 * it, proved against real PostgreSQL in its own file. What is proved here
 * is that this endpoint ASKS, and believes nothing else.
 *
 * Every name, address and figure is invented.
 */

vi.mock("../lib/auth.mjs", () => ({ adminClient: vi.fn(), signedInUser: vi.fn() }));
vi.mock("../lib/mailer.mjs", () => ({ sendMail: vi.fn() }));
/* THE REAL SHAPE. `consume` answers { allowed, remaining,
   retryAfterSeconds } — there is no `ok`. The first version of this mock
   invented one, the endpoint read it, and `!undefined` meant every send
   came back 429 while this file stayed green. A mock that agrees with the
   code instead of with the module it stands in for tests nothing. */
vi.mock("../lib/ratelimit.mjs", () => ({
  consume: vi.fn(async () => ({ allowed: true, remaining: 29, retryAfterSeconds: 0 })),
  tooManyMessage: (seconds) => `Too many. Try again in ${Math.ceil((seconds || 60) / 60)} minutes.`,
}));
vi.mock("../lib/whatsappSchedule.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  todayInIndia: () => "2026-12-03",
}));

const { adminClient, signedInUser } = await import("../lib/auth.mjs");
const { sendMail } = await import("../lib/mailer.mjs");
const { consume } = await import("../lib/ratelimit.mjs");
const { handler } = await import("../functions/renewal-email-send.mjs");

const SUB = {
  id: "sub-1", owner_id: "user-1", company_id: "comp-1", customer_id: "cust-1",
  data: { product: "Substance 3D Collection", vendor: "Adobe", expiryDate: "2027-01-06", status: "Active" },
};
const CUSTOMER = {
  id: "cust-1",
  data: { company: "Example Trading Co", contact: "Mr. Verma", email: "buyer@example.invalid" },
};

/** A fake database with just enough of the query builder. */
function fakeDb({ allowed = true, rpcError = null, sub = SUB, customer = CUSTOMER, settings = {} } = {}) {
  const inserted = [];
  const rows = { subscriptions: sub, customers: customer, settings: { data: settings } };
  const builder = (name) => {
    const api = {
      select: () => api,
      eq: () => api,
      maybeSingle: async () => ({ data: rows[name] ?? null, error: null }),
      insert: async (row) => { inserted.push({ table: name, row }); return { data: null, error: null }; },
    };
    return api;
  };
  return {
    from: (name) => builder(name),
    rpc: async () => (rpcError ? { data: null, error: rpcError } : { data: allowed, error: null }),
    inserted,
  };
}

const post = (body) => handler({
  httpMethod: "POST",
  headers: { authorization: "Bearer t" },
  body: JSON.stringify(body),
});

beforeEach(() => {
  vi.clearAllMocks();
  signedInUser.mockResolvedValue({ id: "user-1" });
  sendMail.mockResolvedValue({ ok: true });
  consume.mockResolvedValue({ allowed: true, remaining: 29, retryAfterSeconds: 0 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("who may send", () => {
  it("REFUSES SOMEBODY WHO IS NOT SIGNED IN", async () => {
    signedInUser.mockResolvedValue(null);
    adminClient.mockReturnValue(fakeDb());
    expect((await post({ subscriptionId: "sub-1", step: 30 })).statusCode).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("REFUSES A SUBSCRIPTION THE RULE SAYS IS NOT THEIRS", async () => {
    adminClient.mockReturnValue(fakeDb({ allowed: false }));
    const res = await post({ subscriptionId: "sub-1", step: 30 });
    expect(res.statusCode).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("FAILS CLOSED when the permission question cannot be answered", async () => {
    /* An error is not permission. A database that cannot answer must not
       be read as a yes, which is what `data === true` would quietly do if
       the error were ignored. */
    adminClient.mockReturnValue(fakeDb({ rpcError: new Error("connection reset") }));
    const res = await post({ subscriptionId: "sub-1", step: 30 });
    expect(res.statusCode).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("ASKS ABOUT THE SUBSCRIPTION NAMED, as the signed-in person", async () => {
    const db = fakeDb();
    const rpc = vi.spyOn(db, "rpc");
    adminClient.mockReturnValue(db);
    await post({ subscriptionId: "sub-1", step: 30 });
    expect(rpc).toHaveBeenCalledWith("may_remind_renewal", {
      p_subscription: "sub-1", p_profile: "user-1",
    });
  });

  it("refuses when the rate limit is spent", async () => {
    consume.mockResolvedValue({ allowed: false, remaining: 0, retryAfterSeconds: 300 });
    adminClient.mockReturnValue(fakeDb());
    expect((await post({ subscriptionId: "sub-1", step: 30 })).statusCode).toBe(429);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("what may be sent", () => {
  it("REFUSES A STEP THAT HAS NO WORDING, rather than throwing a 500", async () => {
    /* The renewal in front of the person is 34 days out, and 34 is not a
       step. renderRenewalEmail throws for it, which would be a server
       error for what is really a question with a plain answer. */
    adminClient.mockReturnValue(fakeDb());
    for (const step of [34, -7, 90, "soon", null, undefined]) {
      const res = await post({ subscriptionId: "sub-1", step });
      expect(res.statusCode, String(step)).toBe(400);
    }
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("COSTS NOTHING TO ASK FOR A STEP THAT DOES NOT EXIST", async () => {
    /* Why the step is checked here and not left to renderRenewalEmail,
       which throws for it anyway and would also end in a 400. The check is
       ahead of the rate limit, so a mistyped step does not spend a send
       somebody still needs — and ahead of three database reads that cannot
       lead anywhere. */
    adminClient.mockReturnValue(fakeDb());
    const res = await post({ subscriptionId: "sub-1", step: 34 });
    expect(res.statusCode).toBe(400);
    expect(consume, "a step with no wording spent the rate limit").not.toHaveBeenCalled();
  });

  it("ACCEPTS THE ON-DEMAND STEP, which the nightly job never uses", async () => {
    /* 0 is the wording for a person sending at whatever point in the term
       they are at. It is deliberately NOT in RENEWAL_STEPS: that list is
       what the job matches days-remaining against, and a 0 there would
       mail every customer on the day their licence lapsed. */
    adminClient.mockReturnValue(fakeDb());
    const res = await post({ subscriptionId: "sub-1", step: 0 });
    expect(res.statusCode).toBe(200);
    expect(sendMail).toHaveBeenCalled();
  });

  it("accepts each step that does have wording", async () => {
    adminClient.mockReturnValue(fakeDb());
    for (const step of [60, 30, 7, 0]) {
      sendMail.mockClear();
      const res = await post({ subscriptionId: "sub-1", step });
      expect(res.statusCode, String(step)).toBe(200);
      expect(sendMail).toHaveBeenCalled();
    }
  });

  it("SAYS WHAT IS MISSING when the customer has no address", async () => {
    /* A thing only the person can fix, so the sentence names it. "Could
       not send" in its place is how somebody presses the button four
       times. */
    adminClient.mockReturnValue(fakeDb({ customer: { id: "cust-1", data: { company: "Example Trading Co" } } }));
    const res = await post({ subscriptionId: "sub-1", step: 30 });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/no email address/i);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("the message itself", () => {
  it("SENDS FROM THE ACCOUNT OWNER'S MAILBOX, not from whoever pressed the button", async () => {
    /* The customer hears from their own rep. Same rule as the nightly job:
       one mailbox for the whole company if it was set, otherwise theirs. */
    signedInUser.mockResolvedValue({ id: "user-admin" });
    adminClient.mockReturnValue(fakeDb());
    await post({ subscriptionId: "sub-1", step: 30 });
    expect(sendMail.mock.calls[0][0].userId).toBe("user-1");
  });

  it("lets a company send everything from one mailbox instead", async () => {
    adminClient.mockReturnValue(fakeDb({ settings: { renewals: { sendFromUserId: "user-shared" } } }));
    await post({ subscriptionId: "sub-1", step: 30 });
    expect(sendMail.mock.calls[0][0].userId).toBe("user-shared");
  });

  it("COPIES THE CUSTOMER'S STANDING LIST without being told to", async () => {
    adminClient.mockReturnValue(fakeDb({
      customer: { id: "cust-1", data: { ...CUSTOMER.data, ccEmails: "purchase@example.invalid" } },
    }));
    await post({ subscriptionId: "sub-1", step: 30 });
    expect(sendMail.mock.calls[0][0].cc).toEqual(["purchase@example.invalid"]);
  });

  it("adds anybody named for this one send, on top of the stored list", async () => {
    adminClient.mockReturnValue(fakeDb({
      customer: { id: "cust-1", data: { ...CUSTOMER.data, ccEmails: "purchase@example.invalid" } },
    }));
    await post({ subscriptionId: "sub-1", step: 30, cc: ["ops@example.invalid"] });
    expect(sendMail.mock.calls[0][0].cc).toEqual(["purchase@example.invalid", "ops@example.invalid"]);
  });

  it("NEVER COPIES THE PERSON IT IS ADDRESSED TO, however they arrive", async () => {
    adminClient.mockReturnValue(fakeDb({
      customer: { id: "cust-1", data: { ...CUSTOMER.data, ccEmails: "buyer@example.invalid" } },
    }));
    await post({ subscriptionId: "sub-1", step: 30, cc: ["BUYER@example.invalid"] });
    expect(sendMail.mock.calls[0][0].cc).toEqual([]);
  });

  it("SENDS A TYPO BACK rather than quietly copying one fewer person", async () => {
    /* The difference from the stored list, which IS filtered silently: that
       one is read at two in the morning with nobody watching, and a stray
       word in it must not stop the reminder. This one was typed a moment
       ago by somebody looking at the screen. */
    adminClient.mockReturnValue(fakeDb());
    const res = await post({ subscriptionId: "sub-1", step: 30, cc: ["ok@example.invalid", "ask Rahul"] });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/ask Rahul/);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("reports back the addresses that were actually copied", async () => {
    adminClient.mockReturnValue(fakeDb());
    const res = await post({ subscriptionId: "sub-1", step: 30, cc: ["ok@example.invalid"] });
    expect(JSON.parse(res.body).cc).toEqual(["ok@example.invalid"]);
  });
});

describe("the history row", () => {
  it("RECORDS THE SEND AS MANUAL, so it does not spend the scheduled one", async () => {
    /* Reminding somebody today must not silently cancel the reminder they
       were promised at thirty days. 'manual' is outside the unique index
       that stops the job sending twice — see supabase/074. */
    const db = fakeDb();
    adminClient.mockReturnValue(db);
    await post({ subscriptionId: "sub-1", step: 30 });
    const row = db.inserted.find((i) => i.table === "renewal_reminders")?.row;
    expect(row).toMatchObject({
      kind: "manual", subject_id: "sub-1", step: 30, channel: "email",
      status: "sent", sent_on: "2026-12-03", address: "buyer@example.invalid",
    });
  });

  it("writes the failure down too, and tells the sender", async () => {
    sendMail.mockResolvedValue({ ok: false, error: "That mailbox is not connected any more." });
    const db = fakeDb();
    adminClient.mockReturnValue(db);
    const res = await post({ subscriptionId: "sub-1", step: 30 });
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body).error).toMatch(/not connected/);
    expect(db.inserted.find((i) => i.table === "renewal_reminders")?.row.status).toBe("failed");
  });

  it("DOES NOT CALL A SENT MAIL A FAILURE because the history row would not write", async () => {
    /* The mail has already gone. Reporting an error here invites a second
       send of something the customer has already read. */
    const db = fakeDb();
    db.from = (name) => ({
      select: () => db.from(name), eq: () => db.from(name),
      maybeSingle: async () => ({
        data: { subscriptions: SUB, customers: CUSTOMER, settings: { data: {} } }[name] ?? null, error: null,
      }),
      insert: async () => { throw new Error("relation is being vacuumed"); },
    });
    adminClient.mockReturnValue(db);
    const res = await post({ subscriptionId: "sub-1", step: 30 });
    expect(res.statusCode).toBe(200);
  });
});

describe("seeing it before sending it", () => {
  it("RETURNS THE WORDING WITHOUT SENDING ANYTHING", async () => {
    const db = fakeDb();
    adminClient.mockReturnValue(db);
    const res = await post({ subscriptionId: "sub-1", step: 0, preview: true });
    const out = JSON.parse(res.body);
    expect(res.statusCode).toBe(200);
    expect(out.subject).toBeTruthy();
    expect(out.body).toContain("Dear");
    expect(sendMail, "a preview sent an email").not.toHaveBeenCalled();
    expect(db.inserted.find((i) => i.table === "renewal_reminders"), "a preview was written to the history").toBeFalsy();
  });

  it("DOES NOT SPEND A SEND, so opening the dialog twice costs nothing", async () => {
    adminClient.mockReturnValue(fakeDb());
    await post({ subscriptionId: "sub-1", step: 30, preview: true });
    expect(consume).not.toHaveBeenCalled();
  });

  it("STILL REFUSES A SUBSCRIPTION THAT IS NOT THEIRS", async () => {
    /* A preview quotes the customer's address and the licence details back
       at the caller, so it is not a free read of somebody else's record. */
    adminClient.mockReturnValue(fakeDb({ allowed: false }));
    expect((await post({ subscriptionId: "sub-1", step: 30, preview: true })).statusCode).toBe(403);
  });

  it("PREVIEWS WHAT WILL ACTUALLY GO OUT, including an edit", async () => {
    /* Rendered by the same call that sends, so the text somebody edits is
       the text that leaves. A preview built another way previews something
       else. */
    adminClient.mockReturnValue(fakeDb());
    const edited = { subject: "Your Adobe licences", body: "Hello — as discussed on the call.\n\nShall we raise the renewal?" };
    const res = await post({ subscriptionId: "sub-1", step: 0, preview: true, ...edited });
    const out = JSON.parse(res.body);
    expect(out.subject).toBe("Your Adobe licences");
    expect(out.body).toContain("as discussed on the call");
    expect(out.body).toContain("Shall we raise the renewal?");
  });
});

describe("sending an edited reminder", () => {
  it("SENDS WHAT WAS TYPED, not the generated wording", async () => {
    adminClient.mockReturnValue(fakeDb());
    await post({
      subscriptionId: "sub-1", step: 0,
      subject: "Your Adobe licences", body: "As discussed on the call today.",
    });
    const sent = sendMail.mock.calls[0][0];
    expect(sent.subject).toBe("Your Adobe licences");
    expect(sent.message).toContain("As discussed on the call today.");
    expect(sent.html).toContain("As discussed on the call today.");
  });

  it("KEEPS THE LICENCE DETAILS AND THE AUTOMATED NOTICE whatever was typed", async () => {
    /* Editing the body is writing a covering note, not composing a
       different email: the reminder still has to say which licence it is
       about and still has to say what it is. */
    adminClient.mockReturnValue(fakeDb());
    await post({ subscriptionId: "sub-1", step: 0, body: "Short note." });
    const sent = sendMail.mock.calls[0][0];
    expect(sent.html).toContain("Substance 3D Collection");
    expect(sent.html).toContain("06 Jan 2027");
  });

  it("ESCAPES WHAT WAS TYPED rather than rendering it as markup", async () => {
    adminClient.mockReturnValue(fakeDb());
    await post({ subscriptionId: "sub-1", step: 0, body: "<script>alert(1)</script> hello" });
    const sent = sendMail.mock.calls[0][0];
    expect(sent.html).not.toContain("<script>");
    expect(sent.html).toContain("&lt;script&gt;");
  });

  it("falls back to the generated wording when nothing was typed", async () => {
    adminClient.mockReturnValue(fakeDb());
    await post({ subscriptionId: "sub-1", step: 30 });
    expect(sendMail.mock.calls[0][0].subject).toMatch(/renewal due next month/);
  });
});
