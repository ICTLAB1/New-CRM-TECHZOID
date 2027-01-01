import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The send that proves WhatsApp works, before a customer is the test.
 *
 * It is a REAL send, so what matters most here is what it refuses: an
 * endpoint that will message any number somebody types is a way of
 * sending WhatsApp messages through a settings screen.
 */

const DB = { settings: [], company_profiles: [] };
let sent = [];
let parked = [];
let rateAllowed = true;

vi.mock("./auth.mjs", () => ({
  signedInUser: vi.fn(async () => ({ id: "user-1", email: "abhinav@example.com" })),
  adminClient: () => ({
    from: (table) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: DB[table]?.[0] ?? null }) }),
      }),
    }),
    rpc: async () => ({ data: null, error: null }),
  }),
}));
vi.mock("./company.mjs", () => ({ companyForOwner: async () => "c1" }));
vi.mock("./ratelimit.mjs", () => ({
  consume: async () => ({ allowed: rateAllowed, retryAfterSeconds: 600 }),
  tooManyMessage: (s) => `Too many requests. Try again in ${Math.ceil(s / 60)} minutes.`,
}));
vi.mock("./whatsappSender.mjs", () => ({
  sendMessage: vi.fn(async (_a, args) => {
    sent.push(args);
    return { ok: true, id: "wamid.TEST1", rowId: "row-1" };
  }),
}));
vi.mock("./waDocStore.mjs", () => ({
  parkDocument: vi.fn(async (_a, args) => {
    parked.push(args);
    return { ok: true, link: "https://crm.ttpldelhi.com/api/wa-doc?t=tok", filename: args.filename };
  }),
}));

const { signedInUser } = await import("./auth.mjs");
const { sendMessage } = await import("./whatsappSender.mjs");
const { parkDocument } = await import("./waDocStore.mjs");
const { handler } = await import("../functions/whatsapp-test-send.mjs");

const MINE = "919871763904";

