/**
 * What the assistant is shown, and what it is deliberately not shown.
 *
 * This builds the text sent to the model. It is pure so that the one
 * thing that matters most about it can be tested rather than trusted:
 * exactly which of the company's information leaves the building.
 *
 * WHAT IS NEVER PUT IN HERE
 *
 *   Line costs and profit. Those live in `line_costs`, a table the
 *   database refuses to serve to anyone but an Admin, precisely so that a
 *   salesperson cannot see what a deal cost. Putting a cost in this
 *   prompt would hand it to a model on behalf of a salesperson and then
 *   quote it back onto their home page, walking straight around the one
 *   control that exists. Nothing in this file reads a cost, and a test
 *   holds that.
 *
 *   Anybody else's mail. The caller passes the signed-in person's own
 *   messages and nothing else; there is no parameter here that could name
 *   another mailbox.
 *
 *   Attachments and full bodies. A preview is enough to tell what is
 *   being asked, and a whole thread of PDFs is both expensive and more of
 *   somebody's correspondence than the job needs.
 */

/**
 * THE SHAPES THIS BUILDS FROM.
 *
 * A message: { direction: "in" | "out", from, subject, preview,
 *              receivedAt, messageId, threadId }
 *   `preview` is the first part of the body, never the whole thing and
 *   never an attachment — enough to tell what is being asked, without
 *   sending a thread of PDFs or more of somebody's correspondence than
 *   the job needs.
 *
 * A document: { docType, docId, number, customerId, customerName,
 *               status, date, total, currency }
 *   `total` is WHAT THE CUSTOMER PAYS. There is no cost, margin or profit
 *   field here and there must never be one — see the note at the top of
 *   this file, and assistantPrompt.test.mjs, which holds the line.
 *
 * A customer: { id, name }
 *
 * The whole input: { personName, today, messages, documents, customers }
 */

/** Keeps one field from running away with the whole prompt. */
const clip = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export const SYSTEM_PROMPT = `You read one salesperson's recent email and say what they still owe people.

You are looking for things THIS PERSON has to do: a reply they promised, a price a customer is waiting for, a document somebody asked to have corrected, a payment they said they would chase. Work the customer is waiting on.

Rules you must not break:

- Only say something you can point at in the email you were given. If you cannot quote the line it comes from, do not raise it.
- Never invent a customer id, a document id or a document number. Use only the ids listed below, exactly as written. If you are not certain which record a task is about, leave those fields out — a task with no link is useful, a task linked to the wrong customer is not.
- Do not raise a task for something the person has already done further down the thread. Read the whole exchange before deciding.
- Do not raise generic advice. "Follow up with customers regularly" is not a task.
- A task is an instruction, not a question. Write "Send Al Noor the revised quotation", never "Should I send the revised quotation?".
- Say it in one plain line, the way a colleague would. No preamble, no "I noticed that".

Urgency means:
  overdue  - the person promised it by a time that has passed, or the customer has asked twice
  today    - the customer is waiting now and said so
  normal   - genuinely owed, no stated deadline
  whenever - worth doing, nobody is waiting

Reply with JSON only, in this shape, and nothing else:

{"tasks":[{"title":"...","reason":"the line from the email that made you say this","urgency":"today","customerId":"...","docType":"quote","docId":"...","messageId":"...","threadId":"..."}]}

An empty list is a perfectly good answer. If nothing is owed, say {"tasks":[]}.`;

/**
 * The user turn: this person, this day, their mail and the records the
 * tasks are allowed to point at.
 */
export function buildPrompt(input) {
  const lines = [];

  lines.push(`The person is ${clip(input.personName, 120) || "a salesperson"}. Today is ${clip(input.today, 40)}.`);

  if (input.customers.length) {
    lines.push("", "Customers you may refer to, as id | name. Use these ids exactly:");
    for (const c of input.customers) {
      lines.push(`${clip(c.id, 80)} | ${clip(c.name, 160)}`);
    }
  }

  if (input.documents.length) {
    /* WHAT A DOCUMENT IS WORTH, NOT WHAT IT COST. `total` is the price the
       customer pays. There is no cost or margin field on PromptDocument
       and there must not be one. */
    lines.push("", "Their open documents, as type | id | number | customer id | status | date | value:");
    for (const d of input.documents) {
      lines.push([
        d.docType, clip(d.docId, 80), clip(d.number, 60), clip(d.customerId, 80),
        clip(d.status, 40), clip(d.date, 40), `${clip(d.currency, 8)} ${clip(d.total, 40)}`,
      ].join(" | "));
    }
  }

  lines.push("", "Their recent email, oldest first:");
  if (!input.messages.length) {
    lines.push("(none)");
  }
  for (const m of input.messages) {
    lines.push(
      "",
      `[${m.direction === "out" ? "they sent" : "they received"}] ${clip(m.receivedAt, 40)}`,
      `from: ${clip(m.from, 200)}`,
      `subject: ${clip(m.subject, 300)}`,
      `messageId: ${clip(m.messageId, 400)}`,
      `threadId: ${clip(m.threadId, 400)}`,
      clip(m.preview, 1200),
    );
  }

  lines.push("", "What does this person still owe anybody? JSON only.");
  return lines.join("\n");
}
