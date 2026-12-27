import { describe, expect, it } from "vitest";
import { TASKS_TOOL, askForTasks, readerFailure } from "./assistant.mjs";

const ok = (content) => ({
  ok: true,
  json: async () => ({ content }),
});
const refused = (status, type) => ({
  ok: false,
  status,
  json: async () => ({ error: { type } }),
});

const call = (input) => [{ type: "tool_use", name: TASKS_TOOL.name, input }];

describe("asking the assistant", () => {
  it("returns what the tool call carried", async () => {
    const got = await askForTasks({
      system: "s", prompt: "p", apiKey: "sk-test",
      fetchImpl: async () => ok(call({ tasks: [{ title: "Send the quotation", urgency: "today" }] })),
    });
    expect(got.ok).toBe(true);
    expect(got.raw.tasks).toHaveLength(1);
  });

  it("sends the key in the header and never in the body", async () => {
    let seen = null;
    await askForTasks({
      system: "s", prompt: "p", apiKey: "sk-secret-value",
      fetchImpl: async (_url, init) => { seen = init; return ok(call({ tasks: [] })); },
    });
    expect(seen.headers["x-api-key"]).toBe("sk-secret-value");
    expect(seen.body).not.toContain("sk-secret-value");
  });

  it("asks for the tool rather than hoping for JSON", async () => {
    let body = null;
    await askForTasks({
      system: "s", prompt: "p", apiKey: "k",
      fetchImpl: async (_u, init) => { body = JSON.parse(init.body); return ok(call({ tasks: [] })); },
    });
    expect(body.tool_choice).toEqual({ type: "tool", name: "record_pending_work" });
  });

  /* A quiet mailbox genuinely has nothing in it. Treating prose as a
     failure puts a red banner on a morning when nothing was owed. */
  it("treats an answer with no tool call as nothing to report", async () => {
    const got = await askForTasks({
      system: "s", prompt: "p", apiKey: "k",
      fetchImpl: async () => ok([{ type: "text", text: "Nothing seems outstanding." }]),
    });
    expect(got.ok).toBe(true);
    expect(got.raw.tasks).toEqual([]);
  });

  it("says plainly when there is no key, without calling out", async () => {
    let called = false;
    const got = await askForTasks({
      system: "s", prompt: "p", apiKey: "",
      fetchImpl: async () => { called = true; return ok(call({ tasks: [] })); },
    });
    expect(called).toBe(false);
    expect(got.ok).toBe(false);
    expect(got.message).toContain("ANTHROPIC_API_KEY");
  });

  it("does not throw when the network is gone", async () => {
    const got = await askForTasks({
      system: "s", prompt: "p", apiKey: "k",
      fetchImpl: async () => { throw new Error("getaddrinfo ENOTFOUND"); },
    });
    expect(got.ok).toBe(false);
    expect(got.retryable).toBe(true);
  });

  it("does not throw when the reply is not JSON", async () => {
    const got = await askForTasks({
      system: "s", prompt: "p", apiKey: "k",
      fetchImpl: async () => ({ ok: true, json: async () => { throw new Error("not json"); } }),
    });
    expect(got.ok).toBe(true);
    expect(got.raw.tasks).toEqual([]);
  });

  it("passes a refusal through with its reason", async () => {
    const got = await askForTasks({
      system: "s", prompt: "p", apiKey: "k",
      fetchImpl: async () => refused(401, "authentication_error"),
    });
    expect(got.ok).toBe(false);
    expect(got.retryable).toBe(false);
    expect(got.message).toContain("ANTHROPIC_API_KEY");
  });
});

describe("what a refusal is called", () => {
  /* THE DISTINCTION THAT MATTERS. A bad key is not fixed by waiting, and
     telling somebody to try again has them retry it all morning. */
  it("says a rejected key will not come right on its own", () => {
    expect(readerFailure(401).retryable).toBe(false);
    expect(readerFailure(403).retryable).toBe(false);
  });

  it("says a busy or rate-limited service is worth retrying", () => {
    expect(readerFailure(429).retryable).toBe(true);
    expect(readerFailure(529).retryable).toBe(true);
    expect(readerFailure(500).retryable).toBe(true);
    expect(readerFailure(503).retryable).toBe(true);
  });

  it("names the key and where to set it, not just that something failed", () => {
    expect(readerFailure(401).message).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("never puts a key value in a message", () => {
    for (const s of [401, 429, 500, 400]) {
      expect(readerFailure(s).message).not.toMatch(/sk-/);
    }
  });
});

describe("the shape the model is held to", () => {
  it("requires a title and an urgency on every task", () => {
    expect(TASKS_TOOL.input_schema.properties.tasks.items.required).toEqual(["title", "urgency"]);
  });

  /* The ids are the model's most likely invention, so they stay optional:
     a task with no link is useful, one linked to the wrong customer is
     not, and requiring them pushes it to make something up. */
  it("leaves the ids optional", () => {
    const req = TASKS_TOOL.input_schema.properties.tasks.items.required;
    expect(req).not.toContain("customerId");
    expect(req).not.toContain("docId");
  });

  it("pins the urgencies to the ones the reader accepts", () => {
    expect(TASKS_TOOL.input_schema.properties.tasks.items.properties.urgency.enum)
      .toEqual(["overdue", "today", "normal", "whenever"]);
  });
});
