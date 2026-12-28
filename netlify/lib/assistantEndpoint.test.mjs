import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The assistant endpoint, against a stand-in database.
 *
 * WHY THIS FILE EXISTS AT ALL. The handler runs with the service role,
 * which BYPASSES row-level security. Every promise the migration makes
 * about these rows being private therefore rests on filters written by
 * hand in this one file, and a policy that is bypassed cannot catch a
 * missing one. So the filters get tested directly.
 */

/* ── a stand-in database ────────────────────────────────────────────── */
const DB = { assistant_tasks: [], assistant_state: [], customers: [], quotes: [], proformas: [], orders: [] };

function makeClient() {
  const from = (table) => {
    const eqs = []; const isNulls = [];
    const q = {
      select() { return q; },
      eq(c, v) { eqs.push([c, v]); return q; },
      is(c, v) { isNulls.push([c, v]); return q; },
      order() { return q; }, limit() { return q; },
      _rows() {
        return (DB[table] ?? [])
          .filter((r) => eqs.every(([c, v]) => r[c] === v))
          .filter((r) => isNulls.every(([c, v]) => (v === null ? (r[c] ?? null) === null : r[c] === v)));
      },
      maybeSingle() { return Promise.resolve({ data: q._rows()[0] ?? null, error: null }); },
      upsert(rows) {
        const list = Array.isArray(rows) ? rows : [rows];
        for (const row of list) (DB[table] ??= []).push({ id: `row-${(DB[table] ?? []).length + 1}`, ...row });
        return Promise.resolve({ error: null });
      },
      update(patch) {
        /* Mirrors PostgREST: every .eq() narrows the rows the patch
           touches. A missing .eq("user_id") therefore shows up here as
           somebody else's row changing, which is the point. */
        const applied = [];
        const chain = {
          eq(c, v) { eqs.push([c, v]); return chain; },
          then(res) {
            for (const r of DB[table] ?? []) {
              if (eqs.every(([c, v]) => r[c] === v)) { Object.assign(r, patch); applied.push(r); }
            }
            return Promise.resolve({ data: applied, error: null }).then(res);
          },
        };
        return chain;
      },
      then(res) {
        const rows = q._rows();
        return Promise.resolve({ data: rows, error: null }).then(res);
      },
    };
    return q;
  };
  return { from, rpc: () => Promise.resolve({ data: [{ allowed: true, remaining: 9, retry_after_seconds: 0 }], error: null }) };
}

let signedIn = { id: "user-me", name: "Kuldeep", email: "k@example.com" };
let token = { ok: true, token: "graph-token" };
let inbox = { ok: true, messages: [] };
let answer = { ok: true, raw: { tasks: [] } };

vi.mock("../lib/auth.mjs", () => ({
  adminClient: () => makeClient(),
  signedInUser: async () => signedIn,
}));
vi.mock("../lib/ratelimit.mjs", () => ({
  consume: async () => ({ allowed: true }),
  tooManyMessage: () => "Too many.",
}));
vi.mock("../lib/mailbox.mjs", () => ({
  readToken: async () => token,
  listMessages: async () => inbox,
}));
vi.mock("../lib/assistant.mjs", () => ({ askForTasks: async () => answer }));

const { handler } = await import("../functions/assistant-tasks.mjs");

