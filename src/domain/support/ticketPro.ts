import type { TicketPriority } from "./ticket";

/**
 * The dropdowns, the clocks and the resolution codes.
 *
 * ── WHY A SECOND MODULE ──────────────────────────────────────────────
 *
 * ticket.ts holds what a ticket was when a customer could only say
 * "something is wrong with my licences": subject, body, category,
 * status. That is still the shape of the simplest ticket and nothing
 * here changes it.
 *
 * This is the rest of a support desk — what kind of thing it is, which
 * product, who owns it, when a reply is owed, and what came of it.
 * Separate because ticket.ts is imported by the portal, which has no
 * business knowing about resolution codes or who a ticket is assigned
 * to, and a module that both sides import should only hold what both
 * sides may see.
 *
 * ── THE LISTS ARE THE SAME ONES THE DATABASE CHECKS ──────────────────
 *
 * Every id below appears in a check constraint in supabase/095. They
 * are written twice on purpose — once where the browser needs labels,
 * once where the database refuses bad data — and ticketPro.test.ts
 * reads the SQL and fails if they ever drift.
 */

export type TicketType =
  | "question" | "incident" | "request" | "complaint" | "change" | "billing_query";

export type TicketProduct =
  | "microsoft_365" | "azure" | "windows_server" | "adobe" | "google_workspace"
  | "antivirus" | "tally" | "autodesk" | "hardware" | "networking"
  | "website" | "email" | "other";

export type ResolutionCode =
  | "fixed" | "workaround" | "configuration" | "user_error" | "no_fault_found"
  | "duplicate" | "withdrawn" | "out_of_scope" | "vendor_issue";

export type TicketSource = "portal" | "email" | "phone" | "whatsapp" | "crm";

/**
 * What kind of thing this is.
 *
 * NOT THE SAME QUESTION AS CATEGORY. "My licence is wrong" and "please
 * add five licences" are both about licences, and one is a fault while
 * the other is an order. A queue sorted by category mixes them; type is
 * what separates work that needs fixing from work that needs doing.
 */
export const TICKET_TYPES: { id: TicketType; label: string; hint: string }[] = [
  { id: "question", label: "Question", hint: "How do I…, is it possible to…" },
  { id: "incident", label: "Something is broken", hint: "It worked before, or it does not work at all" },
  { id: "request", label: "Request", hint: "Please add, remove or set something up" },
  { id: "change", label: "Change to an existing service", hint: "More licences, a new user, a different plan" },
  { id: "billing_query", label: "Billing query", hint: "A charge, an invoice or a payment" },
  { id: "complaint", label: "Complaint", hint: "Something we did, or did not do" },
];

export const TICKET_PRODUCTS: { id: TicketProduct; label: string }[] = [
  { id: "microsoft_365", label: "Microsoft 365" },
  { id: "azure", label: "Microsoft Azure" },
  { id: "windows_server", label: "Windows / Windows Server" },
  { id: "google_workspace", label: "Google Workspace" },
  { id: "adobe", label: "Adobe" },
  { id: "autodesk", label: "Autodesk" },
  { id: "tally", label: "Tally" },
  { id: "antivirus", label: "Antivirus / endpoint security" },
  { id: "email", label: "Email / mailbox" },
  { id: "website", label: "Website or hosting" },
  { id: "networking", label: "Networking" },
  { id: "hardware", label: "Hardware" },
  { id: "other", label: "Something else" },
];

/**
 * What came of it.
 *
 * WHY A CODE AND NOT JUST A NOTE: prose cannot be counted. "We fixed
 * it" and "it was never our fault" read the same to a query, so a desk
 * with only notes can never answer how much of its work is real faults
 * against how much is people needing to be shown where a button is.
 * The note is still there, for reading.
 */
export const RESOLUTION_CODES: { id: ResolutionCode; label: string; hint: string }[] = [
  { id: "fixed", label: "Fixed", hint: "The fault is gone" },
  { id: "workaround", label: "Workaround given", hint: "Working, but the underlying fault remains" },
  { id: "configuration", label: "Configuration corrected", hint: "A setting was wrong" },
  { id: "user_error", label: "Shown how", hint: "Nothing was broken; the customer needed guidance" },
  { id: "no_fault_found", label: "No fault found", hint: "Could not reproduce it" },
  { id: "vendor_issue", label: "Vendor-side issue", hint: "Microsoft, Adobe or another vendor's problem" },
  { id: "duplicate", label: "Duplicate", hint: "Already raised under another reference" },
  { id: "withdrawn", label: "Withdrawn", hint: "The customer no longer needs it" },
  { id: "out_of_scope", label: "Outside our scope", hint: "Not something we support" },
];

export const TICKET_SOURCES: { id: TicketSource; label: string }[] = [
  { id: "portal", label: "Customer portal" },
  { id: "email", label: "Email" },
  { id: "phone", label: "Phone" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "crm", label: "Raised by us" },
];

const label = <T extends string>(list: { id: T; label: string }[], id: string, fallback: string): string =>
  list.find((x) => x.id === id)?.label ?? fallback;

