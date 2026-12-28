import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The assistant panel, checked at its source.
 *
 * The repo's convention for a screen that is never mounted in tests: read
 * the component and assert on what it says. These are not style checks —
 * each one is a promise made to the person whose mail this reads, and the
 * kind of promise a later edit removes without noticing.
 */

const panel = readFileSync(new URL("./AssistantPanel.tsx", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("./DashboardScreen.tsx", import.meta.url), "utf8");
const data = readFileSync(new URL("../../data/assistant.ts", import.meta.url), "utf8");

describe("where it sits", () => {
  it("is on the home page", () => {
    expect(dashboard).toContain("AssistantPanel");
    expect(dashboard).toMatch(/import \{ AssistantPanel \}/);
  });

  /* The tiles say how the company is doing; this says what this person
     has to do today. On the screen opened first thing, the second is the
     more useful. */
  it("sits above the figures", () => {
    expect(dashboard.indexOf("<AssistantPanel")).toBeLessThan(dashboard.indexOf("<SummaryBar"));
  });
});

describe("what it promises the person", () => {
  /* These rows are sentences drawn from somebody's private
     correspondence. The table's policy names the signed-in user and has
     no role exception; the screen says so out loud. */
  it("says plainly that nobody else can see it", () => {
    expect(panel).toMatch(/Only you can see this/);
  });

  /* Somebody reading a list a machine wrote about their own work is owed
     the line it read it from, without having to ask for it. */
  it("always shows why a task is there", () => {
    expect(panel).toContain("t.reason");
    expect(panel).toContain("assistant-reason");
  });

  /* Different from Done, and the only feedback this thing gets about
     being wrong. */
  it("lets somebody say it was never a task", () => {
    expect(panel).toContain("dismissTask");
    expect(panel).toMatch(/Not a task/);
  });

  it("lets somebody tick one off", () => {
    expect(panel).toContain("markTaskDone");
  });
});

describe("what it does when things are not working", () => {
  /* Nothing has gone wrong — a step has not been taken — so it reads as
     an invitation, with the button that takes them there. */
  it("offers to connect the mailbox rather than reporting an error", () => {
    expect(panel).toContain("needsMailbox");
    expect(panel).toMatch(/Connect mailbox/);
  });

  it("has something to say when nothing is owed", () => {
    expect(panel).toMatch(/Nothing is waiting on you/);
  });

  /* A failed re-read means the list may be stale, not that it is wrong,
     so the stored rows stay on screen underneath the message. */
  it("keeps showing the list when a refresh fails", () => {
    const errorBlock = panel.slice(panel.indexOf("assistant-error") - 400);
    expect(errorBlock).toContain("answer.error");
    expect(panel.indexOf("assistant-list")).toBeLessThan(panel.indexOf("assistant-error"));
  });

  /* Offline, a dead function, a body that is not JSON: all of them end
     as an empty list and a sentence, never as a throw inside a render
     that would take the whole home page down. */
  it("never lets a failure escape the data layer", () => {
    expect(data).toMatch(/catch \(err\)/);
    expect(data).toMatch(/tasks: \[\]/);
  });

  it("does not set state after the panel has gone", () => {
    expect(panel).toContain("gone.current");
  });
});

describe("what it costs", () => {
  /* Paint from the stored rows, re-read behind it. Waiting for the model
     before drawing anything would put a spinner at the top of the home
     page every morning for a list that is usually unchanged. */
  it("shows the stored list before asking for a fresh one", () => {
    expect(panel.indexOf("listAssistantTasks")).toBeLessThan(panel.indexOf("refreshAssistantTasks"));
  });

  it("asks again while the screen is open, not continuously", () => {
    expect(panel).toContain("POLL_MS");
    const ms = /const POLL_MS = ([^;]+);/.exec(panel)?.[1] ?? "";
    // eslint-disable-next-line no-eval
    expect(eval(ms)).toBeGreaterThanOrEqual(60_000);
  });

  it("stops polling when the panel goes away", () => {
    expect(panel).toContain("clearInterval");
  });
});

describe("what the browser never asks for", () => {
  /* Whose list it is comes from the verified token on the server. A user
     id in the request body would be a parameter somebody could change. */
  it("never names a user in a request", () => {
    expect(data).not.toMatch(/userId|user_id:/);
  });

  /* `line_costs` is admin-only by policy. Nothing on this path reads a
     cost, and this is the browser end of that promise.

     Comments are stripped first, the same way design-rules.test.ts does
     it: prose explaining why a thing is absent must not trip the rule
     that keeps it absent. */
  it("never asks for a cost or a margin", () => {
    const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "").toLowerCase();
    for (const word of ["cost", "margin", "profit"]) {
      expect(code(data), `the data layer mentions ${word}`).not.toContain(word);
      expect(code(panel), `the panel mentions ${word}`).not.toContain(word);
    }
  });
});

/* ────────────────────────────────────────────────────────────────────
   WHAT "NOTHING IS WAITING ON YOU" WAS HIDING.

   Reported as "this not working", with a screenshot of the panel saying
   nothing was waiting. It was not an error and the mailbox was
   connected — but the same sentence was printed whether it had read
   forty emails or none at all, so there was no way to tell a working
   assistant from one that never got any mail to read. The next thing to
   check is completely different in each case.
   ──────────────────────────────────────────────────────────────────── */
describe("the empty state says what it did", () => {
  const src = readFileSync(
    new URL("./AssistantPanel.tsx", import.meta.url), "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

  it("distinguishes having read something from having read nothing", () => {
    expect(src).toMatch(/answer\?\.read\s*\n?\s*\?/);
  });

  it("names the number it read, rather than only that it looked", () => {
    expect(src).toMatch(/\$\{answer\.read\}/);
  });

  it("says plainly when there was no new mail", () => {
    expect(src).toMatch(/No new email to read/);
  });

  /* The count has to survive the trip: the endpoint counts the messages,
     and a panel reading a field the server never sends would quietly
     show the "read nothing" sentence forever. */
  it("reads a field the endpoint actually returns", () => {
    const fn = readFileSync(
      new URL("../../../netlify/functions/assistant-tasks.mjs", import.meta.url), "utf8",
    );
    expect(fn).toMatch(/read: result\.read/);
    expect(fn).toMatch(/read: mail\.messages\.length/);
    expect(fn).toMatch(/read: 0/);
  });
});
