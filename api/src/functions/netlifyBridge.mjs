/**
 * The twenty-six Netlify functions, running on Azure unchanged.
 *
 * WHY A BRIDGE RATHER THAN TWENTY-SIX REWRITES. Every one of them exports
 * the same shape — `handler(event)` taking Netlify's v1 Lambda event and
 * returning `{ statusCode, headers, body }`. Azure's HttpRequest is
 * Fetch-shaped, which is a different shape but not a deeper one: the
 * translation is method, headers, query string, body, and back. Doing that
 * once, here, is a few dozen lines. Doing it twenty-six times by hand is a
 * few thousand, and between them these handlers are most of what the CRM
 * does that is not a screen — the follow-up sender, the campaign pacer, the
 * IndiaMART poller, the customer portal, the WhatsApp and email senders.
 * Each rewrite would be a chance to drop a check that nothing would catch.
 *
 * WHAT ACTUALLY CHANGED UNDERNEATH THEM is `netlify/lib/auth.mjs`:
 * `adminClient()` now returns the service client from `api/lib/serviceClient.mjs`
 * instead of a Supabase one, and `signedInUser()` verifies the bearer token
 * with `api/lib/identity.mjs` instead of asking Supabase Auth about it. The
 * handlers cannot tell, because the builder surface is the same one and a
 * verified user still has an `id`.
 *
 * THE ONE THAT DOES NOT COME ACROSS is `admin-users`, which calls Supabase's
 * user-management API to create, update and delete accounts. There is no
 * equivalent to port it to: user accounts are what moves to Entra ID, and
 * writing bcrypt hashes into `auth.users` in the meantime would be building
 * something to delete. It is listed below as unported rather than quietly
 * left out, and asking for it returns a plain 501 saying so.
 */

import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
/* api/src/functions -> api/netlify/functions, which is a symlink to the
   repository's own netlify/. `bridge.test.mjs` asserts it resolves, so a
   checkout that mangled the link fails the build rather than deploying an
   API with twenty-six routes missing. */
export const FUNCTIONS_DIR = join(here, "..", "..", "netlify", "functions");

/**
 * Handlers that need identity management and therefore wait for Entra ID.
 * Requested anyway, they answer 501 with a reason rather than 404, because
 * "not built yet" and "no such endpoint" are different problems for whoever
 * is reading the log.
 */
export const UNPORTED = {
  /* admin-users was here until it was rewritten for Entra ID: it now writes
     the Azure database directly and never asks for a password. */
};

/**
 * Handlers Azure runs on a timer rather than on a request.
 *
 * The schedules are Netlify's, kept to the minute. Azure's NCRONTAB has a
 * SECONDS FIELD IN FRONT, which is the one difference that matters and the
 * one that would silently turn "every five minutes" into "every five
 * seconds" if it were copied across unchanged.
 */
/**
 * Public routes that differ from the function's file name.
 *
 * THE FUNCTIONS HOST OWNS EVERY PATH THAT STARTS WITH "admin". Its own
 * management API lives there, so /api/admin-users never reached our code:
 * through the website it answered 404, called directly 401, and team
 * management (add, edit, remove a person) silently failed on Azure from the
 * day it moved. The handler keeps its name; only its address changes.
 */
export const ROUTES = {
  "admin-users": "team-accounts",
};

