/**
 * Knowing whether there is a connection — and nothing more.
 *
 * THIS FILE USED TO KEEP THE WHOLE WORKSPACE ON THE DEVICE. It held the
 * last customers, quotations, orders and prices in IndexedDB so the CRM
 * opened on a train or in a basement car park, and it held what had changed
 * since as a diff to upload when the signal returned.
 *
 * That is gone, by decision: the CRM is online only. Two reasons, and the
 * second is the one that mattered.
 *
 *   NOTHING OF THE BUSINESS IS LEFT ON A HANDSET. No customer list, no
 *   pipeline, no price book sitting in the browser storage of a phone that
 *   can be lost or sold.
 *
 *   AND NO SECOND COPY OF THE TRUTH. A queued change uploads whenever the
 *   signal comes back — an hour later, in a pocket, with nobody looking —
 *   and overwrites whatever a colleague did in between. On a shared
 *   pipeline that is how one person's edit silently undoes another's. A
 *   save that is refused while the person is still looking at the screen
 *   costs them a retry; one that lands silently an hour later costs
 *   somebody else their work.
 *
 * What is still kept here is small and is not the workspace: who was signed
 * in, which company is on screen, and a saved view or two. It is what stops
 * the app asking "who are you" on every load. None of it lets anyone read a
 * customer, and none of it lets anyone write anything without a connection.
 *
 * The rest of this file is connection state: is there a network, did this
 * particular failure come from losing it, and what the banner should say.
 */

/** Is the device offline right now, as far as the browser knows? */
export const isOffline = (): boolean =>
  typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * Did this fail because the network is gone, rather than because the
 * server said no? Only the first may be queued and retried; a refusal
 * (no permission, a rule broken) must still be shown to the person.
 */
export function isNetworkError(err: unknown): boolean {
  if (isOffline()) return true;
  const msg = String((err as { message?: string })?.message ?? err ?? "").toLowerCase();
  return err instanceof TypeError
    || /failed to fetch|networkerror|network request failed|load failed|couldn't reach|timed? ?out|offline/.test(msg);
}

/** True when running as an installed app (home-screen icon), not a tab. */
export function isInstalledApp(): boolean {
  if (typeof window === "undefined") return false;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone || (typeof matchMedia === "function" && matchMedia("(display-mode: standalone)").matches);
}

/* ── small things kept in localStorage: who was signed in, which company ── */

export function remember(key: string, value: unknown): void {
  try { localStorage.setItem("tz." + key, JSON.stringify(value)); } catch { /* ignore */ }
}

export function recall<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem("tz." + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/* ── what the banner shows: changes waiting, when last synced ─────────── */

export interface SyncStatus { pending: number; syncedAt: number | null; uploading: boolean }
let status: SyncStatus = { pending: 0, syncedAt: null, uploading: false };
const listeners = new Set<() => void>();
export function publishSync(next: Partial<SyncStatus>): void {
  const merged = { ...status, ...next };
  if (merged.pending === status.pending && merged.syncedAt === status.syncedAt && merged.uploading === status.uploading) return;
  status = merged;
  listeners.forEach((l) => l());
}
export const subscribeSync = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getSync = (): SyncStatus => status;
