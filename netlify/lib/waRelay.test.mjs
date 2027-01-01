import { describe, expect, it } from "vitest";
import {
  NO_KEY, RELAY_URL, relayConfigured, relaySend, templateBody, textBody,
} from "./waRelay.mjs";

const env = { WA_SENDER_API_KEY: "test-key" };

/** A fetch that answers once and records what it was asked. */
const answering = (status, payload) => {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return { status, json: async () => payload };
  };
  impl.calls = calls;
  return impl;
};

describe("reaching the relay", () => {
  it("posts to the Sender with the key in the header", async () => {
    const fetchImpl = answering(200, { wamid: "wamid.X" });
    const out = await relaySend({ to: "919810012345", text: "hi" }, { fetchImpl, env });

    expect(out).toEqual({ ok: true, wamid: "wamid.X" });
    expect(fetchImpl.calls[0].url).toBe(RELAY_URL);
    expect(fetchImpl.calls[0].init.headers["x-api-key"]).toBe("test-key");
    expect(JSON.parse(fetchImpl.calls[0].init.body)).toEqual({ to: "919810012345", text: "hi" });
  });

  it("refuses before sending when there is no key", async () => {
    const fetchImpl = answering(200, { wamid: "wamid.X" });
    const out = await relaySend({ to: "9198", text: "hi" }, { fetchImpl, env: {} });

    expect(out.ok).toBe(false);
    expect(out.error).toBe(NO_KEY);
    /* NOTHING LEFT THE BUILDING. A send attempted without a key is a
       request to the relay that can only be refused. */
    expect(fetchImpl.calls).toHaveLength(0);
  });

  it("never returns the key, whatever happens", async () => {
    for (const answer of [{ wamid: "w" }, { error: "nope" }]) {
      const out = await relaySend({ to: "9198" }, { fetchImpl: answering(200, answer), env });
      expect(JSON.stringify(out)).not.toContain("test-key");
    }
  });

  it("says so when the relay cannot be reached, and does not retry", async () => {
    let tries = 0;
    const fetchImpl = async () => { tries += 1; throw new Error("socket hang up"); };
    const out = await relaySend({ to: "9198" }, { fetchImpl, env });

    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/could not be reached/);
    expect(out.error).toMatch(/socket hang up/);
    /* A TIMEOUT MAY WELL HAVE SENT IT. Sending again is the customer's
       second copy, so one attempt only and a person decides. */
    expect(tries).toBe(1);
  });
});

describe("what counts as a failure", () => {
  it("treats a non-2xx as a failure", async () => {
    const out = await relaySend({}, { fetchImpl: answering(500, {}), env });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/refused that message \(500\)/);
  });

  it("treats an {error} as a failure even with a 200", async () => {
    const out = await relaySend({}, { fetchImpl: answering(200, { error: "template not approved" }), env });
    expect(out.ok).toBe(false);
    expect(out.error).toBe("template not approved");
  });

  it("treats a missing wamid as a failure even with a clean 200", async () => {
    /* WITHOUT A WAMID NOTHING CAN EVER REPORT BACK. The delivery webhook
       matches on it, so such a row would read "sent" forever — which
       looks exactly like success. */
    const out = await relaySend({}, { fetchImpl: answering(200, { ok: true }), env });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/did not accept/);
  });

  it("prefers the relay's own words to a status code", async () => {
    const out = await relaySend({}, { fetchImpl: answering(400, { error: "24-hour window closed" }), env });
    expect(out.error).toBe("24-hour window closed");
  });

  it("survives a body that is not JSON at all", async () => {
    const fetchImpl = async () => ({ status: 200, json: async () => { throw new Error("not json"); } });
    const out = await relaySend({}, { fetchImpl, env });
    expect(out.ok).toBe(false);
  });
});

describe("the bodies the relay accepts", () => {
  it("builds a plain template send", () => {
    expect(templateBody({
      to: "919810012345", templateName: "order_confirmed",
      values: ["Acme", "TZ/SO/001", "3 January"], source: "CRM order",
    })).toEqual({
      to: "919810012345",
      name: "Acme",
      template: "order_confirmed",
      language: "en",
      variables: ["Acme", "TZ/SO/001", "3 January"],
      source: "CRM order",
    });
  });

  it("adds a header only when there is a document", () => {
    /* Sending a header to a template that declares none is refused by
       Meta outright. */
    const plain = templateBody({ to: "9198", templateName: "t", values: ["A"], source: "s" });
    expect(plain).not.toHaveProperty("header");

    const withDoc = templateBody({
      to: "9198", templateName: "t", values: ["A"], source: "s",
      link: "https://crm.ttpldelhi.com/api/wa-doc?t=x", filename: "TZ-QT-001.pdf",
    });
    expect(withDoc.header).toEqual({
      link: "https://crm.ttpldelhi.com/api/wa-doc?t=x",
      filename: "TZ-QT-001.pdf",
    });
  });

  it("adds button variables only when there are some", () => {
    const plain = templateBody({ to: "9198", templateName: "t", values: ["A"], source: "s" });
    expect(plain).not.toHaveProperty("button_variables");

    const withButton = templateBody({
      to: "9198", templateName: "t", values: ["A"], source: "s",
      buttonVariables: { 0: "abc123" },
    });
    expect(withButton.button_variables).toEqual({ 0: "abc123" });

    /* An empty object is not a button. */
    expect(templateBody({
      to: "9198", templateName: "t", values: ["A"], source: "s", buttonVariables: {},
    })).not.toHaveProperty("button_variables");
  });

  it("always sends language en, never en_US or en_GB", () => {
    expect(templateBody({ to: "9198", templateName: "t", values: [], source: "s" }).language).toBe("en");
  });

  it("builds a free-text send", () => {
    expect(textBody({ to: "919810012345", text: "On its way.", source: "CRM reply" }))
      .toEqual({ to: "919810012345", text: "On its way.", source: "CRM reply" });
  });
});

describe("knowing whether it can send at all", () => {
  it("reads the key's presence without revealing it", () => {
    expect(relayConfigured({ WA_SENDER_API_KEY: "x" })).toBe(true);
    expect(relayConfigured({ WA_SENDER_API_KEY: "   " })).toBe(false);
    expect(relayConfigured({})).toBe(false);
  });
});