export const SCHEDULED = {
  /* Ticket state out to the website, every minute at second zero. FIVE
     fields here would mean every SECOND — sixty pushes a minute of the
     same tickets. netlify.toml carries the same schedule in Netlify's
     five. */
  "website-tickets-push": "0 * * * * *",
  /* The product catalogue, pulled from techzoidtechnologies.com. 03:20 UTC
     is 08:50 in India: after the website's overnight price updates and
     before the sales day, so the portal and the website agree all day.
     SIX FIELDS — the leading 0 is seconds. netlify.toml carries the same
     schedule in Netlify's five. */
  "catalogue-sync": "0 20 3 * * *",
  /* 04:00 UTC is 09:30 in India — a chaser should land at the start of a
     working day, not overnight. */
  "followups-run": "0 0 4 * * *",
  /* Payment Tracker reminders and the team's morning summary — also 09:30
     in India, five minutes after the follow-ups so the two never contend
     for the same mailbox at once. */
  "payment-reminders-run": "0 5 4 * * *",
  /* Every two minutes. The pacing lives in the rules, not in how often this
     runs, so running often makes a campaign responsive rather than faster. */
  "outreach-run": "0 */2 * * * *",
  /* Five minutes is IndiaMART's floor, not a preference: closer together
     earns 429, and more than five in a minute disables the key for fifteen. */
  "indiamart-pull": "0 */5 * * * *",
  /* The WhatsApp messages that go out on a date rather than on an
     action. 04:30 UTC is 10:00 in India, which is what the business asked
     for: a reminder about money that lands at 03:12 reads as a machine. */
  "whatsapp-reminders-run": "0 30 4 * * *",
  /* Renewal reminders, 60/30/7 days before a licence's term ends: the
     customer's email and WhatsApp and the account owner's note, from one
     job. 04:40 UTC is 10:10 in India — ten minutes after the WhatsApp
     chases, so the two never contend for the same mailbox or the same
     WhatsApp rate limit, and a salesperson's renewal digest arrives after
     the money chases rather than in the middle of them. */
  "renewal-reminders-run": "0 40 4 * * *",

  /* THE WEBSITE LINK, BOTH DIRECTIONS, EVERY MINUTE.
     "0 * * * * *" — at second zero of every minute. Netlify's own schedule
     for these was "* * * * *", five fields, and copying that across would
     read as "every second" here, which is the exact trap the comment above
     this table warns about. Sixty runs a minute against the website and
     the database, costing money and achieving nothing.

     A MINUTE IS THE POINT, not a default. The pull is the safety net under
     the website's own push: an enquiry the push lost — a redeploy, a blip,
     a secret rotated mid-day — is otherwise lost silently, and a lead
     answered in minutes is worth far more than one found at the end of the
     day. The push back is what makes a quotation visible in the customer's
     account while they are still reading the email that announced it. */
  "website-pull": "0 * * * * *",
  "website-quotes-push": "0 * * * * *",
};

/** Every function file present, by name. */
export function functionNames(dir = FUNCTIONS_DIR) {
  /* A MISSING DIRECTORY IS EMPTY, NOT FATAL.
     `readdirSync` throws when the path is not there, and this runs at
     registration — inside the module the Functions host imports first. One
     throw here and the host registers NOTHING: not the bridged handlers it
     was looking for, and not `/api/q` either, which has nothing to do with
     any of this. The symptom is a function app that deploys cleanly,
     reports Running, and answers 404 to every route, with the reason
     visible only in a log this deployment could not reach.

     Which is exactly what happened: the deployment package was built
     excluding `netlify/`, and the whole API disappeared. The care taken a
     few lines down -- importing each handler on first CALL so that one bad
     module cannot take out the other twenty-five -- was undone by reading
     the directory eagerly. */
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (err) {
    console.warn(`No bridged functions at ${dir} (${err?.code ?? err}); registering none.`);
    return [];
  }
  return entries
    .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))
    .map((f) => f.replace(/\.mjs$/, ""))
    .sort();
}

/* -- the translation -------------------------------------------------- */

/**
 * An Azure HttpRequest as the Netlify v1 event the handlers expect.
 *
 * Headers are lowercased into a plain object because that is what Netlify
 * gave them and what they index into directly — `event.headers.authorization`
 * against a Headers instance is undefined, silently, and the handler decides
 * the caller is signed out.
 */
export async function toEvent(request) {
  const headers = {};
  if (request.headers?.forEach) {
    request.headers.forEach((value, key) => { headers[String(key).toLowerCase()] = value; });
  } else if (request.headers) {
    for (const [key, value] of Object.entries(request.headers)) {
      headers[String(key).toLowerCase()] = value;
    }
  }

  const url = new URL(request.url ?? "http://localhost/");
  const queryStringParameters = {};
  for (const [key, value] of url.searchParams.entries()) queryStringParameters[key] = value;

  /* A GET or HEAD has no body to read, and asking for one on some hosts
     throws rather than returning empty. */
  const method = String(request.method ?? "GET").toUpperCase();
  const body = method === "GET" || method === "HEAD" ? null : await request.text();

  return {
    httpMethod: method,
    headers,
    body,
    queryStringParameters,
    path: url.pathname,
    rawUrl: url.toString(),
    isBase64Encoded: false,
  };
}

