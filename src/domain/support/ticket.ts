/**
 * Support tickets, as both sides of the glass see them.
 *
 * ONE MODULE FOR TWO SCREENS. The customer's portal and the staff account
 * panel show the same tickets, and they must agree about them: if a
 * customer reads "Resolved" and the person they ring sees "In progress",
 * the conversation starts with an argument about the CRM. The statuses,
 * their wording and their colours are decided here, once.
 *
 * WHAT A CUSTOMER MAY SET, AND WHAT THEY MAY NOT. A customer chooses the
 * subject, the description and the category. They do NOT choose the
 * priority or the status.
 *
 * Priority is staff-only because everybody marks their own problem
 * urgent — which makes an urgent flag mean nothing, and then the genuinely
 * urgent ticket queues behind the rest. Status is staff-only because it
 * is a claim about work done, and only the person who did it can make it.
 */

export type TicketStatus = "open" | "in_progress" | "resolved" | "closed";
export type TicketPriority = "low" | "normal" | "high" | "urgent";
export type TicketCategory = "licence" | "tenant" | "billing" | "technical" | "other";

export interface Ticket {
  id: string;
  reference: string;
  subject: string;
  body: string;
  category: TicketCategory;
  status: TicketStatus;
  priority: TicketPriority;
  contactName: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

/** What a customer is allowed to send when raising one. */
export interface TicketDraft {
  subject: string;
  body: string;
  category: TicketCategory;
}

/* ── THE WORDS ──────────────────────────────────────────────────────
   Written for the customer, because they are the ones who did not
   choose them. "Open" would leave somebody wondering whether anyone
   has seen it, which is the precise worry that makes people ring up. */

const STATUS_WORDS: Record<TicketStatus, string> = {
  open: "Received",
  in_progress: "In progress",
  resolved: "Resolved",
  closed: "Closed",
};

/* Chip tones. Only the five the design system has. "Resolved" is good;
   "Received" is deliberately neutral rather than good — nothing has been
   fixed yet, and a green light against an untouched ticket is a promise
   the CRM has not earned. */
const STATUS_TONES: Record<TicketStatus, "neutral" | "good" | "warn" | "bad" | "accent"> = {
  open: "warn",
  in_progress: "accent",
  resolved: "good",
  closed: "neutral",
};

const CATEGORY_WORDS: Record<TicketCategory, string> = {
  licence: "Licence",
  tenant: "Microsoft tenant",
  billing: "Billing",
  technical: "Technical",
  other: "Something else",
};

const PRIORITY_WORDS: Record<TicketPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

export const TICKET_CATEGORIES: { id: TicketCategory; label: string }[] =
  (Object.keys(CATEGORY_WORDS) as TicketCategory[]).map((id) => ({
    id,
    label: CATEGORY_WORDS[id],
  }));

/**
 * An unknown value is shown as itself rather than swallowed.
 *
 * A status this build has never heard of means the database moved ahead
 * of the code — on a deploy that is mid-flight, or a value somebody set
 * by hand. Printing it is how that gets noticed; mapping it quietly to
 * "Open" is how a closed ticket reappears in somebody's queue.
 */
export function statusWord(status: string): string {
  return STATUS_WORDS[status as TicketStatus] ?? status;
}

export function statusTone(status: string): "neutral" | "good" | "warn" | "bad" | "accent" {
  return STATUS_TONES[status as TicketStatus] ?? "neutral";
}

export function categoryWord(category: string): string {
  return CATEGORY_WORDS[category as TicketCategory] ?? category;
}

export function priorityWord(priority: string): string {
  return PRIORITY_WORDS[priority as TicketPriority] ?? priority;
}

/**
 * Still being worked on — the two that belong in an "open tickets" count.
 *
 * Takes a plain string, not TicketStatus. These values arrive as JSON from
 * the server, and a type assertion at every call site would be a promise
 * about data this code did not produce. An unrecognised status counts as
 * NOT open: a ticket in a state this build has never heard of should not
 * silently inflate somebody's outstanding count.
 */
export function isOpen(ticket: { status: string }): boolean {
  return ticket.status === "open" || ticket.status === "in_progress";
}

/**
 * The count the account panel puts on its tile.
 *
 * Resolved and closed are left out. The tile answers "is anything
 * outstanding with this customer", and a year of resolved tickets
 * answers it wrongly.
 */
export function openCount(tickets: { status: string }[]): number {
  return tickets.filter(isOpen).length;
}

/** How many of the open ones somebody has actually picked up. */
export function inProgressCount(tickets: { status: string }[]): number {
  return tickets.filter((t) => t.status === "in_progress").length;
}

const MAX_SUBJECT = 140;
const MAX_BODY = 4000;

/**
 * Is this draft worth sending?
 *
 * Checked in the browser so somebody is told before they press, and
 * checked again on the server because a browser check stops honest
 * mistakes and nothing else.
 *
 * The subject carries the whole ticket in most queues, so an empty one
 * is refused outright. The body is NOT required: somebody whose whole
 * problem is "licence activation failing" has said it in the subject,
 * and demanding a paragraph to repeat it is how support forms teach
 * people to type "see subject".
 */
export function draftProblem(draft: Partial<TicketDraft>): string | null {
  const subject = String(draft.subject ?? "").trim();
  if (!subject) return "Please say what the problem is.";
  if (subject.length > MAX_SUBJECT) {
    return `Please keep the subject under ${MAX_SUBJECT} characters — the detail can go below.`;
  }
  if (String(draft.body ?? "").length > MAX_BODY) {
    return `That is longer than we can accept (${MAX_BODY} characters).`;
  }
  if (draft.category && !(draft.category in CATEGORY_WORDS)) {
    return "Please choose what this is about.";
  }
  return null;
}

/** Newest first: a support list is read from the top. */
export function newestFirst<T extends Pick<Ticket, "createdAt">>(tickets: T[]): T[] {
  return [...tickets].sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt)));
}
