/**
 * What the assistant may say, and what it is not allowed to say.
 *
 * The model reads somebody's mail and proposes a list of things they still
 * owe people. This file is the gate between what it returned and what the
 * screen shows. Everything here runs with no network and no database, so
 * every rule in it can be proved with a test rather than observed in
 * production on somebody's real correspondence.
 *
 * THE RULE BEHIND MOST OF THE RULES. A task is a claim about what a
 * customer is waiting for, and a salesperson will act on it — ring the
 * customer, send a price, apologise for a delay. A wrong task costs more
 * than a missing one, because a missing task leaves them where they
 * already were and a wrong one has them say something untrue to a
 * customer. So this file is built to drop anything it cannot stand
 * behind, and never to repair it into something plausible.
 */

/** How pressing. Not a date — see the note on `urgency` in the schema. */
const URGENCIES = ["overdue", "today", "normal", "whenever"];

/** The order the home page lists them in. */
const RANK = { overdue: 0, today: 1, normal: 2, whenever: 3 };

const DOC_TYPES = ["quote", "proforma", "order", "invoice"];

const str = (v) => (typeof v === "string" ? v.trim() : "");

/** Collapse the whitespace a model puts in and cap the length. */
const oneLine = (v, max) => str(v).replace(/\s+/g, " ").slice(0, max).trim();

/**
 * Turn one item the model returned into a task, or null.
 *
 * NULL IS THE ORDINARY ANSWER for anything malformed. There is no repair
 * here on purpose: a task with a guessed-at customer, or a title rebuilt
 * from a fragment, is a sentence nobody wrote appearing on somebody's home
 * page as though the assistant had read it in an email.
 */
export function readTask(raw, known) {
  if (!raw || typeof raw !== "object") return null;
  const r = raw;

  const title = oneLine(r.title, 300);
  if (!title) return null;

  /* A TITLE THAT IS A QUESTION IS NOT A TASK. "Should I follow up with
     Al Noor?" is the model thinking aloud, and it reads on the screen as
     the assistant asking the salesperson to decide something it was asked
     to decide. */
  if (title.endsWith("?")) return null;

  const urgency = URGENCIES.includes(r.urgency) ? r.urgency : "normal";

  /* A CUSTOMER ID THE CRM DOES NOT HAVE IS DROPPED, not kept. Models
     invent plausible identifiers, and a row pointing at a customer that
     does not exist opens a blank screen — or, worse, opens whichever
     record happens to carry that id later. */
  const customerId = str(r.customerId);
  const customer = customerId && known.customerIds.has(customerId) ? customerId : null;

  const docType = DOC_TYPES.includes(r.docType) ? r.docType : null;
  const docId = str(r.docId);
  /* BOTH OR NEITHER. A type with no id links nowhere; an id with no type
     does not say which of the three tables to look in. */
  const linkedDoc = docType && docId && known.docIds.has(docId) ? docId : null;

  return {
    title,
    reason: oneLine(r.reason, 1000),
    urgency,
    customerId: customer,
    docType: linkedDoc ? docType : null,
    docId: linkedDoc,
    messageId: oneLine(r.messageId, 400),
    threadId: oneLine(r.threadId, 400),
  };
}

/**
 * Read the whole reply.
 *
 * Accepts the array itself or an object with a `tasks` array, because both
 * come back in practice and failing on the wrapper would throw away a
 * perfectly good list.
 */
export function readTasks(raw, known, limit = 25) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tasks) ? raw.tasks : [];

  const out = [];
  const seen = new Set();
  for (const item of list) {
    const task = readTask(item, known);
    if (!task) continue;
    /* The model repeats itself across a long thread — the same ask quoted
       in three replies becomes the same task three times. */
    const key = task.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(task);
    if (out.length >= limit) break;
  }
  return out;
}

/** Most pressing first; within a band, the order the assistant gave them. */
export function sortTasks(tasks) {
  return [...tasks].sort((a, b) => RANK[a.urgency] - RANK[b.urgency]);
}

/**
 * Which of these are worth writing down, given what the person has already
 * dealt with.
 *
 * A TICKED-OFF TASK MUST NOT COME BACK. The rebuild runs every time new
 * mail arrives, over a window that still contains the thread the task came
 * from, so without this the assistant re-raises what somebody finished an
 * hour ago — which is the single fastest way to make a list like this
 * worthless to the person reading it.
 *
 * Matching on the title rather than on the message id is deliberate: the
 * same ask arrives again in a later reply with a new id, and it is the
 * same task.
 */
export function unfinished(tasks, settled) {
  return tasks.filter((t) => !settled.has(t.title.toLowerCase().trim()));
}
