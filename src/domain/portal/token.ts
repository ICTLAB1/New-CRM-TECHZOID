/**
 * The secret in a portal link, and the link itself.
 *
 * MINTED IN THE BROWSER, on purpose. The obvious design has a server generate
 * the token and hand it back, and it is worse in a way that is easy to miss:
 * the plaintext then exists in a response body, which means it exists in
 * whatever logs, proxies and error reporters sit between the two — and a
 * portal token in a log is a portal token somebody can use. Generated here,
 * the secret exists in exactly two places for its whole life: the salesperson's
 * clipboard, and the customer's inbox. What goes to the database is its
 * SHA-256, which is useless to anybody who steals it.
 */

/* ── 16 BYTES, NOT 32: A LINK SOMEBODY CAN READ OUT ──────────────────
   Asked for: "make customer account link short."

   43 characters of token made a link of about 71, which wraps in an
   email, breaks across lines in WhatsApp, and cannot be read down a
   phone. 16 bytes is 22 characters and a link of about 50 — it fits on
   one line everywhere it is sent.

   128 BITS IS STILL FAR BEYOND GUESSING. An attacker would have to try
   2^127 tokens on average. Every attempt is an HTTPS request against a
   rate limiter, and the link expires in 30 days; at a million guesses a
   second — which this endpoint does not permit — the expected time to
   one hit is longer than the universe has existed. The 256-bit version
   was not protecting against anything the 128-bit one does not.

   OLDER LINKS KEEP WORKING. The shape check below still accepts up to
   128 characters, so every 43-character token already in customers'
   inboxes resolves exactly as before. */
const TOKEN_BYTES = 16;

/** Matches netlify/lib/portalToken.mjs. If those two disagree about the
 *  alphabet or the length, every link fails at once — which is the right way
 *  for a disagreement between them to show up. */
const TOKEN_RE = /^[A-Za-z0-9_-]{22,128}$/;

/* ── THE SUPPLIER'S LINK IS STILL THE LONG KIND ──────────────────────
   Shortening the CUSTOMER's link relaxed the shape check to 22. The RFQ
   link is minted at 24 bytes — 32 characters — by requisitionSend.mjs
   and was not shortened, so reading it through the relaxed rule would
   accept eleven characters fewer than anything that link can contain.

   That is not a way in on its own: a caller still needs a string whose
   SHA-256 matches a stored row. But a shape check exists to throw out
   nonsense before the database is asked, and one looser than its own
   minter has stopped doing its job. Two minters, two rules. */
const RFQ_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export const looksLikeToken = (value: string): boolean => TOKEN_RE.test(value ?? "");

/** The same check for a supplier's quoting link, which is longer. */
export const looksLikeQuotingToken = (value: string): boolean => RFQ_TOKEN_RE.test(value ?? "");

/** 16 bytes from the platform CSPRNG, url-safe base64, no padding: 22
 *  characters, 128 bits. Not a uuid — a v4 uuid carries 122 bits and reads
 *  like an identifier rather than a secret, and this is a secret. */
export function newPortalToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** SHA-256, lowercase hex — the exact value the database column expects and
 *  the server recomputes on every request. */
export async function hashPortalToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Whether this URL is a portal link AT ALL, valid or not.
 *
 * Deliberately separate from whether the token is any good, and the
 * separation is the whole point. A mail client that wraps a long URL across
 * two lines — which they do constantly — delivers a truncated `?portal=Xk3p_Q`
 * to somebody who then needs to be told to ask for a fresh link. Routing on
 * validity instead of presence sent that person to a SIGN-IN SCREEN for a CRM
 * they have no account for, which is precisely the thing the public routes
 * exist to prevent. Found by opening a broken link and looking at it.
 *
 * So: presence decides the route, and the page decides what to say.
 */
export const isPortalUrl = (url: { pathname?: string; search: string }): boolean =>
  new URLSearchParams(url.search).has("portal") || PATH_RE.test(url.pathname ?? "");

/** The short shape: /p/<token>. Matched loosely on purpose — the same rule
 *  as the query form, where PRESENCE decides the route and the page decides
 *  what to say about a token that is broken. */