/** A Netlify v1 result as an Azure HttpResponseInit. */
export function toResponse(result) {
  if (!result || typeof result !== "object") {
    return { status: 500, jsonBody: { error: "The handler returned nothing." } };
  }
  /* ── BINARY ──────────────────────────────────────────────────────────
     A Netlify v1 handler returns binary as base64 text with
     `isBase64Encoded: true`; the flag is the only thing distinguishing it
     from a handler that genuinely means to send that text. Passing the
     string through unchanged serves the BASE64 ITSELF, under whatever
     content-type the handler asked for.

     That is not a theoretical bug. It is why Meta could not fetch a
     WhatsApp document header: /api/wa-doc answered 200 with
     `content-type: application/pdf` and a body of ASCII base64 rather
     than bytes beginning `%PDF-`, and Meta reported error 131053,
     "Media upload error". Everything looked correct from the outside —
     right status, right content-type, plausible length — which is what
     made it worth a comment rather than a one-line fix.

     Content-Length is deliberately not set here: Azure derives it from
     the Buffer, and a stale value copied from the base64 string would be
     a third longer than the body and truncate the file. */
  const body = result.isBase64Encoded && typeof result.body === "string"
    ? Buffer.from(result.body, "base64")
    : result.body ?? "";

  return {
    status: result.statusCode ?? 200,
    headers: result.headers ?? {},
    /* `body` and not `jsonBody`: these handlers have already serialised, and
       some of them answer with HTML — the portal pages, the unsubscribe
       confirmation. Re-encoding would turn those into a quoted string. */
    body,
  };
}

/**
 * Wrap one handler module as an Azure handler.
 *
 * The module is imported on first call rather than at registration, so one
 * handler with a bad import does not stop the other twenty-five from being
 * registered — and the log says which one.
 */
export function bridge(name, dir = FUNCTIONS_DIR) {
  let loaded = null;

  return async function handle(request, context) {
    const refused = UNPORTED[name];
    if (refused) return { status: 501, jsonBody: { error: refused } };

    try {
      if (!loaded) loaded = await import(pathToFileURL(join(dir, `${name}.mjs`)).href);
      const event = await toEvent(request);
      return toResponse(await loaded.handler(event, context));
    } catch (err) {
      /* The handler's own errors are its business — it has already decided
         what to tell the caller. This is for the ones it did not catch, and
         the detail goes to the log, never into the body. */
      /* BOUND, not plucked off the object. `context.error` reads a private
         field on the InvocationContext, so calling it detached throws
         "Cannot read private member from an object whose class did not
         declare it" — from inside the catch, which then replaces the real
         error with that one. website-quotes-push failed 179 times out of
         179 and every single log line said the TypeError instead of the
         import error that actually caused it. */
      const log = typeof context?.error === "function"
        ? (...args) => context.error(...args)
        : console.error;
      try {
        log(`${name} failed:`, err?.stack ?? err);
      } catch {
        /* Never let logging a failure become the failure. */
        console.error(`${name} failed:`, err?.stack ?? err);
      }
      return { status: 500, jsonBody: { error: "Something went wrong." } };
    }
  };
}

/**
 * Register every function on a Functions app.
 *
 * `app` is passed in rather than imported so this can be tested without the
 * Functions host — see `bridge.test.mjs`.
 */
export function registerNetlifyFunctions(app, dir = FUNCTIONS_DIR) {
  const names = functionNames(dir);

  for (const name of names) {
    const schedule = SCHEDULED[name];
    if (schedule) {
      /* A scheduled function on Netlify was still an HTTP endpoint that
         Netlify called. Here the timer is the trigger, and there is no
         request — so it is handed one, with the method the handlers expect. */
      app.timer(name, {
        schedule,
        handler: (_timer, context) => bridge(name, dir)(
          { method: "POST", headers: {}, url: `http://timer/${name}`, text: async () => "{}" },
          context,
        ),
      });
      continue;
    }

    app.http(name, {
      methods: ["GET", "POST", "OPTIONS"],
      authLevel: "anonymous",
      route: ROUTES[name] ?? name,
      handler: bridge(name, dir),
    });
  }

  return names;
}
