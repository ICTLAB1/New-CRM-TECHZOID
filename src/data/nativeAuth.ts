/**
 * Signing in with Microsoft from inside the Android application.
 *
 * WHY THIS EXISTS AT ALL, when entraAuth.ts already signs people in.
 * MSAL's redirect flow navigates the page to login.microsoftonline.com and
 * back. Inside the app that page is a WebView, and Microsoft REFUSES to
 * authenticate in an embedded WebView — it shows "this browser or app may
 * not be secure" and stops. That is not Microsoft being awkward: an app
 * hosting the login page can read the password straight out of the form.
 * So the sign-in page has to be opened in the real browser, and the only
 * way back into an app from the real browser is a link the app registered.
 *
 * WHAT THIS IS. The plain OAuth 2.0 authorization code flow with PKCE, the
 * flow RFC 8252 prescribes for native apps, done in about two hundred
 * lines because there is nothing clever in it:
 *
 *   1. make a random secret (the verifier) and send its SHA-256 (the
 *      challenge) to Microsoft, in Chrome, along with a random `state`
 *   2. Microsoft sends a one-time code back to com.techzoidtechnologies
 *      .crm://auth, which Android hands to this app
 *   3. exchange the code for tokens, proving we are the same client by
 *      sending the verifier Microsoft never saw
 *
 * PKCE IS WHAT MAKES STEP 3 SAFE. A public app ships no client secret —
 * anybody can unzip an APK — so the code alone would be enough for a
 * malicious app that intercepted the redirect. The verifier never leaves
 * this process and never travels over the redirect, so an intercepted code
 * is worth nothing without it. S256 only: the spec still permits sending
 * the verifier in the clear as `plain`, which defeats the entire point.
 *
 * THE SAME TOKEN RULE AS THE WEB. The API accepts an ACCESS token issued
 * for its own scope and rejects the ID token with an audience mismatch
 * that reads like a configuration fault. See the header of entraAuth.ts —
 * the trap is identical here, and the scope below is what avoids it.
 */

export interface NativeAuthConfig {
  clientId: string;
  tenantId: string;
  /** The API's scope, e.g. `api://techzoid-crm/.default`. */
  apiScope: string;
  /** Must match the intent-filter in AndroidManifest.xml and Entra. */
  redirectUri: string;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  idToken: string;
}

/**
 * `offline_access` is the one that is easy to leave out and painful to
 * diagnose. Without it Microsoft issues an access token and no refresh
 * token, everything works for an hour, and then the app signs itself out
 * in the middle of someone's day with no way back but a full sign-in. The
 * browser never needed it because MSAL renews through a hidden iframe
 * against the session cookie; an app has no such cookie to lean on.
 *
 * `openid profile email` are what make the ID token carry a name and an
 * address to show in the corner. They are reserved scopes, so they may be
 * combined with a `/.default` resource scope, which ordinary scopes may
 * not.
 */
export function scopesFor(apiScope: string): string {
  return `${apiScope} offline_access openid profile email`;
}

const authority = (tenantId: string) =>
  `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0`;

/** base64url of raw bytes — no padding, no `+` or `/`, per RFC 7636. */
function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * A random string for a verifier or a `state`.
 *
 * crypto.getRandomValues, never Math.random. Math.random is seeded,
 * predictable and has no security claim whatsoever; a guessable verifier
 * hands back exactly the protection PKCE exists to give.
 */
export function randomString(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64url(buf);
}

/** The S256 challenge for a verifier. */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/**
 * Where to send the browser to start a sign-in.
 *
 * `prompt=select_account` for the same reason the web asks: without it the
 * phone signs in silently as whoever used it last, which on a shared
 * handset means one salesperson filing another's quotations.
 */
