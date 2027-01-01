import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  looksSendable, markRead, metaConfigured, sendMedia, sendTemplate, sendText, waNumber, whyRefused,
} from "./whatsappMeta.mjs";

/**
 * The transport — which is now the Sender relay, not Meta.
 *
 * ── WHAT CHANGED, AND WHY THESE TESTS LOOK DIFFERENT ─────────────────
 *
 * `sendTemplate` and `sendText` used to POST to graph.facebook.com. They
 * now post to the WhatsApp Sender, because the Sender logs every
 * outbound message into the admin's chat panel and a direct send appears
 * nowhere internally.
 *
 * So the request shape these tests guard is the relay's — { to, name,
 * template, language, variables } and { to, text } — not Meta's
 * components array. A wrong shape here is still a message that never
 * arrives with nothing on any screen to say so.
 *
 * WHAT STILL GOES TO META, and is still tested against a Graph-shaped
 * stand-in: uploadMedia, markRead and sendMedia. None of the first two
 * is a message at all; sendMedia is, and the note on it in
 * whatsappMeta.mjs says why it is the one exception.
 */

let calls = [];
/* The relay's answer. A wamid is what makes a send real: without one
   nothing can ever report back, so relaySend treats it as a failure. */
let relayReply = { status: 200, body: { wamid: "wamid.TEST" } };
/* Meta's answer, for the paths that still talk to Graph. */
let metaReply = { ok: true, body: { messages: [{ id: "wamid.TEST" }], contacts: [{ wa_id: "919810012345" }] } };

/** Stands in for the relay: records the call, answers `relayReply`. */
const fetchImpl = async (url, opts) => {
  calls.push({ url, opts, body: JSON.parse(opts.body) });
  return { status: relayReply.status, json: async () => relayReply.body };
};

/** Stands in for Meta, for what still goes there. */
const metaFetch = async (url, opts) => {
  calls.push({ url, opts, body: JSON.parse(opts.body) });
  return { ok: metaReply.ok, json: async () => metaReply.body };
};

const ENV = { ...process.env };

beforeEach(() => {
  calls = [];
  relayReply = { status: 200, body: { wamid: "wamid.TEST" } };
  metaReply = { ok: true, body: { messages: [{ id: "wamid.TEST" }], contacts: [{ wa_id: "919810012345" }] } };
  process.env.WA_SENDER_API_KEY = "relay-test-key";
  process.env.WHATSAPP_TOKEN = "EAAG-test-token";
  process.env.WHATSAPP_PHONE_NUMBER_ID = "123456789";
  process.env.WHATSAPP_WABA_ID = "987654321";
});

afterEach(() => {
  process.env = { ...ENV };
});