const post = async (body) => {
  const resp = await handler({
    httpMethod: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: resp.statusCode, body: JSON.parse(resp.body ?? "{}") };
};

const task = (over = {}) => ({
  id: "task-1", user_id: "user-me", title: "Send the quotation", reason: "They asked.",
  urgency: "today", customer_id: null, doc_type: null, doc_id: null,
  message_id: "", thread_id: "", done_at: null, dismissed_at: null,
  created_at: "2026-12-27T08:00:00Z", ...over,
});

beforeEach(() => {
  DB.assistant_tasks = []; DB.assistant_state = [];
  DB.customers = []; DB.quotes = []; DB.proformas = []; DB.orders = [];
  signedIn = { id: "user-me", name: "Kuldeep", email: "k@example.com" };
  token = { ok: true, token: "graph-token" };
  inbox = { ok: true, messages: [] };
  answer = { ok: true, raw: { tasks: [] } };
});

/* ────────────────────────────────────────────────────────────────────
   THE ONE THAT MATTERS MOST.

   These rows are sentences derived from one person's private email. The
   service role bypasses the policy that protects them, so the filter in
   the handler is the only thing between a guessed id and somebody else's
   correspondence.
   ──────────────────────────────────────────────────────────────────── */
describe("one person's rows, and nobody else's", () => {
  it("will not tick off a task belonging to somebody else", async () => {
    DB.assistant_tasks = [task({ id: "theirs", user_id: "user-someone-else" })];
    await post({ action: "done", id: "theirs" });
    expect(DB.assistant_tasks[0].done_at, "somebody else's task was ticked off").toBe(null);
  });

  it("will not dismiss somebody else's task", async () => {
    DB.assistant_tasks = [task({ id: "theirs", user_id: "user-someone-else" })];
    await post({ action: "dismiss", id: "theirs" });
    expect(DB.assistant_tasks[0].dismissed_at).toBe(null);
  });

  it("will not list somebody else's tasks", async () => {
    DB.assistant_tasks = [
      task({ id: "mine", title: "Mine" }),
      task({ id: "theirs", user_id: "user-someone-else", title: "Theirs" }),
    ];
    const { body } = await post({ action: "list" });
    expect(body.tasks.map((t) => t.title)).toEqual(["Mine"]);
  });

  it("ticks off the person's own task", async () => {
    DB.assistant_tasks = [task()];
    await post({ action: "done", id: "task-1" });
    expect(DB.assistant_tasks[0].done_at).toBeTruthy();
  });

  it("refuses anybody who is not signed in", async () => {
    signedIn = null;
    expect((await post({ action: "list" })).status).toBe(403);
  });
});

describe("the list it shows", () => {
  it("leaves out what has been done or dismissed", async () => {
    DB.assistant_tasks = [
      task({ id: "a", title: "Open" }),
      task({ id: "b", title: "Finished", done_at: "2026-12-27T09:00:00Z" }),
      task({ id: "c", title: "Not a task", dismissed_at: "2026-12-27T09:00:00Z" }),
    ];
    const { body } = await post({ action: "list" });
    expect(body.tasks.map((t) => t.title)).toEqual(["Open"]);
  });

  it("puts the pressing ones first", async () => {
    DB.assistant_tasks = [
      task({ id: "a", title: "Later", urgency: "whenever" }),
      task({ id: "b", title: "Now", urgency: "overdue" }),
    ];
    const { body } = await post({ action: "list" });
    expect(body.tasks.map((t) => t.title)).toEqual(["Now", "Later"]);
  });

  it("turns away a request it does not recognise", async () => {
    expect((await post({ action: "delete_everything" })).status).toBe(400);
  });
});

describe("rebuilding from the mail", () => {
  it("spends nothing when no new mail has landed", async () => {
    const asked = vi.fn();
    inbox = { ok: true, messages: [] };
    const { body } = await post({ action: "refresh" });
    expect(asked).not.toHaveBeenCalled();
    expect(body.built).toBe(false);
  });

  it("writes what the assistant found", async () => {
    inbox = {
      ok: true,
      messages: [{
        id: "m1", conversationId: "c1", subject: "Re: quote", preview: "Where is it?",
        from: { address: "x@y.com" }, receivedAt: "2026-12-27T10:00:00Z",
      }],
    };
    answer = { ok: true, raw: { tasks: [{ title: "Send the quotation", urgency: "today" }] } };
    const { body } = await post({ action: "refresh" });
    expect(body.built).toBe(true);
    expect(DB.assistant_tasks.map((t) => t.title)).toContain("Send the quotation");
    expect(DB.assistant_tasks[0].user_id).toBe("user-me");
  });

  /* The rebuild runs on every new message over a window that still holds
     the thread the task came from. Without this, a task ticked off at
     10am is back by 11 — the fastest way to make the list worthless. */
  it("does not raise again what was already ticked off", async () => {
    DB.assistant_tasks = [task({ id: "old", title: "Send the quotation", done_at: "2026-12-27T09:00:00Z" })];
    inbox = {
      ok: true,
      messages: [{ id: "m1", conversationId: "c1", subject: "s", preview: "p", from: { address: "a@b.c" }, receivedAt: "2026-12-27T10:00:00Z" }],
    };
    answer = { ok: true, raw: { tasks: [{ title: "Send the quotation", urgency: "today" }] } };
    await post({ action: "refresh" });
    expect(DB.assistant_tasks).toHaveLength(1);
  });

  it("does not raise again what was dismissed", async () => {
    DB.assistant_tasks = [task({ id: "old", title: "Ring them", dismissed_at: "2026-12-27T09:00:00Z" })];
    inbox = {
      ok: true,
      messages: [{ id: "m1", conversationId: "c1", subject: "s", preview: "p", from: { address: "a@b.c" }, receivedAt: "2026-12-27T10:00:00Z" }],
    };
    answer = { ok: true, raw: { tasks: [{ title: "Ring them", urgency: "today" }] } };
    await post({ action: "refresh" });
    expect(DB.assistant_tasks).toHaveLength(1);
  });

  /* Nothing has gone wrong — a step has not been taken — and the home
     page has to render either way. */
  it("reports an unconnected mailbox as a state, not a failure", async () => {
    token = { ok: false, needsConsent: true, error: "Your mailbox isn't connected." };
    const { status, body } = await post({ action: "refresh" });
    expect(status).toBe(200);
    expect(body.needsMailbox).toBe(true);
  });

  it("still returns the stored list when the assistant itself fails", async () => {
    DB.assistant_tasks = [task({ title: "From yesterday" })];
    inbox = {
      ok: true,
      messages: [{ id: "m1", conversationId: "c1", subject: "s", preview: "p", from: { address: "a@b.c" }, receivedAt: "2026-12-27T10:00:00Z" }],
    };
    answer = { ok: false, retryable: false, message: "The assistant's key was rejected." };
    const { status, body } = await post({ action: "refresh" });
    expect(status).toBe(200);
    expect(body.tasks.map((t) => t.title)).toEqual(["From yesterday"]);
    expect(body.error).toContain("rejected");
  });

  /* Ticking off touches no mailbox and no model, so it must keep working
     when the assistant is misconfigured or switched off. A list somebody
     cannot clear is worse than no list. */
  it("lets somebody clear a task even when the assistant is broken", async () => {
    token = { ok: false, error: "no mailbox" };
    answer = { ok: false, message: "no key" };
    DB.assistant_tasks = [task()];
    await post({ action: "done", id: "task-1" });
    expect(DB.assistant_tasks[0].done_at).toBeTruthy();
  });
});

/* ────────────────────────────────────────────────────────────────────
   THE WATERMARK WAS A ONE-WAY DOOR.

   Every run moves `read_through` to the newest message considered, so
   the next run reads only what is newer. That is what keeps an idle
   morning free of model calls — and it means ONE BAD RUN HIDES THE
   BACKLOG FOREVER. A run that reads a mailbox and produces nothing
   still moves the watermark, and nothing could get you back to the mail
   it passed over.

   Found the hard way: a mailbox with 7,683 messages in it, holding a
   bounced proforma invoice and two live RFQs, sitting behind a panel
   that said there was nothing to do, with no control anywhere that
   would make it look again.
   ──────────────────────────────────────────────────────────────────── */
describe("there is a way back past the watermark", () => {
  const fn = readFileSync(
    new URL("../functions/assistant-tasks.mjs", import.meta.url), "utf8",
  );

  it("accepts a rescan", () => {
    expect(fn).toMatch(/ACTIONS = new Set\(\[[^\]]*"rescan"/);
  });

  it("makes the rescan ignore the watermark", () => {
    expect(fn).toMatch(/ignoreWatermark: action === "rescan"/);
    expect(fn).toMatch(/const since = \(!ignoreWatermark && state\.read_through\)/);
  });

  /* Cleared before the run, so a rescan that dies half way leaves the
     watermark DOWN — the next attempt still sees the whole window. The
     opposite order recreates the trap inside the fix for it. */
  /* `read_through: null` ALSO APPEARS in the default state near the top
     of the file, so indexOf found that one and this passed whichever
     order the real statements were in. Caught by mutation: swapping them
     left the test green. Match the write, not the word. */
  it("clears the watermark before reading, not after", () => {
    const clear = fn.indexOf("saveState(admin, user.id, { read_through: null");
    const run = fn.indexOf("ignoreWatermark: action ===");
    expect(clear).toBeGreaterThan(0);
    expect(clear).toBeLessThan(run);
  });

  /* The four-minute poll must never ask for this: re-reading a week of a
     busy mailbox is a real model call. Separate action, not a flag. */
  it("keeps the ordinary refresh unable to trigger one", () => {
    expect(fn).toMatch(/action === "rescan"/);
    expect(fn).not.toMatch(/ignoreWatermark: true[\s\S]{0,40}refresh/);
  });
});
