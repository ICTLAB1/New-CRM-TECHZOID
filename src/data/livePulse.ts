/**
 * Live sync between the phone and the desktop.
 *
 * WHAT THIS REPLACES. Supabase pushed a change feed down a socket and the
 * screen refetched the moment anybody touched anything. Azure Postgres has
 * no equivalent, so that subscription became a no-op and all that was left
 * was useWorkspace's forty-five second timer. Forty-five seconds is not
 * live when two people are working the same deal — one of them quotes a
 * price the other has already changed.
 *
 * HOW IT WORKS. Refetching the whole workspace every few seconds would be
 * far too heavy, so the question asked often is a much cheaper one:
 * `workspace_pulse()` returns the newest updated_at the caller can see and
 * how many rows they can see. Those two numbers move whenever anything
 * moves. The client keeps the last pair and does the real, expensive
 * refetch only when the pair changes — so the heavy call happens exactly
 * when there is something to fetch, and not once otherwise.
 *
 * TRUE PUSH WOULD BE BETTER AND IS NOT THIS. Azure Web PubSub or SignalR
 * would give sub-second updates with no polling at all, at the cost of
 * another Azure resource, another authentication surface and another thing
 * that can be down. This gets the delay from forty-five seconds to about
 * four without any of that, and the pulse query is the same shape either
 * way, so moving to push later changes this file and nothing else.
 */

export interface Pulse {
  /** ISO timestamp of the newest row the caller can see, or null when empty. */
  latest: string | null;
  /** How many rows the caller can see, across every workspace table. */
  rows: number;
}

/**
 * Has anything changed since the pulse we were holding?
 *
 * INEQUALITY, NOT "NEWER", and this is the trap. The obvious comparison is
 * `next.latest > held.latest` — something has happened if the clock has
 * moved forward. It is wrong, and the proof for migration 065 demonstrates
 * why on a real database: deleting the most recently touched row makes
 * max(updated_at) fall BACKWARDS to the next newest. A client watching for
 * a later timestamp sees the number go down, concludes nothing has
 * happened, and never notices the deletion. The quotation stays on the
 * other person's screen.
 *
 * So: different in either direction is a change. The first pulse of a
 * session is not a change — there is nothing yet to differ from, and
 * treating it as one would refetch everything immediately after the load
 * that just fetched everything.
 */
export function pulseChanged(held: Pulse | null, next: Pulse | null): boolean {
  if (!next) return false;
  if (!held) return false;
  return held.latest !== next.latest || held.rows !== next.rows;
}

/**
 * How long to wait before asking again.
 *
 * FOUR SECONDS WHILE SOMEBODY IS LOOKING. Fast enough that two people on
 * one deal see each other's work as it happens, slow enough that the query
 * — a handful of indexed max() lookups and some counts — is nothing beside
 * what the screen itself costs.
 *
 * NOTHING AT ALL WHEN NOBODY IS LOOKING. A hidden tab or a phone in a
 * pocket has no screen to update, and polling there is pure battery and
 * data. Coming back triggers an immediate check, so the first thing a
 * returning user sees is current.
 */
export const PULSE_MS = 4_000;
export const PULSE_HIDDEN_MS = 0;

export function intervalFor(visible: boolean): number {
  return visible ? PULSE_MS : PULSE_HIDDEN_MS;
}

/**
 * Read a pulse out of whatever the API returned.
 *
 * Defensive because this runs every few seconds for ever: a shape that
 * surprises it must not throw into a timer where nothing is waiting to
 * catch it. An unreadable pulse is "no information", which means "do not
 * refetch" — the slow backstop in useWorkspace still runs underneath.
 */
export function readPulse(data: unknown): Pulse | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const latest = r.latest == null ? null : String(r.latest);
  const rows = Number(r.rows);
  if (!Number.isFinite(rows)) return null;
  return { latest, rows };
}