describe("the number, before anything is sent", () => {
  it("makes 91XXXXXXXXXX out of what people actually type", () => {
    for (const typed of ["9810012345", "09810012345", "+91 98100 12345", "91-9810012345", "+919810012345"]) {
      expect(waNumber(typed)).toBe("919810012345");
    }
  });

  it("leaves a number that already has another country code alone", () => {
    expect(waNumber("+971 50 123 4567")).toBe("971501234567");
  });

  it("knows what cannot be sent to", () => {
    expect(looksSendable("98100")).toBe(false);
    expect(looksSendable("")).toBe(false);
    expect(looksSendable("9810012345")).toBe(true);
  });

  it("refuses rather than posting a half-number", async () => {
    const out = await sendTemplate({ to: "98100", templateName: "quotation_sent", values: ["a"] }, { fetchImpl });
    expect(out.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("sending an approved template, through the relay", () => {
  it("posts to the Sender, not to Meta", async () => {
    /* THE WHOLE POINT. A message that goes straight to graph.facebook.com
       reaches the customer and appears in no internal log. */
    await sendTemplate({ to: "9810012345", templateName: "quotation_sent", values: ["a", "b", "c", "d"] }, { fetchImpl });
    expect(calls[0].url).toBe("https://wa.techzoidtechnologies.com/api/v1/send");
    expect(calls[0].url).not.toContain("graph.facebook.com");
    expect(calls[0].opts.headers["x-api-key"]).toBe("relay-test-key");
  });

  it("sends the blanks in the order they were given, as a flat array", async () => {
    await sendTemplate(
      { to: "9810012345", templateName: "payment_overdue_reminder", values: ["Acme", "INV/42", "1,18,000", "15 Nov 2026", "8"] },
      { fetchImpl },
    );
    const body = calls[0].body;
    expect(body.template).toBe("payment_overdue_reminder");
    expect(body.language).toBe("en");
    expect(body.variables).toEqual(["Acme", "INV/42", "1,18,000", "15 Nov 2026", "8"]);
  });

  it("names the contact by the first blank, which every template starts with", async () => {
    await sendTemplate({ to: "9810012345", templateName: "order_confirmed", values: ["Acme", "SO/1", "3 Jan"] }, { fetchImpl });
    expect(calls[0].body.name).toBe("Acme");
  });

  it("sends the number with its country code and nothing else", async () => {
    await sendTemplate({ to: "+91 98100 12345", templateName: "quotation_sent", values: ["a"] }, { fetchImpl });
    expect(calls[0].body.to).toBe("919810012345");
  });

  it("says what the message is, for the admin's chat panel", async () => {
    await sendTemplate(
      { to: "9810012345", templateName: "quotation_sent", values: ["a"], source: "CRM quotation" },
      { fetchImpl },
    );
    expect(calls[0].body.source).toBe("CRM quotation");
  });

  it("records the wamid as the message id callers already expect", async () => {
    /* `id` is what whatsapp_messages stores and what the delivery webhook
       matches on, so the shape does not change for any caller. */
    const out = await sendTemplate({ to: "9810012345", templateName: "quotation_sent", values: ["a"] }, { fetchImpl });
    expect(out).toMatchObject({ ok: true, id: "wamid.TEST", to: "919810012345" });
  });

  it("sends no header when there is no document", async () => {
    await sendTemplate({ to: "9810012345", templateName: "x", values: [] }, { fetchImpl });
    expect(calls[0].body).not.toHaveProperty("header");
  });

  it("sends a document header as a link", async () => {
    await sendTemplate({
      to: "9810012345", templateName: "quotation_sent", values: ["a"],
      document: { link: "https://crm.ttpldelhi.com/api/wa-doc?t=tok", filename: "TZ-QT-1.pdf" },
    }, { fetchImpl });
    expect(calls[0].body.header).toEqual({
      link: "https://crm.ttpldelhi.com/api/wa-doc?t=tok",
      filename: "TZ-QT-1.pdf",
    });
  });

  it("REFUSES a caller still holding a Meta media id, rather than dropping it", async () => {
    /* The relay has no way to be given an id. Sending anyway would put a
       message about a PDF that is not there in front of somebody being
       asked to pay. */
    const out = await sendTemplate({
      to: "9810012345", templateName: "quotation_sent", values: ["a"],
      document: { id: "media-123", filename: "q.pdf" },
    }, { fetchImpl });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/public link/i);
    expect(calls).toHaveLength(0);
  });

  it("carries dynamic button values when a template has them", async () => {
    await sendTemplate({
      to: "9810012345", templateName: "t", values: ["a"], buttonVariables: { 0: "abc" },
    }, { fetchImpl });
    expect(calls[0].body.button_variables).toEqual({ 0: "abc" });
  });
});

describe("free text, which only works inside the window", () => {
  it("posts a text message to the relay", async () => {
    await sendText({ to: "9810012345", body: "Thanks, sending that across now." }, { fetchImpl });
    expect(calls[0].url).toBe("https://wa.techzoidtechnologies.com/api/v1/send");
    expect(calls[0].body).toMatchObject({ to: "919810012345", text: "Thanks, sending that across now." });
    expect(calls[0].body).not.toHaveProperty("template");
  });

  it("refuses an empty one and an enormous one", async () => {
    expect((await sendText({ to: "9810012345", body: "   " }, { fetchImpl })).ok).toBe(false);
    expect((await sendText({ to: "9810012345", body: "x".repeat(5000) }, { fetchImpl })).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("hands back the relay's own words when it refuses", async () => {
    relayReply = { status: 400, body: { error: "The 24-hour window for this contact has closed." } };
    const out = await sendText({ to: "9810012345", body: "hello" }, { fetchImpl });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/24-hour window/);
  });

  it("treats a 200 with no wamid as a failure", async () => {
    relayReply = { status: 200, body: { ok: true } };
    expect((await sendText({ to: "9810012345", body: "hi" }, { fetchImpl })).ok).toBe(false);
  });
});

describe("the relay key", () => {
  it("refuses to send when it is not set, without reaching the network", async () => {
    delete process.env.WA_SENDER_API_KEY;
    const out = await sendTemplate({ to: "9810012345", templateName: "t", values: ["a"] }, { fetchImpl });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/WA_SENDER_API_KEY/);
    expect(calls).toHaveLength(0);
  });

  it("NEVER puts the key anywhere but its own header", async () => {
    /* A key that reaches a log line, an error message or a request body
       is a key somebody can read later. */
    await sendTemplate({ to: "9810012345", templateName: "t", values: ["a"] }, { fetchImpl });
    expect(calls[0].opts.body).not.toContain("relay-test-key");
    expect(calls[0].url).not.toContain("relay-test-key");

    relayReply = { status: 401, body: { error: "bad key" } };
    const out = await sendTemplate({ to: "9810012345", templateName: "t", values: ["a"] }, { fetchImpl });
    expect(JSON.stringify(out)).not.toContain("relay-test-key");
  });
});

describe("what still goes straight to Meta", () => {
  it("marks a customer's message read", async () => {
    await markRead({ messageId: "wamid.IN" }, { fetchImpl: metaFetch });
    expect(calls[0].url).toContain("graph.facebook.com");
    expect(calls[0].body).toMatchObject({ status: "read", message_id: "wamid.IN" });
  });

  it("sends an attached file, the one customer-facing send still direct", async () => {
    /* Deliberate and written down: the relay's free-text shape carries no
       file. See the note on sendMedia in whatsappMeta.mjs. */
    await sendMedia({ to: "9810012345", kind: "document", mediaId: "m-1", filename: "q.pdf" }, { fetchImpl: metaFetch });
    expect(calls[0].url).toContain("graph.facebook.com");
    expect(calls[0].body).toMatchObject({ type: "document" });
  });

  it("still knows whether Meta is set up, for the uploads that need it", () => {
    expect(metaConfigured()).toBe(true);
    delete process.env.WHATSAPP_TOKEN;
    expect(metaConfigured()).toBe(false);
  });

  it("says who can fix it, without printing the token", async () => {
    delete process.env.WHATSAPP_TOKEN;
    const out = await sendMedia({ to: "9810012345", kind: "document", mediaId: "m-1" }, { fetchImpl: metaFetch });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/Ask an admin/);
    expect(calls).toHaveLength(0);
  });
});

describe("turning Meta's codes into something a person can act on", () => {
  /* whyRefused is still the mapping for everything that reaches Graph —
     the uploads and sendMedia. Tested directly now that a template send
     no longer passes through it. */
  const why = (code, message, status = 400) =>
    whyRefused(status, code, { error: { code, message } });

  it("names the token when the token is the problem", () => {
    const out = why(190, "Error validating access token");
    expect(out).toContain("WHATSAPP_TOKEN");
    expect(out).toMatch(/expires after 24 hours/);
  });

  it("points at the templates when the template is the problem", () => {
    expect(why(132001, "Template name does not exist in the translation")).toMatch(/Settings → WhatsApp/);
  });

  it("says plainly that a number is not on WhatsApp", () => {
    expect(why(131026, "Message undeliverable")).toMatch(/not on WhatsApp/);
  });

  it("explains a rate limit as temporary", () => {
    expect(why(131056, "Too many messages")).toMatch(/rate-limiting/);
  });

  it("explains the test list rather than repeating Meta's wording", () => {
    const out = why(131030, "Recipient phone number not in allowed list");
    expect(out).toContain("test list");
    expect(out).toContain("API Setup");
  });

  it("says the same when Meta sends the words without the code", () => {
    expect(why(0, "This number is not in allowed list for this app")).toContain("test list");
  });
});

/* A TEMPLATE WAITING ON META IS NOT A FAULT TO GO AND FIX. Three of
   these were submitted on 25 Dec 2026 and receipt_voucher_sent was
   edited to add its PDF header, so this is the state the screens will
   actually meet first. */
describe("a template Meta has not approved yet", () => {
  const refuse = (error, code = 132000) =>
    whyRefused(400, code, { error: { message: error, code } });

  it("says to wait, rather than sending somebody to Settings", () => {
    for (const wording of [
      "Template is not approved",
      "(#132000) Template is pending approval",
      "The template is in review",
      "template approval is still required",
    ]) {
      const out = refuse(wording);
      expect(out, wording).toContain("Awaiting Meta approval");
      expect(out, wording).not.toContain("Settings");
    }
  });

  it("still sends a genuinely missing template to Settings", () => {
    const out = refuse("(#132001) Template name does not exist in the translation", 132001);
    expect(out).toContain("Settings");
    expect(out).not.toContain("Awaiting Meta approval");
  });
});
