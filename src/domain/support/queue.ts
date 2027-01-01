import { isOpen, type TicketCategory, type TicketPriority, type TicketStatus } from "./ticket";

/**
 * The support queue, as the people working it need it.
 *
 * The customer's portal answers "what is happening with mine". This
 * answers a different question — "what should I pick up next" — and the
 * two want opposite orderings. A customer reads newest first, because
 * the thing they just raised is the thing on their mind. A queue is
 * worked OLDEST first, because the oldest unanswered ticket is the one
 * about to become a complaint.
 *
 * Getting that backwards is how a support queue quietly starves its
 * oldest tickets: every new arrival goes to the top, the person working
 * it takes the top one, and the ticket from nine days ago is never
 * reached by anybody.
 */

export interface QueueTicket {
  id: string;
  reference: string;
  subject: string;
  body: string;
  category: string;
  status: string;
  priority: string;
  customerId: string;
  customerName: string;
  contactName: string;
  contactEmail: string;
  assignedTo: string | null;
  assigneeName: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface QueueFilter {
  /** "open" means received and in-progress together — the working set. */
  status: "open" | TicketStatus | "all";
  category: TicketCategory | "all";
  /** A profile id, "mine", "nobody", or "all". */
  assignee: string;
  /** Matched against reference, subject, customer and contact. */
  search: string;
}

export const EMPTY_FILTER: QueueFilter = {
  status: "open",
  category: "all",
  assignee: "all",
  search: "",
};

const HOUR = 3600_000;

/**
 * How long this ticket has been waiting on US.
 *
 * Measured from the last time anything happened to it, not from when it
 * was raised. A ticket somebody replied to an hour ago is not nine days
 * old in any sense that matters, and ageing it from creation would push
 * actively-worked tickets to the top of a queue sorted by neglect.
 *
 * A resolved ticket is not waiting at all, and returns null rather than
 * a number somebody might sort by.
 */
export function waitingHours(
  ticket: Pick<QueueTicket, "status" | "updatedAt" | "createdAt">,
  now: Date = new Date(),
): number | null {
  if (!isOpen(ticket)) return null;
  const since = new Date(ticket.updatedAt || ticket.createdAt);
  if (Number.isNaN(since.getTime())) return null;
  return Math.max(0, (now.getTime() - since.getTime()) / HOUR);
}

/** Plain words for an age, because "38.4" is not an answer. */
export function waitingWord(hours: number | null): string {
  if (hours === null) return "";
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.floor(hours)}h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

/**
 * Has this been sitting too long?
 *
 * Two days with nothing happening. Not a contractual promise — we have
 * not made one — but the point past which a customer reasonably starts
 * to wonder whether anyone read it.
 *
 * Deliberately NOT priority-weighted. An urgent ticket nobody has
 * touched for two days and a normal one are both failures of the same
 * kind, and letting "normal" age quietly is how the queue fills with
 * tickets nobody ever answers.
 */
export const STALE_HOURS = 48;

export function isStale(
  ticket: Pick<QueueTicket, "status" | "updatedAt" | "createdAt">,
  now: Date = new Date(),
): boolean {
  const h = waitingHours(ticket, now);
  return h !== null && h >= STALE_HOURS;
}

/** Nobody has picked it up. The queue's real failure state. */
export function isUnassigned(ticket: Pick<QueueTicket, "assignedTo" | "status">): boolean {
  return isOpen(ticket) && !ticket.assignedTo;
}

const PRIORITY_RANK: Record<string, number> = {
  urgent: 0, high: 1, normal: 2, low: 3,
};

const NORMAL_RANK = 2;

/**
 * Queue order: urgent first, then longest-waiting.
 *
 * Priority decides the band, age decides the order inside it, so a
 * normal ticket from last week still outranks a normal one from this
 * morning. An unknown priority sorts as normal rather than to one end —
 * a value this build does not recognise should not jump the queue, and
 * should not be buried either.
 *
 * Closed and resolved tickets sort after everything open, whatever
 * their priority: they are history, and history does not need working.
 */
export function queueOrder(tickets: QueueTicket[]): QueueTicket[] {
  return [...tickets].sort((a, b) => {
    const aOpen = isOpen(a) ? 0 : 1;
    const bOpen = isOpen(b) ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;

    /* NORMAL is the fallback, named rather than looked up, so an
       unrecognised priority neither jumps the queue nor gets buried. */
    const aP = PRIORITY_RANK[a.priority] ?? NORMAL_RANK;
    const bP = PRIORITY_RANK[b.priority] ?? NORMAL_RANK;
    if (aP !== bP) return aP - bP;

    /* Oldest activity first among the open ones. Among the closed ones,
       newest first — that list is read, not worked. */
    const aT = String(a.updatedAt || a.createdAt);
    const bT = String(b.updatedAt || b.createdAt);
    return aOpen === 0 ? aT.localeCompare(bT) : bT.localeCompare(aT);
  });
}

/** Does this ticket match what the person is looking at? */
export function matches(
  ticket: QueueTicket,
  filter: QueueFilter,
  myId: string,
): boolean {
  if (filter.status === "open") {
    if (!isOpen(ticket)) return false;
  } else if (filter.status !== "all" && ticket.status !== filter.status) {
    return false;
  }

  if (filter.category !== "all" && ticket.category !== filter.category) return false;

  if (filter.assignee === "mine") {
    if (ticket.assignedTo !== myId) return false;
  } else if (filter.assignee === "nobody") {
    if (ticket.assignedTo) return false;
  } else if (filter.assignee !== "all" && ticket.assignedTo !== filter.assignee) {
    return false;
  }

  const q = filter.search.trim().toLowerCase();
  if (q) {
    /* Searched across the four things somebody actually has in hand when
       they go looking: the reference a customer quoted on the phone, the
       words of the problem, the company, and the person who rang. */
    const hay = [
      ticket.reference, ticket.subject, ticket.customerName, ticket.contactName,
    ].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

export function applyFilter(
  tickets: QueueTicket[],
  filter: QueueFilter,
  myId: string,
): QueueTicket[] {
  return queueOrder(tickets.filter((t) => matches(t, filter, myId)));
}

export interface QueueCounts {
  open: number;
  unassigned: number;
  stale: number;
  mine: number;
}

/**
 * The figures above the queue.
 *
 * Counted over EVERY ticket, not the filtered view. A badge that changes
 * when you filter is not telling you about the queue, it is telling you
 * about your filter — and "unassigned: 0" because you happened to be
 * looking at your own tickets is the kind of reassurance that gets
 * somebody ignored for a week.
 */
export function queueCounts(
  tickets: QueueTicket[],
  myId: string,
  now: Date = new Date(),
): QueueCounts {
  return {
    open: tickets.filter(isOpen).length,
    unassigned: tickets.filter(isUnassigned).length,
    stale: tickets.filter((t) => isStale(t, now)).length,
    mine: tickets.filter((t) => isOpen(t) && t.assignedTo === myId).length,
  };
}

/* ── WHAT STAFF MAY CHANGE ───────────────────────────────────────── */

export const STATUSES: { id: TicketStatus; label: string }[] = [
  { id: "open", label: "Received" },
  { id: "in_progress", label: "In progress" },
  { id: "resolved", label: "Resolved" },
  { id: "closed", label: "Closed" },
];

export const PRIORITIES: { id: TicketPriority; label: string }[] = [
  { id: "urgent", label: "Urgent" },
  { id: "high", label: "High" },
  { id: "normal", label: "Normal" },
  { id: "low", label: "Low" },
];

export interface TicketChange {
  status?: TicketStatus;
  priority?: TicketPriority;
  /** null clears the assignment; undefined leaves it alone. */
  assignedTo?: string | null;
}

/**
 * Is this change allowed to be sent?
 *
 * The server checks the same things — this exists so somebody is told
 * before they press, not instead of the server checking.
 */
export function changeProblem(change: TicketChange): string | null {
  if (change.status !== undefined
    && !STATUSES.some((s) => s.id === change.status)) {
    return "That is not a status this build knows.";
  }
  if (change.priority !== undefined
    && !PRIORITIES.some((p) => p.id === change.priority)) {
    return "That is not a priority this build knows.";
  }
  if (Object.keys(change).length === 0) return "Nothing to change.";
  return null;
}

/**
 * Resolving a ticket nobody ever picked up.
 *
 * Allowed — plenty of tickets answer themselves, or get handled on the
 * phone — but worth saying out loud, because it is also what happens
 * when somebody clears a queue without reading it.
 */
export function resolveWarning(
  ticket: Pick<QueueTicket, "status" | "assignedTo">,
  change: TicketChange,
): string | null {
  const resolving = change.status === "resolved" || change.status === "closed";
  if (!resolving) return null;
  if (ticket.assignedTo) return null;
  if (ticket.status === "in_progress") return null;
  return "Nobody was assigned to this. Resolve it anyway?";
}
