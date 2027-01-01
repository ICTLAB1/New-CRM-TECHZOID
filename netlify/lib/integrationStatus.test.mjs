import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Whether WhatsApp is set up, answered honestly.
 *
 * Environment variables live on the server and no screen can see them, so
 * this endpoint is the only way an admin can tell a key that was never
 * picked up from a key that was never needed.
 *
 * It used to report only WHATSAPP_API_TOKEN and INTERAKT_API_KEY. Once
 * every send moved to the Sender relay those two stopped mattering, which
 * left this endpoint confidently wrong in both directions: a correctly
 * configured CRM read as not set up, and a CRM with both old keys and no
 * relay key read as ready to send.
 *
 * BOOLEANS ONLY. Never any part of a value — that rule is what makes it
 * safe to answer this question at all, and it is tested below.
 */

vi.mock("./auth.mjs", () => ({
  signedInUser: vi.fn(async () => ({ id: "user-1", email: "someone@example.com" })),
}));
vi.mock("./sandbox.mjs", () => ({ credentialsPresent: () => false }));

const { signedInUser } = await import("./auth.mjs");
const { handler } = await import("../functions/integration-status.mjs");

const KEYS = [
  "WA_SENDER_API_KEY", "JWT_SECRET", "CRM_PUBLIC_URL", "APP_URL", "URL",
  "WHATSAPP_API_TOKEN", "INTERAKT_API_KEY", "SMTP_HOST", "MS_CLIENT_ID",
];

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  signedInUser.mockResolvedValue({ id: "user-1", email: "someone@example.com" });
});

const ask = async () => {
  const res = await handler({ httpMethod: "GET", headers: {}, body: "" });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};

describe("the relay key, which is now the whole answer", () => {
  it("says no when it is not set", async () => {
    expect((await ask()).body.whatsappRelay).toBe(false);
  });

  it("says yes when it is", async () => {
    process.env.WA_SENDER_API_KEY = "a-real-looking-key";
    expect((await ask()).body.whatsappRelay).toBe(true);
  });

  it("does not count a key that is only spaces", async () => {
    /* A variable set to "" or " " in a deploy config is the commonest way
       to believe a key is set when nothing will send. */
    process.env.WA_SENDER_API_KEY = "   ";
    expect((await ask()).body.whatsappRelay).toBe(false);
  });

  it("IS NOT SATISFIED BY THE OLD KEYS", async () => {
    /* The bug this endpoint grew: both old transports configured, no
       relay key, and the screen saying WhatsApp was ready. */
    process.env.WHATSAPP_API_TOKEN = "old";
    process.env.INTERAKT_API_KEY = "older";
    const { body } = await ask();
    expect(body.whatsappRelay).toBe(false);
    expect(body.whatsappDirect).toBe(true);
    expect(body.whatsappTemplates).toBe(true);
  });
});

describe("the two that document headers need", () => {
  /* A quotation, proforma, receipt, tax invoice or company profile
     carries its PDF as a signed 48-hour link. Without both of these the
     send is refused before anything goes out — correctly, but invisibly,
     which is why it is reported here. */

  it("needs the signing secret", async () => {
    process.env.CRM_PUBLIC_URL = "https://crm.ttpldelhi.com";
    expect((await ask()).body.whatsappDocLinks).toBe(false);
  });

  it("needs somewhere to serve the link from", async () => {
    process.env.JWT_SECRET = "secret";
    expect((await ask()).body.whatsappDocLinks).toBe(false);
  });

  it("says yes with both", async () => {
    process.env.JWT_SECRET = "secret";
    process.env.CRM_PUBLIC_URL = "https://crm.ttpldelhi.com";
    expect((await ask()).body.whatsappDocLinks).toBe(true);
  });

  it("REFUSES A PLAIN HTTP ADDRESS", async () => {
    /* Meta fetches this link itself. Over http the customer's document
       crosses the open internet in the clear, and waDocLink.mjs refuses
       to mint one — so saying yes here would promise a send that then
       fails. */
    process.env.JWT_SECRET = "secret";
    process.env.CRM_PUBLIC_URL = "http://crm.ttpldelhi.com";
    expect((await ask()).body.whatsappDocLinks).toBe(false);
  });

  it("falls back to the other two address variables, in order", async () => {
    process.env.JWT_SECRET = "secret";
    process.env.APP_URL = "https://crm.ttpldelhi.com";
    expect((await ask()).body.whatsappDocLinks).toBe(true);

    delete process.env.APP_URL;
    process.env.URL = "https://crm.ttpldelhi.com";
    expect((await ask()).body.whatsappDocLinks).toBe(true);
  });
});

describe("what it will not say", () => {
  it("NEVER RETURNS ANY PART OF A VALUE", async () => {
    process.env.WA_SENDER_API_KEY = "sender-key-abcdef123456";
    process.env.JWT_SECRET = "jwt-secret-abcdef123456";
    process.env.CRM_PUBLIC_URL = "https://crm.ttpldelhi.com";
    process.env.WHATSAPP_API_TOKEN = "whapi-abcdef123456";
    process.env.INTERAKT_API_KEY = "interakt-abcdef123456";

    const raw = JSON.stringify((await ask()).body);
    for (const secret of [
      "sender-key-abcdef123456", "jwt-secret-abcdef123456",
      "whapi-abcdef123456", "interakt-abcdef123456", "abcdef123456",
    ]) expect(raw).not.toContain(secret);

    /* Every value it does return is a plain true or false. */
    for (const v of Object.values((await ask()).body)) expect(typeof v).toBe("boolean");
  });

  it("answers nobody who is not signed in", async () => {
    signedInUser.mockResolvedValue(null);
    process.env.WA_SENDER_API_KEY = "a-real-looking-key";
    const res = await ask();
    expect(res.status).toBe(403);
    expect(res.body.whatsappRelay).toBeUndefined();
  });
});