beforeEach(() => {
  DB.settings = [{ data: { company: { name: "TechZoid Technologies Private Limited" } } }];
  DB.company_profiles = [{ file_name: "TechZoid_Company_Profile.pdf", content: Buffer.from("%PDF-1.4").toString("base64") }];
  sent = []; parked = []; rateAllowed = true;
  signedInUser.mockResolvedValue({ id: "user-1", email: "abhinav@example.com" });
  sendMessage.mockClear();
  sendMessage.mockImplementation(async (_a, args) => {
    sent.push(args);
    return { ok: true, id: "wamid.TEST1", rowId: "row-1" };
  });
  parkDocument.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const post = (body) => handler({
  httpMethod: "POST", headers: {}, body: JSON.stringify(body),
});
const parse = (res) => JSON.parse(res.body);

describe("the plain check", () => {
  it("sends one message and hands back the Meta id", async () => {
    const res = await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(res.statusCode).toBe(200);

    const body = parse(res);
    expect(body.ok).toBe(true);
    expect(body.wamid).toBe("wamid.TEST1");
    expect(body.template).toBe("customer_review_request");
    expect(sent).toHaveLength(1);
  });

  it("goes to the number that was typed, declared by whoever asked", async () => {
    /* There is no customer record behind a typed number, so there is no
       tick to read. The declaration is recorded against their user id. */
    await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(sent[0].declared).toMatchObject({ phone: MINE, by: "user-1" });
  });

  it("sends no PDF, and does not park one", async () => {
    await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(parkDocument).not.toHaveBeenCalled();
    expect(sent[0].documentLink).toBe("");
  });

  it("marks it as a setup check, so it is not mistaken for a real send", async () => {
    await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(sent[0].trigger).toBe("setup check");
    expect(sent[0].sentBy).toBe("user-1");
  });
});

describe("the check that carries the PDF", () => {
  it("parks the stored profile and sends the link", async () => {
    const res = await post({ check: "document", phone: MINE, declaredConsent: true });
    expect(parse(res).ok).toBe(true);
    expect(parked).toHaveLength(1);
    expect(parked[0].filename).toBe("TechZoid_Company_Profile.pdf");
    expect(sent[0].documentLink).toBe("https://crm.ttpldelhi.com/api/wa-doc?t=tok");
    expect(sent[0].template).toBe("company_profile");
  });

  it("says what is missing when no profile has been uploaded", async () => {
    DB.company_profiles = [];
    const res = await post({ check: "document", phone: MINE, declaredConsent: true });
    expect(res.statusCode).toBe(400);
    expect(parse(res).error).toContain("no company profile PDF stored");
    expect(sent).toHaveLength(0);
  });

  it("SENDS NOTHING when the link cannot be built, and says which step failed", async () => {
    /* JWT_SECRET or CRM_PUBLIC_URL missing. Sending the message anyway
       would deliver one about a document that is not attached. */
    parkDocument.mockResolvedValue({ ok: false, error: "The server cannot sign document links yet." });
    const res = await post({ check: "document", phone: MINE, declaredConsent: true });

    expect(res.statusCode).toBe(200);
    const body = parse(res);
    expect(body.ok).toBe(false);
    expect(body.stage).toBe("link");
    expect(body.error).toContain("sign document links");
    expect(sent).toHaveLength(0);
  });
});

describe("what it refuses", () => {
  it("answers nobody who is not signed in", async () => {
    signedInUser.mockResolvedValue(null);
    const res = await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(res.statusCode).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it("REFUSES WITHOUT THE DECLARATION", async () => {
    /* The whole safeguard. Without it this endpoint messages any number
       anybody types, from the company's own WhatsApp. */
    const res = await post({ check: "plain", phone: MINE });
    expect(res.statusCode).toBe(400);
    expect(parse(res).error).toContain("your own number");
    expect(sent).toHaveLength(0);
  });

  it("refuses a number with no country code", async () => {
    /* Ten digits is a bare Indian mobile. Guessing the country is how a
       message goes somewhere nobody meant. */
    const res = await post({ check: "plain", phone: "9871763904", declaredConsent: true });
    expect(res.statusCode).toBe(400);
    expect(parse(res).error).toContain("country code");
    expect(sent).toHaveLength(0);
  });

  it("refuses a check it does not have", async () => {
    const res = await post({ check: "everything", phone: MINE, declaredConsent: true });
    expect(res.statusCode).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("stops at the rate limit", async () => {
    rateAllowed = false;
    const res = await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(res.statusCode).toBe(429);
    expect(sent).toHaveLength(0);
  });

  it("will not be read as a GET", async () => {
    const res = await handler({ httpMethod: "GET", headers: {}, body: "" });
    expect(res.statusCode).toBe(405);
    expect(sent).toHaveLength(0);
  });
});

describe("when WhatsApp itself refuses", () => {
  it("answers 200 with the refusal in words", async () => {
    /* A refusal is an answer, not a broken endpoint. A 502 here would be
       swallowed by the screen as "something went wrong" and lose the one
       sentence that says what to fix. */
    sendMessage.mockResolvedValue({ ok: false, reason: "That template is awaiting Meta approval." });
    const res = await post({ check: "plain", phone: MINE, declaredConsent: true });

    expect(res.statusCode).toBe(200);
    const body = parse(res);
    expect(body.ok).toBe(false);
    expect(body.stage).toBe("send");
    expect(body.error).toContain("awaiting Meta approval");
  });

  it("survives the sender throwing", async () => {
    sendMessage.mockRejectedValue(new Error("connect ETIMEDOUT"));
    const res = await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(res.statusCode).toBe(200);
    expect(parse(res).ok).toBe(false);
    expect(parse(res).error).toContain("ETIMEDOUT");
  });

  it("never returns a key", async () => {
    process.env.WA_SENDER_API_KEY = "sender-key-abcdef123456";
    const res = await post({ check: "plain", phone: MINE, declaredConsent: true });
    expect(res.body).not.toContain("abcdef123456");
    delete process.env.WA_SENDER_API_KEY;
  });
});