const PATH_RE = /^\/p\/([^/?#]*)\/?$/;

/** The token out of a URL, or "" when there isn't a usable one. A malformed
 *  token never becomes a network request — the page says "ask for a fresh
 *  link" without asking the server about a string that cannot be one. */
export function readPortalToken(url: { pathname?: string; search: string }): string {
  const query = (new URLSearchParams(url.search).get("portal") ?? "").trim();
  if (looksLikeToken(query)) return query;
  const path = decodeURIComponent(PATH_RE.exec(url.pathname ?? "")?.[1] ?? "").trim();
  return looksLikeToken(path) ? path : "";
}

/**
 * The link to send.
 *
 * SHORT SHAPE, and the query form kept for good. Every link already issued
 * is in a customer's inbox: `?portal=` resolves for ever, and the only thing
 * that changes is what a new one looks like. The same promise the lead links
 * made when they shortened — see domain/leads/link.ts.
 *
 * `base` is normally the CRM's own origin. It can be a host of the company's
 * own instead, so the link a customer is sent carries their supplier's
 * domain rather than wherever the CRM happens to be hosted; that host has to
 * serve this same app, which is a DNS record and a custom domain on the site,
 * not a code change.
 */
export function portalLink(base: string, token: string): string {
  const root = String(base ?? "").trim().replace(/\/+$/, "");
  /* A host typed without a scheme — "portal.example.com" — is a host, not a
     relative path. Left alone it would produce "portal.example.com/p/..",
     which a browser resolves against the CRM's own origin. */
  const origin = root && !/^https?:\/\//i.test(root) ? `https://${root}` : root;
  return `${origin}/p/${token}`;
}

/**
 * The onboarding form's own shape: /f/<token>.
 *
 * A SEPARATE PATH RATHER THAN A FLAG ON THE SAME ONE, so the page knows
 * which endpoint to ask before it asks anything. The alternative — try the
 * documents endpoint, and on "not valid" try the form one — means every
 * genuinely broken link makes two requests and every form link makes two,
 * and it puts the decision in the hands of a reply rather than the address.
 *
 * It is not a security boundary: the server checks the purpose against the
 * database whichever door the token arrives at (lib/portalToken.mjs). This
 * is about which page to draw.
 */
const FORM_RE = /^\/f\/([^/?#]*)\/?$/;

export const isOnboardingUrl = (url: { pathname?: string; search: string }): boolean =>
  new URLSearchParams(url.search).has("onboarding") || FORM_RE.test(url.pathname ?? "");

export function readOnboardingToken(url: { pathname?: string; search: string }): string {
  const query = (new URLSearchParams(url.search).get("onboarding") ?? "").trim();
  if (looksLikeToken(query)) return query;
  const path = decodeURIComponent(FORM_RE.exec(url.pathname ?? "")?.[1] ?? "").trim();
  return looksLikeToken(path) ? path : "";
}

/**
 * The vendor's quoting page: /rfq/<token>.
 *
 * ITS OWN PATH, like the onboarding form's, so the page knows which
 * endpoint to ask before it asks anything — and so "what can a stranger
 * reach" stays a list of paths somebody can read.
 *
 * NOT A SECURITY BOUNDARY. The server resolves the token against
 * requisition_vendors whichever door it arrives at; this only decides
 * which page to draw. A vendor's link reaches that vendor's form and
 * nothing else because of the row it resolves to, not because of this.
 */
const RFQ_RE = /^\/rfq\/([^/?#]*)\/?$/;

export const isQuotingUrl = (url: { pathname?: string; search: string }): boolean =>
  new URLSearchParams(url.search).has("rfq") || RFQ_RE.test(url.pathname ?? "");

export function readQuotingToken(url: { pathname?: string; search: string }): string {
  const query = (new URLSearchParams(url.search).get("rfq") ?? "").trim();
  if (looksLikeQuotingToken(query)) return query;
  const path = decodeURIComponent(RFQ_RE.exec(url.pathname ?? "")?.[1] ?? "").trim();
  return looksLikeQuotingToken(path) ? path : "";
}

export function quotingLink(base: string, token: string): string {
  const root = String(base ?? "").trim().replace(/\/+$/, "");
  const origin = root && !/^https?:\/\//i.test(root) ? `https://${root}` : root;
  return `${origin}/rfq/${token}`;
}

export function onboardingLink(base: string, token: string): string {
  const root = String(base ?? "").trim().replace(/\/+$/, "");
  const origin = root && !/^https?:\/\//i.test(root) ? `https://${root}` : root;
  return `${origin}/f/${token}`;
}

/** How long a new link lasts unless somebody chooses otherwise. Thirty days
 *  covers the life of a quotation and its follow-ups; a link that outlives the
 *  deal it was issued for is a credential nobody is thinking about any more. */
export const DEFAULT_PORTAL_DAYS = 30;
export const PORTAL_DURATIONS = [7, 30, 90, 365] as const;

/** What a portal link opens. See supabase/076 and lib/portalToken.mjs. */
export type PortalPurpose = "documents" | "onboarding";

export interface PortalTokenRow {
  id: string;
  customerId: string;
  label: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  viewCount: number;
  /** Rows written before supabase/076 have none; they are documents links,
   *  which was the only kind there was. */
  purpose?: PortalPurpose;
}

export type PortalLinkState = "live" | "revoked" | "expired";

export function linkState(row: Pick<PortalTokenRow, "revokedAt" | "expiresAt">, now = Date.now()): PortalLinkState {
  if (row.revokedAt) return "revoked";
  if (row.expiresAt && new Date(row.expiresAt).getTime() <= now) return "expired";
  return "live";
}
