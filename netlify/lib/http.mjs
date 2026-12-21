/**
 * HTTP plumbing shared by every function.
 *
 * Three rules live here so no handler has to remember them:
 *   · CORS is locked to the site's own origin, not "*"
 *   · responses never carry an internal error message
 *   · every response says it must not be cached
 */

/** Origins allowed to call the authenticated functions. */
function allowedOrigins() {
  const configured = (process.env.ALLOWED_ORIGINS || process.env.APP_URL || process.env.URL || "")
    .split(",").map((o) => o.trim()).filter(Boolean);
  /* Netlify sets URL and DEPLOY_PRIME_URL; both are legitimate. */
  if (process.env.DEPLOY_PRIME_URL) configured.push(process.env.DEPLOY_PRIME_URL);
  return configured;
}

/**
 * CORS headers for a request.
 *
 * v1 answered every function with `Access-Control-Allow-Origin: *`. These
 * endpoints take a bearer token in a header, which a browser will send
 * cross-origin without credentials mode — so "*" let any page on the internet
 * script a call with a token it had obtained. Echoing only a configured
 * origin costs nothing and closes that.
 *
 * With nothing configured it falls back to "*", because a half-deployed site
 * that cannot call its own API is worse than the risk — but the diagnostics
 * endpoint reports the fallback so an admin can see it.
 */
export function corsHeaders(event, methods = "POST, OPTIONS") {
  const origin = (event?.headers?.origin || event?.headers?.Origin || "").trim();
  const allowed = allowedOrigins();
  const allowOrigin = allowed.length === 0 ? "*" : allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": methods,
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
}

export const isOriginLocked = () => allowedOrigins().length > 0;

export const json = (event, statusCode, payload, methods) => ({
  statusCode,
  headers: corsHeaders(event, methods),
  body: JSON.stringify(payload),
});

/**
 * An error the caller can act on.
 *
 * `message` is written for a person and is safe to show. Anything internal —
 * a stack, a provider's raw response, a connection string — goes to the
 * function log and never into the body. v1 returned `err.message` straight to
 * the client from five different handlers.
 */
export function fail(event, statusCode, message, internal, methods) {
  if (internal) console.error("[" + statusCode + "]", internal);
  return json(event, statusCode, { error: message }, methods);
}

/**
 * Standard preflight / method guard. Returns a response, or null to continue.
 *
 * `method` is ONE method or SEVERAL, written the way the Allow header
 * writes them: "POST", "GET, POST", or ["GET", "POST"].
 *
 * IT USED TO BE ONE METHOD, COMPARED WITH `!==`, and "GET, POST" read as a
 * method by that name — so a handler that answered both refused every
 * request with 405 and no test caught it, because the handlers' own tests
 * call them past this point. The supplier quoting page went to production
 * that way and could not load at all. Spelling a list is the natural
 * thing to write here, so it is now the thing that works.
 */
export function guard(event, method = "POST", methods) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: corsHeaders(event, methods), body: "" };
  }
  const allowed = (Array.isArray(method) ? method : String(method).split(","))
    .map((m) => String(m).trim().toUpperCase())
    .filter(Boolean);
  if (!allowed.includes(String(event.httpMethod || "").toUpperCase())) {
    return fail(event, 405, "Method not allowed", null, methods);
  }
  return null;
}

/** Parse a JSON body without throwing on rubbish. */
export function readJson(event) {
  try {
    return JSON.parse(event.body || "{}");
  } catch {
    return null;
  }
}

/** The caller's IP, as far as the platform will tell us. */
export function clientIp(event) {
  const h = event.headers || {};
  const fwd = h["x-nf-client-connection-ip"] || h["x-forwarded-for"] || "";
  return String(fwd).split(",")[0].trim() || "unknown";
}

/**
 * The caller's IP as a value an `inet` column will actually take, or null.
 *
 * ── THE BUG THIS EXISTS FOR, FOUND IN PRODUCTION ─────────────────────
 *
 * `clientIp` is written for the RATE LIMITER, where the value is only a
 * key and "unknown" is a perfectly good one. Three tables store it in an
 * `inet` column instead, and Postgres rejects anything that is not an
 * address — so the whole insert failed and the customer was told "That
 * didn't save. Please try again.", however many times they tried.
 *
 * Two values get there. "unknown", whenever neither header is present.
 * And "49.37.1.2:56789" — Azure puts the PORT on X-Forwarded-For, which
 * Netlify does not, so this only broke once the site moved. Both were
 * proved against a real Postgres, not reasoned about.
 *
 * A LOST IP MUST NEVER COST A SUBMISSION. The address is a note about
 * who sent something; the answers are the thing somebody typed out. So
 * anything unrecognisable becomes null and the row is written.
 */
export function clientIpForInet(event) {
  const raw = clientIp(event);
  if (!raw || raw === "unknown") return null;
  /* Azure appends :port to IPv4 here. An IPv6 address has colons of its
     own, so only a single trailing :digits is taken off. */
  const bare = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(raw)?.[1] ?? raw;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  if (v4) return v4.slice(1).every((n) => Number(n) <= 255) ? bare : null;
  /* IPv6, loosely: hex groups and colons, optionally bracketed as a URL
     writes it. Postgres is the real judge; this only keeps obvious
     rubbish out of a column that would otherwise refuse the whole row. */
  const v6 = bare.replace(/^\[|\]$/g, "");
  return /^[0-9a-f:]+$/i.test(v6) && v6.includes(":") ? v6 : null;
}
