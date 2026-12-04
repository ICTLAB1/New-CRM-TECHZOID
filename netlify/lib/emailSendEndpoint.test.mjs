import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Sending a quotation from a chosen mailbox.
 *
 * WHO MAY SEND FROM WHAT IS NOT DECIDED HERE. may_send_from (supabase/073)
 * decides it, proved against real PostgreSQL in its own file. What is
 * proved here is that this endpoint ASKS, and believes nothing else — the
 * picker in the browser offers only permitted mailboxes, and a picker is
 * not a permission check.
 *
 * Every name and address is invented.
 */

vi.mock("../lib/auth.mjs", () => ({ adminClient: vi.fn(), signedInUser: vi.fn() }));
vi.mock("../lib/mailer.mjs", () => ({ sendMail: vi.fn() }));
/* The real shape: { allowed, remaining, retryAfterSeconds }. A mock that
   invents a field tests only that the code agrees with itself. */
vi.mock("../lib/ratelimit.mjs", () => ({
  consume: vi.fn(async () => ({ allowed: true, remaining: 29, retryAfterSeconds: 0 })),
  tooManyMessage: (s) => `Too many. Try again in ${Math.ceil((s || 60) / 60)} minutes.`,
}));

const { adminClient, signedInUser } = await import("../lib/auth.mjs");
const { sendMail } = await import("../lib/mailer.mjs");
const { handler } = await import("../functions/email-send.mjs");

const MAILBOX = "11111111-2222-4333-8444-555555555555";
const ME = { id: "user-1", email: "rep@example.invalid" };

function fakeDb({ allowed = true, rpcError = null, mailboxEmail = "accounts@example.invalid" } = {}) {
  return {
    from: (table) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: table === "profiles" ? { email: ME.email }
              : table === "email_accounts" ? { email: mailboxEmail }
                : null,
            error: null,
          }),
        }),
      }),
    }),
    rpc: async () => (rpcError ? { data: null, error: rpcError } : { data: allowed, error: null }),
  };
}

const post = (body) => handler({
  httpMethod: "POST",
  headers: { authorization: "Bearer t" },
  body: JSON.stringify({ to: "buyer@example.invalid", subject: "Quotation", message: "Attached.", ...body }),
});

beforeEach(() => {
  vi.clearAllMocks();
  signedInUser.mockResolvedValue(ME);
  sendMail.mockResolvedValue({ ok: true, via: "microsoft", from: "accounts@example.invalid" });
  adminClient.mockReturnValue(fakeDb());
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("which mailbox the quotation leaves from", () => {
  it("SENDS FROM THE SENDER'S OWN when none was chosen", async () => {
    /* What every quotation did before this existed, and still the
       default. Changing where a customer sees a quotation come from is a
       decision, not what happens when nobody looks. */
    const res = await post({});
    expect(res.statusCode).toBe(200);
    expect(sendMail.mock.calls[0][0].accountId).toBeNull();
  });

  it("sends from the mailbox that was chosen", async () => {
    await post({ fromAccountId: MAILBOX });
    expect(sendMail.mock.calls[0][0].accountId).toBe(MAILBOX);
  });

  it("ASKS THE DATABASE, as the signed-in person", async () => {
    const db = fakeDb();
    const rpc = vi.spyOn(db, "rpc");
    adminClient.mockReturnValue(db);
    await post({ fromAccountId: MAILBOX });
    expect(rpc).toHaveBeenCalledWith("may_send_from", { p_account: MAILBOX, p_profile: ME.id });
  });

  it("REFUSES A MAILBOX THE RULE SAYS IS NOT THEIRS", async () => {
    /* The hole this closes. The endpoint took whatever id arrived and
       handed it to the mailer, which uses any row that has a refresh
       token — so one company's member could send from another's shared
       mailbox by naming its id. */
    adminClient.mockReturnValue(fakeDb({ allowed: false }));
    const res = await post({ fromAccountId: MAILBOX });
    expect(res.statusCode).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("FAILS CLOSED when the question cannot be answered", async () => {
    /* An error is not permission, and the fallback — the sender's own
       mailbox — always works, so refusing costs nothing. */
    adminClient.mockReturnValue(fakeDb({ rpcError: new Error("connection reset") }));
    const res = await post({ fromAccountId: MAILBOX });
    expect(res.statusCode).toBe(500);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("REFUSES ANYTHING THAT IS NOT AN ID, without asking the database", async () => {
    const db = fakeDb();
    const rpc = vi.spyOn(db, "rpc");
    adminClient.mockReturnValue(db);
    for (const bad of ["accounts@example.invalid", "../../etc", "'; drop table", "123"]) {
      const res = await post({ fromAccountId: bad });
      expect(res.statusCode, bad).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("where a reply is allowed to land", () => {
  it("accepts the sender's own address", async () => {
    const res = await post({ replyTo: ME.email });
    expect(res.statusCode).toBe(200);
    expect(sendMail.mock.calls[0][0].replyTo).toBe(ME.email);
  });

  it("accepts the mailbox it is going out from", async () => {
    const res = await post({ fromAccountId: MAILBOX, replyTo: "accounts@example.invalid" });
    expect(res.statusCode).toBe(200);
  });

  it("REFUSES ANY OTHER ADDRESS, rather than quietly dropping it", async () => {
    /* An unchecked Reply-To is this company's own mailbox asking a
       customer to answer somewhere unrelated — a phishing message
       carrying our return address. Refused and not silently cleared,
       because a reply-to that vanishes is discovered a week later when
       somebody asks why nobody answered. */
    const res = await post({ replyTo: "attacker@elsewhere.invalid" });
    expect(res.statusCode).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("DOES NOT ACCEPT THE MAILBOX'S ADDRESS WHEN THAT MAILBOX WAS NOT CHOSEN", async () => {
    /* Only the mailbox this message is actually leaving from counts. The
       address of one that was not selected is just another address. */
    const res = await post({ replyTo: "accounts@example.invalid" });
    expect(res.statusCode).toBe(403);
  });

  it("compares without case, as mail does", async () => {
    const res = await post({ replyTo: ME.email.toUpperCase() });
    expect(res.statusCode).toBe(200);
  });

  it("still refuses an address that is not an address", async () => {
    const res = await post({ replyTo: "not-an-address" });
    expect(res.statusCode).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