export function authorizeUrl(
  cfg: NativeAuthConfig,
  opts: { challenge: string; state: string },
): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: "code",
    redirect_uri: cfg.redirectUri,
    response_mode: "query",
    scope: scopesFor(cfg.apiScope),
    state: opts.state,
    code_challenge: opts.challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${authority(cfg.tenantId)}/authorize?${q.toString()}`;
}

export class AuthRedirectError extends Error {}

/**
 * Pull the one-time code out of the address Android handed back.
 *
 * THE STATE CHECK IS NOT A FORMALITY. It is the only thing standing
 * between this app and a code planted by something else on the phone: any
 * installed application can fire an intent at our scheme, and without this
 * the app would dutifully exchange an attacker's code and sign the user
 * into the attacker's account. An absent or empty state is therefore a
 * failure, not a match — comparing "" with "" would pass and is exactly
 * the shape this guard is here to refuse.
 */
export function parseRedirect(url: string, expectedState: string): string {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    throw new AuthRedirectError("The sign-in reply could not be read.");
  }

  const error = params.get("error");
  if (error) {
    const detail = params.get("error_description") || error;
    throw new AuthRedirectError(detail);
  }

  const state = params.get("state") ?? "";
  if (!expectedState || !state || state !== expectedState) {
    throw new AuthRedirectError("The sign-in reply did not match this request and was ignored.");
  }

  const code = params.get("code") ?? "";
  if (!code) throw new AuthRedirectError("The sign-in reply carried no code.");
  return code;
}

type Fetch = typeof fetch;

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

/**
 * Turn Microsoft's reply into a TokenSet.
 *
 * `expires_in` is seconds from now and is turned into a moment, because a
 * duration stored on disk starts lying the instant it is written.
 */
function tokensFrom(body: TokenResponse, now: number): TokenSet {
  if (body.error) throw new AuthRedirectError(body.error_description || body.error);
  if (!body.access_token) throw new AuthRedirectError("Microsoft returned no access token.");
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? "",
    idToken: body.id_token ?? "",
    expiresAt: now + (Number(body.expires_in) || 3600) * 1000,
  };
}

async function postToken(
  cfg: NativeAuthConfig,
  form: Record<string, string>,
  doFetch: Fetch,
  now: number,
): Promise<TokenSet> {
  const res = await doFetch(`${authority(cfg.tenantId)}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
  /* Read the body before looking at the status: Microsoft returns its real
     reason (expired code, wrong redirect, consent needed) in the body of a
     400, and reporting "400" instead of that reason is how an afternoon
     disappears. */
  let body: TokenResponse;
  try {
    body = (await res.json()) as TokenResponse;
  } catch {
    throw new AuthRedirectError(`Microsoft replied ${res.status} and nothing readable.`);
  }
  return tokensFrom(body, now);
}

/** Step 3: the code, plus the verifier Microsoft never saw. */
export function exchangeCode(
  cfg: NativeAuthConfig,
  opts: { code: string; verifier: string },
  doFetch: Fetch = fetch,
  now = Date.now(),
): Promise<TokenSet> {
  return postToken(cfg, {
    client_id: cfg.clientId,
    grant_type: "authorization_code",
    code: opts.code,
    redirect_uri: cfg.redirectUri,
    code_verifier: opts.verifier,
    scope: scopesFor(cfg.apiScope),
  }, doFetch, now);
}

/** Renew without the user seeing anything. */
export function refreshTokens(
  cfg: NativeAuthConfig,
  refreshToken: string,
  doFetch: Fetch = fetch,
  now = Date.now(),
): Promise<TokenSet> {
  return postToken(cfg, {
    client_id: cfg.clientId,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    scope: scopesFor(cfg.apiScope),
  }, doFetch, now);
}

/**
 * Is this token worth using, or should it be renewed first?
 *
 * A MINUTE OF SLACK, because the alternative is a token that passes this
 * check, spends four hundred milliseconds in flight and arrives expired.
 * The request then fails for a reason the user cannot act on and the app
 * looks broken at exactly the moment it was about to work.
 */
export function needsRefresh(set: Pick<TokenSet, "expiresAt">, now = Date.now()): boolean {
  return set.expiresAt - now <= 60_000;
}

/**
 * The payload of a JWT, without verifying it.
 *
 * READING IS NOT TRUSTING. Nothing here checks a signature, and nothing
 * here should: the API verifies the token it is sent, and that is the
 * check that decides anything. These claims are used to put a name in the
 * corner of the screen, which is the most a forged one could achieve.
 */
export function claimsOf(token: string | null): Record<string, unknown> {
  try {
    const part = String(token ?? "").split(".")[1] ?? "";
    if (!part) return {};
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The `oid` claim — the id the API links profiles by. */
export function objectIdOf(token: string | null): string {
  return String(claimsOf(token).oid ?? "");
}

/** The claims of an ID token, for the name and address to show. */
export function idClaims(idToken: string): { email: string; name: string } {
  const c = claimsOf(idToken);
  const email = String(c.preferred_username ?? c.email ?? "");
  return { email, name: String(c.name ?? email) };
}
