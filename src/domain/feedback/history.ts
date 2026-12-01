/**
 * Whether we have already asked this customer, and how long ago.
 *
 * The point of the record is not the record. It is that a customer who was
 * asked for a review in March is not asked again in April by somebody who
 * did not know, because two salespeople cannot hold each other's sent
 * folders in their heads. Everything here answers that one question.
 */

export type FeedbackStatus = "sending" | "sent" | "failed";

export type FeedbackChannel = "email" | "whatsapp";

export interface FeedbackRequest {
  id: string;
  customerId: string;
  /** The address or number it went to. Named for what it holds rather
   *  than for email, which is all it could hold when 066 created it. */
  sentTo: string;
  /** Which route. Recorded so a screen can say which; never so the
   *  ninety-day guard can be dodged — a customer emailed on Monday and
   *  messaged on Tuesday has been asked twice, and that the two arrived
   *  by different routes is our business, not theirs. */
  channel: FeedbackChannel;
  sentBy: string;
  /** ISO timestamp. */
  sentAt: string;
  product?: string;
  status: FeedbackStatus;
  error?: string | null;
}

/** The default quiet period. */
export const QUIET_DAYS = 90;

/**
 * A FAILED REQUEST DOES NOT COUNT, AND AN UNFINISHED ONE DOES.
 *
 * These pull in opposite directions and both are the cautious answer to a
 * different question.
 *
 * `failed` means the message did not reach them. Letting it hold the
 * customer back for ninety days would punish them for our outage: nobody
 * asked, so nobody should be stopped from asking.
 *
 * `sending` means we do not know — the tab closed, the token expired
 * somewhere in the middle. The customer may well have received it. Asking
 * again on the strength of our own uncertainty is how somebody gets two
 * requests for a favour, so an unfinished attempt counts.
 */
const COUNTS = new Set<FeedbackStatus>(["sent", "sending"]);

/** Every request that counts, for one customer, newest first. */
export function requestsFor(
  rows: readonly FeedbackRequest[],
  customerId: string,
): FeedbackRequest[] {
  return rows
    .filter((r) => r.customerId === customerId && COUNTS.has(r.status))
    .sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
}

/** The most recent request that counts, or null. */
export function lastRequest(
  rows: readonly FeedbackRequest[],
  customerId: string,
): FeedbackRequest | null {
  return requestsFor(rows, customerId)[0] ?? null;
}

/**
 * Whole days between a timestamp and now.
 *
 * Floored, so a request sent this morning is "0 days ago" and not "today,
 * probably" — and so "12 days ago" means at least twelve have passed
 * rather than possibly eleven and a half.
 */
export function daysSince(iso: string, now: Date = new Date()): number {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((now.getTime() - then) / 86_400_000));
}

/**
 * The request that should make somebody hesitate, or null.
 *
 * Null means go ahead. A row means "you are about to ask somebody who was
 * asked N days ago" — the screen says so and asks a second time.
 */
export function askedRecently(
  rows: readonly FeedbackRequest[],
  customerId: string,
  now: Date = new Date(),
  days: number = QUIET_DAYS,
): FeedbackRequest | null {
  const last = lastRequest(rows, customerId);
  if (!last) return null;
  return daysSince(last.sentAt, now) < days ? last : null;
}

/** "12 days ago", "today", "1 day ago". For the warning and the badge. */
export function agoLabel(iso: string, now: Date = new Date()): string {
  const d = daysSince(iso, now);
  if (!Number.isFinite(d)) return "at an unknown time";
  if (d === 0) return "today";
  if (d === 1) return "1 day ago";
  return `${d} days ago`;
}

/**
 * Split a bulk send into the ones to ask and the ones to leave alone.
 *
 * SKIPPED BY DEFAULT, because a bulk send is where this goes wrong at
 * scale: one click, forty customers, and the dozen asked last month are
 * asked again before anybody notices. The caller can override — that is
 * what `includeRecent` is — but the override has to be chosen.
 */
export function splitForBulk(
  customerIds: readonly string[],
  rows: readonly FeedbackRequest[],
  options: { includeRecent?: boolean; now?: Date; days?: number } = {},
): { send: string[]; skipped: { customerId: string; last: FeedbackRequest }[] } {
  const now = options.now ?? new Date();
  const days = options.days ?? QUIET_DAYS;
  const send: string[] = [];
  const skipped: { customerId: string; last: FeedbackRequest }[] = [];

  for (const id of customerIds) {
    const recent = askedRecently(rows, id, now, days);
    if (recent && !options.includeRecent) skipped.push({ customerId: id, last: recent });
    else send.push(id);
  }
  return { send, skipped };
}
