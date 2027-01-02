/**
 * Where a signed-in customer's session lives in their browser.
 *
 * ── localStorage, AND WHY NOT A COOKIE ───────────────────────────────
 *
 * A cookie would be the better answer if this were a server-rendered
 * site: HttpOnly keeps it away from any script, which is the main
 * defence against a session being read by injected code. This is a
 * static front end talking to functions on another path — the token has
 * to be readable by the script in order to be put in the request, so
 * HttpOnly is not available and a cookie would buy nothing while adding
 * CSRF to the list of things to get right.
 *
 * What that costs is real and worth stating: script that runs on this
 * page can read the session. The mitigations are that the portal renders
 * no customer-supplied HTML, the session expires on its own, and an
 * admin resetting the password ends every session at once.
 *
 * ── IT IS NEVER PUT IN A URL ─────────────────────────────────────────
 *
 * A session in an address bar ends up in browser history, in a
 * screenshot, in a pasted "here's the page I'm looking at", and in the
 * referrer header of anything the page links to. The portal link in a
 * quotation is in a URL because it has to travel in an email; a session
 * never has to, so it never does.
 */

const KEY = "techzoid.portal.session";

export interface StoredSession {
  token: string;
  /** ISO. Read before using, so an expired one never causes a request. */
  expiresAt: string;
  company: string;
}

/** Storage can throw — private mode, a full quota, a blocked origin. */
function safeStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession): void {
  const store = safeStorage();
  if (!store) return;
  try {
    store.setItem(KEY, JSON.stringify(session));
  } catch {
    /* A customer whose browser refuses storage is signed in for this
       page view and asked again next time. Worse than remembering
       them, better than an error they cannot act on. */
  }
}

/**
 * The stored session, if there is a usable one.
 *
 * AN EXPIRED SESSION IS DROPPED HERE rather than sent to the server.
 * Nothing is gained by asking, and the answer would be the same.
 */
export function readSession(): StoredSession | null {
  const store = safeStorage();
  if (!store) return null;

  let raw: string | null = null;
  try {
    raw = store.getItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    const token = String(parsed?.token ?? "").trim();
    const expiresAt = String(parsed?.expiresAt ?? "").trim();
    if (!token || !expiresAt) return null;

    const at = new Date(expiresAt).getTime();
    if (!Number.isFinite(at) || at <= Date.now()) {
      clearSession();
      return null;
    }
    return { token, expiresAt, company: String(parsed?.company ?? "") };
  } catch {
    /* Something else wrote to this key, or it was truncated. Throw it
       away rather than carry a half-session around. */
    clearSession();
    return null;
  }
}

export function clearSession(): void {
  const store = safeStorage();
  if (!store) return;
  try {
    store.removeItem(KEY);
  } catch {
    /* Nothing useful to do. */
  }
}

/** Is this the customer sign-in page? */
export const isCustomerLoginUrl = (url: { pathname?: string }): boolean =>
  /^\/login\/?$/i.test(url.pathname ?? "");
