import { describe, expect, it } from "vitest";
import { readTask, readTasks, sortTasks, unfinished } from "./assistantTasks.mjs";

const known = {
  customerIds: new Set(["cust-1", "cust-2"]),
  docIds: new Set(["q-1", "pf-9"]),
};

const task = (over = {}) => ({
  title: "Send Al Noor the revised quotation",
  reason: "They asked for 15 licences instead of 25 on Tuesday.",
  urgency: "today",
  customerId: "cust-1",
  docType: "quote",
  docId: "q-1",
  messageId: "AAMk-123",
  threadId: "T-99",
  ...over,
});

describe("reading one task the model proposed", () => {
  it("takes a well-formed one whole", () => {
    const t = readTask(task(), known);
    expect(t?.title).toBe("Send Al Noor the revised quotation");
    expect(t?.urgency).toBe("today");
    expect(t?.customerId).toBe("cust-1");
    expect(t?.docType).toBe("quote");
    expect(t?.docId).toBe("q-1");
  });

  it("refuses anything with no title", () => {
    expect(readTask(task({ title: "" }), known)).toBe(null);
    expect(readTask(task({ title: "   " }), known)).toBe(null);
    expect(readTask(task({ title: 42 }), known)).toBe(null);
    expect(readTask(null, known)).toBe(null);
    expect(readTask("a string", known)).toBe(null);
  });

  /* The assistant was asked to decide; a question hands the decision back
     and reads as the thing not having done its job. */
  it("refuses a title that is a question", () => {
    expect(readTask(task({ title: "Should I follow up with Al Noor?" }), known)).toBe(null);
  });

  it("tidies the whitespace a model leaves in", () => {
    const t = readTask(task({ title: "  Send   the\n  quotation  " }), known);
    expect(t?.title).toBe("Send the quotation");
  });

  it("falls back to normal for an urgency it does not know", () => {
    expect(readTask(task({ urgency: "URGENT!" }), known)?.urgency).toBe("normal");
    expect(readTask(task({ urgency: undefined }), known)?.urgency).toBe("normal");
  });

  /* THE INVENTED-IDENTIFIER CASE. This is the one that reaches a customer:
     a row pointing at a record that does not exist opens a blank screen,
     or opens whatever record takes that id later. */
  it("drops a customer the CRM has never heard of", () => {
    expect(readTask(task({ customerId: "cust-does-not-exist" }), known)?.customerId).toBe(null);
    expect(readTask(task({ customerId: "" }), known)?.customerId).toBe(null);
  });

  it("keeps the task when only the customer was invented", () => {
    const t = readTask(task({ customerId: "nope" }), known);
    expect(t).not.toBe(null);
    expect(t?.title).toBeTruthy();
  });

  it("drops a document the CRM has never heard of", () => {
    const t = readTask(task({ docId: "q-999" }), known);
    expect(t?.docId).toBe(null);
    expect(t?.docType).toBe(null);
  });

  /* A type with no id links nowhere; an id with no type does not say which
     of the three tables to look in. Either alone is not a link. */
  it("refuses half a document link", () => {
    expect(readTask(task({ docId: "" }), known)?.docType).toBe(null);
    expect(readTask(task({ docType: "" }), known)?.docId).toBe(null);
    expect(readTask(task({ docType: "receipt" }), known)?.docId).toBe(null);
  });

  it("caps a title a model would not stop writing", () => {
    const t = readTask(task({ title: "x".repeat(900) }), known);
    expect(t.title.length).toBeLessThanOrEqual(300);
  });
});

describe("reading the whole reply", () => {
  it("accepts a bare array", () => {
    expect(readTasks([task(), task({ title: "Chase the PO" })], known)).toHaveLength(2);
  });

  it("accepts the object wrapper a model often returns", () => {
    expect(readTasks({ tasks: [task()] }, known)).toHaveLength(1);
  });

  it("returns nothing rather than throwing on rubbish", () => {
    expect(readTasks(null, known)).toEqual([]);
    expect(readTasks("sorry, I can't help with that", known)).toEqual([]);
    expect(readTasks({ answer: "no tasks" }, known)).toEqual([]);
  });

  /* A long thread quotes the same ask in three replies. */
  it("says the same thing once", () => {
    const got = readTasks([task(), task({ reason: "different wording" }), task()], known);
    expect(got).toHaveLength(1);
  });

  it("ignores case when deciding two are the same", () => {
    const got = readTasks([task(), task({ title: "SEND AL NOOR THE REVISED QUOTATION" })], known);
    expect(got).toHaveLength(1);
  });

  it("keeps the good ones when some are malformed", () => {
    const got = readTasks([task(), null, { title: "" }, task({ title: "Chase the PO" })], known);
    expect(got.map((t) => t.title)).toEqual([
      "Send Al Noor the revised quotation", "Chase the PO",
    ]);
  });

  /* A home page is not a backlog. A model handed a busy mailbox will
     happily return eighty. */
  it("stops at the limit", () => {
    const many = Array.from({ length: 80 }, (_, i) => task({ title: `Task ${i}` }));
    expect(readTasks(many, known, 25)).toHaveLength(25);
  });
});

describe("the order they are shown in", () => {
  it("puts the pressing ones first", () => {
    const got = sortTasks([
      readTask(task({ title: "d", urgency: "whenever" }), known),
      readTask(task({ title: "b", urgency: "today" }), known),
      readTask(task({ title: "a", urgency: "overdue" }), known),
      readTask(task({ title: "c", urgency: "normal" }), known),
    ]);
    expect(got.map((t) => t.title)).toEqual(["a", "b", "c", "d"]);
  });

  it("leaves the assistant's own order inside a band", () => {
    const got = sortTasks([
      readTask(task({ title: "first", urgency: "today" }), known),
      readTask(task({ title: "second", urgency: "today" }), known),
    ]);
    expect(got.map((t) => t.title)).toEqual(["first", "second"]);
  });

  it("does not mutate what it was given", () => {
    const input = [
      readTask(task({ title: "z", urgency: "whenever" }), known),
      readTask(task({ title: "a", urgency: "overdue" }), known),
    ];
    sortTasks(input);
    expect(input[0].title).toBe("z");
  });
});

describe("not raising what somebody already dealt with", () => {
  /* THE ONE THAT MAKES THIS USABLE OR USELESS. The rebuild runs on every
     new message, over a window that still holds the thread the task came
     from. Without this, a task ticked off at 10am is back by 11. */
  it("leaves out a task that was already settled", () => {
    const tasks = [
      readTask(task({ title: "Send the quotation" }), known),
      readTask(task({ title: "Chase the PO" }), known),
    ];
    const got = unfinished(tasks, new Set(["send the quotation"]));
    expect(got.map((t) => t.title)).toEqual(["Chase the PO"]);
  });

  it("matches regardless of case or stray spacing", () => {
    const tasks = [readTask(task({ title: "Send the quotation" }), known)];
    expect(unfinished(tasks, new Set(["  send the QUOTATION  ".trim().toLowerCase()]))).toEqual([]);
  });

  it("keeps everything when nothing has been settled", () => {
    const tasks = [readTask(task(), known)];
    expect(unfinished(tasks, new Set())).toHaveLength(1);
  });
});
