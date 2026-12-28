import { fnPath, fnToken } from "./functions";

/**
 * The assistant's task list, from the browser's side.
 *
 * Every call is about the signed-in person: there is no user parameter
 * here, and the server reads the id from the verified token rather than
 * from anything sent.
 */

export interface AssistantTask {
  id: string;
  title: string;
  reason: string;
  urgency: "overdue" | "today" | "normal" | "whenever";
  customer_id: string | null;
  doc_type: "quote" | "proforma" | "order" | "invoice" | null;
  doc_id: string | null;
  message_id: string;
  thread_id: string;
  created_at: string;
}

export interface AssistantAnswer {
  tasks: AssistantTask[];
  /** The mailbox has never been connected; the panel offers the button. */
  needsMailbox?: boolean;
  /** Why the last run could not finish. Empty when it did. */
  error?: string;
  lastRunAt?: string | null;
  /** Whether this call actually re-read the mail. */
  built?: boolean;
  /**
   * How many messages it actually read this time.
   *
   * SO THE EMPTY STATE CAN TELL THE TRUTH. "Nothing is waiting on you"
   * covered three outcomes — nothing read, something read and nothing in
   * it, tasks found but already settled — and so told you nothing. Zero
   * here and an empty list is a different sentence from forty here and an
   * empty list, and it points at a different thing to go and check.
   */
  read?: number;
  /** The timestamp it read from, for the same reason. */
  since?: string;
}

/* The home page iterates this, so a body that is not what we expect is
   made into a list here rather than guarded at each use. The same
   lesson as src/data/mail.ts, which crashed the Mail screen once by
   casting {} into a mailbox. */
const asTasks = (v: unknown): AssistantTask[] => (Array.isArray(v) ? (v as AssistantTask[]) : []);

async function call(body: Record<string, unknown>): Promise<AssistantAnswer> {
  try {
    const token = await fnToken();
    const resp = await fetch(fnPath("assistant-tasks"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      return { tasks: [], error: String(json.error ?? `Could not reach the assistant (${resp.status}).`) };
    }
    return {
      tasks: asTasks(json.tasks),
      needsMailbox: !!json.needsMailbox,
      error: String(json.error ?? ""),
      lastRunAt: (json.lastRunAt as string) ?? null,
      built: !!json.built,
    };
  } catch (err) {
    /* THE PANEL MUST NEVER TAKE THE HOME PAGE DOWN WITH IT. Offline, a
       dead function, a parse failure: all of them end up here as an
       empty list and a sentence, never as a thrown error inside a
       render. */
    return { tasks: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** What is already stored. No mailbox read, no model call, instant. */
export const listAssistantTasks = () => call({ action: "list" });

/** Re-read the mail if anything new has landed since the last run. */
export const refreshAssistantTasks = () => call({ action: "refresh" });

/**
 * Read the whole window again, watermark ignored.
 *
 * THE WAY BACK. Every ordinary run moves the watermark forward, so a run
 * that read a mailbox and produced nothing takes that mail out of reach
 * permanently — there was no way to ask it to look again. Pressed by
 * hand only: re-reading a week of a busy mailbox is a real model call.
 */
export const rescanAssistantTasks = () => call({ action: "rescan" });

export const markTaskDone = (id: string) => call({ action: "done", id });
export const undoTask = (id: string) => call({ action: "undo", id });
export const dismissTask = (id: string) => call({ action: "dismiss", id });
