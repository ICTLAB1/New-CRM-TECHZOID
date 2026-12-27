/**
 * Asking Claude what a person still owes their customers.
 *
 * The reading of the reply and the building of the prompt both live in
 * src/domain/assistant, where they are pure and tested. This file is the
 * part that cannot be: the network call, the key, and the failures.
 *
 * A TOOL CALL, NOT FREE TEXT. The same choice payment-invoice-read.mjs
 * made, for the same reason: asking for JSON in the prompt gets JSON most
 * of the time and a friendly sentence wrapped round it the rest, and the
 * difference only shows up on somebody's home page. A tool schema makes
 * the shape the model's problem rather than the parser's.
 */

/* The shape the model must answer in. Mirrors AssistantTask in
   src/domain/assistant/tasks.ts — which still validates everything that
   comes back, because a schema constrains the shape and not the truth of
   what is in it. */
export const TASKS_TOOL = {
  name: "record_pending_work",
  description: "Record what this person still owes somebody, as read from their email.",
  input_schema: {
    type: "object",
    properties: {
      tasks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "One plain line, an instruction not a question." },
            reason: { type: "string", description: "The line from the email that made you say this." },
            urgency: { type: "string", enum: ["overdue", "today", "normal", "whenever"] },
            customerId: { type: "string", description: "Only an id from the list given. Leave out if unsure." },
            docType: { type: "string", enum: ["quote", "proforma", "order", "invoice"] },
            docId: { type: "string", description: "Only an id from the list given. Leave out if unsure." },
            messageId: { type: "string" },
            threadId: { type: "string" },
          },
          required: ["title", "urgency"],
        },
      },
    },
    required: ["tasks"],
  },
};

/**
 * What to say when Anthropic refuses.
 *
 * Each of these reaches a salesperson looking at their own home page, so
 * each says whether waiting helps and who can fix it. "Something went
 * wrong" tells them neither and has them retry a key problem all morning.
 */
export function readerFailure(status) {
  if (status === 401 || status === 403) {
    return {
      retryable: false,
      message: "The assistant's key was rejected. An admin needs to update ANTHROPIC_API_KEY — retrying will not help.",
    };
  }
  if (status === 429) {
    return { retryable: true, message: "The assistant is rate limited just now. It will try again shortly." };
  }
  if (status === 529 || (status >= 500 && status < 600)) {
    return { retryable: true, message: "The assistant is busy. It will try again shortly." };
  }
  return { retryable: false, message: "The assistant could not read your mail this time." };
}

/**
 * One call. Returns `{ ok, tasks }` or `{ ok: false, retryable, message }`.
 *
 * Never throws: this runs behind a home page that has to render whatever
 * happened, and an exception here would take the whole screen with it.
 */
export async function askForTasks({ system, prompt, apiKey, fetchImpl = fetch }) {
  if (!apiKey) {
    return {
      ok: false,
      retryable: false,
      message: "The assistant isn't connected yet. An admin can add ANTHROPIC_API_KEY in the Azure Function App settings.",
    };
  }

  let resp;
  try {
    resp = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6",
        max_tokens: 2000,
        system,
        tools: [TASKS_TOOL],
        tool_choice: { type: "tool", name: TASKS_TOOL.name },
        messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
      }),
    });
  } catch (err) {
    console.error("assistant unreachable:", err?.message ?? err);
    return { ok: false, retryable: true, message: "Could not reach the assistant. It will try again shortly." };
  }

  const result = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    /* The key itself is never logged, here or anywhere. */
    console.error("assistant refused:", resp.status, result?.error?.type);
    return { ok: false, ...readerFailure(resp.status) };
  }

  const call = (result.content ?? []).find((c) => c?.type === "tool_use" && c?.name === TASKS_TOOL.name);
  /* NO TOOL CALL IS NOT AN ERROR. A model handed a quiet mailbox sometimes
     answers in prose instead of calling the tool, and the honest reading
     of that is "nothing to report" — not a red banner on a morning when
     there genuinely was nothing owed. */
  if (!call) return { ok: true, raw: { tasks: [] } };

  return { ok: true, raw: call.input ?? { tasks: [] } };
}