export const typeWord = (id: string): string => label(TICKET_TYPES, id, "Question");
export const productWord = (id: string): string => (id ? label(TICKET_PRODUCTS, id, "Something else") : "Not stated");
export const resolutionWord = (id: string): string => (id ? label(RESOLUTION_CODES, id, id) : "");
export const sourceWord = (id: string): string => label(TICKET_SOURCES, id, "Customer portal");

/**
 * The promise, by priority.
 *
 * MUST MATCH public.ticket_sla_hours IN supabase/095. The database is
 * the one that fills the columns; this exists so a screen can say what
 * the target is before a ticket has been written, and so a person
 * choosing "urgent" can see what they are promising. The test reads
 * the SQL and fails if the two ever disagree.
 *
 * ELAPSED HOURS, NOT BUSINESS HOURS. Business-hours arithmetic needs a
 * holiday calendar that nobody maintains, and a stale calendar makes
 * every figure wrong in a way nobody notices. This is honest and
 * slightly harsh.
 */
export const SLA_HOURS: Record<TicketPriority, { respond: number; resolve: number }> = {
  urgent: { respond: 1, resolve: 4 },
  high: { respond: 4, resolve: 24 },
  normal: { respond: 8, resolve: 72 },
  low: { respond: 24, resolve: 120 },
};

export function slaFor(priority: string): { respond: number; resolve: number } {
  return SLA_HOURS[priority as TicketPriority] ?? SLA_HOURS.normal;
}

/** "within 4 hours", for a dropdown that has to say what it promises. */
export function slaWord(hours: number): string {
  if (hours < 1) return "within the hour";
  if (hours === 1) return "within 1 hour";
  if (hours < 24) return `within ${hours} hours`;
  const days = Math.round(hours / 24);
  return days === 1 ? "within 1 day" : `within ${days} days`;
}

export type DueState = "none" | "met" | "due" | "soon" | "late";

/**
 * Where a clock stands.
 *
 * "met" BEATS EVERYTHING. A ticket answered inside its window is not
 * late however long it has been open since — the promise was about the
 * reply, and moving the verdict afterwards would make a desk that did
 * its job look like one that did not.
 */
export function dueState(
  dueAt: string | null | undefined,
  metAt: string | null | undefined,
  now: number = Date.now(),
): DueState {
  if (metAt) return "met";
  if (!dueAt) return "none";

  const at = new Date(dueAt).getTime();
  if (!Number.isFinite(at)) return "none";

  const hoursLeft = (at - now) / 3_600_000;
  if (hoursLeft < 0) return "late";
  if (hoursLeft <= 2) return "soon";
  return "due";
}

export function dueTone(state: DueState): "neutral" | "good" | "warn" | "bad" | "accent" {
  if (state === "late") return "bad";
  if (state === "soon") return "warn";
  if (state === "met") return "good";
  return "neutral";
}

/**
 * How long until a clock runs out, or how long since it did.
 *
 * SAYS "late" RATHER THAN A NEGATIVE NUMBER, because "-3 hours left"
 * is something only a programmer reads correctly.
 */
export function dueWord(dueAt: string | null | undefined, now: number = Date.now()): string {
  if (!dueAt) return "";
  const at = new Date(dueAt).getTime();
  if (!Number.isFinite(at)) return "";

  const mins = Math.round((at - now) / 60_000);
  const late = mins < 0;
  const n = Math.abs(mins);

  const span = n < 60
    ? `${n} minute${n === 1 ? "" : "s"}`
    : n < 2880
      ? `${Math.round(n / 60)} hour${Math.round(n / 60) === 1 ? "" : "s"}`
      : `${Math.round(n / 1440)} days`;

  return late ? `${span} late` : `${span} left`;
}

/**
 * Which statuses a ticket may move to from where it is.
 *
 * A CLOSED TICKET CANNOT GO STRAIGHT BACK TO IN PROGRESS. It is
 * reopened, which the database counts — and a count nobody can dodge
 * is the only way "this was closed three times" ever gets noticed.
 */
export function nextStatuses(status: string): { id: string; label: string }[] {
  switch (status) {
    case "open":
      return [
        { id: "in_progress", label: "Start work" },
        { id: "resolved", label: "Resolve" },
        { id: "closed", label: "Close" },
      ];
    case "in_progress":
      return [
        { id: "open", label: "Put back in the queue" },
        { id: "resolved", label: "Resolve" },
        { id: "closed", label: "Close" },
      ];
    case "resolved":
      return [
        { id: "closed", label: "Close" },
        { id: "open", label: "Reopen" },
      ];
    case "closed":
      return [{ id: "open", label: "Reopen" }];
    default:
      return [];
  }
}

/**
 * Why this change cannot be made, or "" if it can.
 *
 * THE RESOLUTION CODE IS NOT OPTIONAL, and this is where that is said
 * in words. The database refuses it too — see the check constraint in
 * 095 — but a constraint violation reaches a person as a wall of
 * Postgres, and they deserve a sentence.
 */
export function statusChangeProblem(
  to: string,
  resolutionCode: string,
): string {
  if ((to === "resolved" || to === "closed") && !resolutionCode) {
    return "Choose what came of it before resolving or closing.";
  }
  if (resolutionCode && !RESOLUTION_CODES.some((c) => c.id === resolutionCode)) {
    return "That is not one of the resolution codes.";
  }
  return "";
}
