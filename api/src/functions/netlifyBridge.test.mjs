import { afterAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { createHmac } from "node:crypto";
import {
  FUNCTIONS_DIR, SCHEDULED, UNPORTED,
  bridge, functionNames, registerNetlifyFunctions, toEvent, toResponse,
} from "./netlifyBridge.mjs";
import { asService, closePool } from "../../lib/db.mjs";
import { forgetCatalog } from "../../lib/query.mjs";

const HAVE_DB = !!(process.env.PGCONNECTION_STRING || process.env.DATABASE_URL);
const d = HAVE_DB ? describe : describe.skip;

/** An Azure HttpRequest, which is Fetch-shaped. */
const request = (over = {}) => ({
  method: "POST",
  url: "http://localhost/api/submit-lead",
  headers: new Map(),
  text: async () => "{}",
  ...over,
});

describe("the functions directory", () => {
  /* api/netlify is a symlink to the repository's netlify/. A checkout that
     turned it into a text file — Windows without developer mode does this —
     would deploy an API with twenty-six routes missing and nothing to say
     so. This is that alarm. */
  it("resolves through the symlink", () => {
    expect(existsSync(FUNCTIONS_DIR)).toBe(true);
  });

  it("finds every handler", () => {
    const names = functionNames();
    expect(names).toHaveLength(68);
    /* The tax invoice on WhatsApp: the send, and the public address Meta
       downloads the PDF from. */
    expect(names).toContain("whatsapp-tax-invoice");
    expect(names).toContain("invoice-pdf");
    /* And the same for every other document template, now that sends go
       through the Sender relay and its header is a link rather than a
       Meta media id: the PDF is parked and Meta fetches it from here. */
    expect(names).toContain("wa-doc");
    /* And the one that proves the whole path works, without waiting for a
       customer to be the test. */
    expect(names).toContain("whatsapp-test-send");
    /* NOTE FOR WHOEVER ADDS THE NEXT HANDLER: this count is the whole
       point of the test — a handler that is not registered is a 404 in
       production and nothing else notices — so it has to be bumped in
       the same commit that adds the file, and NOT in a commit that
       merely expects one. */
    expect(names).toContain("requisition-send");
    expect(names).toContain("rfq-quote");
    /* The website link: the address the website posts events to, the one it
       asks for a customer's portal link, and the two the timer drives. */
    expect(names).toContain("webhook-receive");
    expect(names).toContain("portal-link");
    expect(names).toContain("website-pull");
    expect(names).toContain("website-quotes-push");
    /* One message per recipient, with the stored company profile attached. */
    expect(names).toContain("profile-send");
    /* WhatsApp: the address Meta calls, the one the browser calls, and the
       daily reminder run. */
    expect(names).toContain("whatsapp-webhook");
    /* What the WhatsApp Sender's AI agent may tell a customer about themselves. */
    expect(names).toContain("bot-lookup");
    expect(names).toContain("whatsapp-notify");
    expect(names).toContain("whatsapp-profile-send");
    expect(names).toContain("whatsapp-reminders-run");
    /* Renewals, 60/30/7 days out: one job for the customer's email, the
       customer's WhatsApp and the account owner's note. */
    expect(names).toContain("renewal-reminders-run");
    expect(names).toContain("submit-lead");
    expect(names).toContain("portal");
    /* The customer's own download of the document they were sent. */
    expect(names).toContain("portal-document");
    expect(names).toContain("followups-run");
    expect(names).toContain("payment-reminders-run");
    expect(names).toContain("payment-reminders-send");
    expect(names).toContain("payment-thanks-send");
    expect(names).toContain("quote-draft");
    expect(names).toContain("mail-inbox");
    /* The price book's monthly upload: it parses the .xlsx server-side and
       writes the rows as the signed-in Admin. */
    expect(names).toContain("price-list-upload");
    /* Tells the Admins a purchase order is waiting, and the person who
       raised it what was decided. The browser names no recipients.
       discount-approval-notify was its twin until the discount approvals
       were removed; it is gone, and the count above came down with it. */
    expect(names).toContain("po-approval-notify");
  });

  /* ── binary ─────────────────────────────────────────────────────────
     The bug that stopped Meta fetching a WhatsApp document header: the
     flag was ignored and the base64 itself was served as the PDF. */
  it("decodes a base64 body into real bytes", () => {
    const pdf = Buffer.from("%PDF-1.4\nhello");
    const out = toResponse({
      statusCode: 200,
      headers: { "content-type": "application/pdf" },
      body: pdf.toString("base64"),
      isBase64Encoded: true,
    });

    expect(Buffer.isBuffer(out.body)).toBe(true);
    /* Begins %PDF-, not "JVBERi". Anything else and Meta reports a media
       upload error while every header looks right. */
    expect(Buffer.compare(out.body, pdf)).toBe(0);
  });

  it("leaves a text body exactly as it is", () => {
    const out = toResponse({ statusCode: 200, body: '{"ok":true}' });
    expect(out.body).toBe('{"ok":true}');
  });

  it("does not decode text that merely looks like base64", () => {
    /* Without the flag, a handler means the string it returned. */
    const out = toResponse({ statusCode: 200, body: "payment", isBase64Encoded: false });
    expect(out.body).toBe("payment");
  });

  it("names the scheduled ones, and they exist", () => {
    const names = functionNames();
    for (const name of Object.keys(SCHEDULED)) expect(names).toContain(name);
  });

  /* THE ONE THAT WOULD BE EXPENSIVE. Netlify's cron has five fields;
     Azure's NCRONTAB has six, with SECONDS in front. Copying a Netlify
     schedule across unchanged turns "every five minutes" into "every five
     seconds" — which for the IndiaMART poller means a disabled API key
     within the minute, because their floor is five minutes and more than
     five calls in one gets the key suspended for a quarter of an hour. */
  it("gives every schedule six fields, not five", () => {
    for (const [name, schedule] of Object.entries(SCHEDULED)) {
      expect(schedule.trim().split(/\s+/), name).toHaveLength(6);
    }
  });

  it("keeps the intervals Netlify had", () => {
    expect(SCHEDULED["followups-run"]).toBe("0 0 4 * * *");
    expect(SCHEDULED["outreach-run"]).toBe("0 */2 * * * *");
    expect(SCHEDULED["indiamart-pull"]).toBe("0 */5 * * * *");
    /* THE WEBSITE LINK RUNS EVERY MINUTE, at second zero. Netlify had
       "* * * * *" for both; the same five fields here mean every SECOND,
       which is sixty runs a minute against the website and the database.
       Pinned explicitly rather than left to the six-field check above,
       because that check passes for "* * * * * *" too. */
    expect(SCHEDULED["website-pull"]).toBe("0 * * * * *");
    expect(SCHEDULED["website-quotes-push"]).toBe("0 * * * * *");
    /* Once a day. Five fields here would be once a MINUTE — 1,440 full
       crawls of 274 pages a day against our own website. */
    expect(SCHEDULED["catalogue-sync"]).toBe("0 20 3 * * *");
    /* Every minute at second zero, beside website-quotes-push. */
    expect(SCHEDULED["website-tickets-push"]).toBe("0 * * * * *");
  });
});

describe("the translation", () => {
  it("lowercases headers, because the handlers index into them", () => {
    /* `event.headers.authorization` against a Headers instance is
       undefined — silently — and the handler decides the caller is signed
       out. That is the bug this line prevents. */
    return toEvent(request({
      headers: new Map([["Authorization", "Bearer x"], ["Content-Type", "application/json"]]),
    })).then((event) => {
      expect(event.headers.authorization).toBe("Bearer x");
      expect(event.headers["content-type"]).toBe("application/json");
    });
  });

  it("accepts headers as a plain object too", async () => {
    const event = await toEvent(request({ headers: { Authorization: "Bearer y" } }));
    expect(event.headers.authorization).toBe("Bearer y");
  });

  it("parses the query string", async () => {
    const event = await toEvent(request({ url: "http://localhost/api/portal?token=abc&v=2" }));
    expect(event.queryStringParameters).toEqual({ token: "abc", v: "2" });
  });

  it("carries the method and the body", async () => {
    const event = await toEvent(request({ method: "post", text: async () => '{"a":1}' }));
    expect(event.httpMethod).toBe("POST");
    expect(event.body).toBe('{"a":1}');
  });

  it("does not read a body on GET, which some hosts refuse", async () => {
    let read = false;
    const event = await toEvent(request({
      method: "GET", text: async () => { read = true; return ""; },
    }));
    expect(event.body).toBeNull();
    expect(read).toBe(false);
  });

  it("passes a body through without re-encoding it", () => {
    /* Several handlers answer with HTML — the portal pages, the
       unsubscribe confirmation. Re-encoding would make those a quoted
       string in the browser. */
    const res = toResponse({ statusCode: 200, headers: { "Content-Type": "text/html" }, body: "<p>hi</p>" });
    expect(res.body).toBe("<p>hi</p>");
    expect(res.status).toBe(200);
    expect(res.headers["Content-Type"]).toBe("text/html");
  });

  it("does not crash on a handler that returned nothing", () => {
    expect(toResponse(undefined).status).toBe(500);
  });
});

describe("registration", () => {
  function fakeApp() {
    const http = new Map();
    const timer = new Map();
    return {
      app: {
        http: (name, config) => http.set(name, config),
        timer: (name, config) => timer.set(name, config),
      },
      http, timer,
    };
  }

  it("registers the HTTP ones as routes and the scheduled ones as timers", () => {
    const { app, http, timer } = fakeApp();
    const names = registerNetlifyFunctions(app);

    expect(names).toHaveLength(68);
    expect([...timer.keys()].sort()).toEqual(Object.keys(SCHEDULED).sort());
    expect(http.size).toBe(68 - Object.keys(SCHEDULED).length);
    /* A scheduled one must not ALSO be an HTTP route: on Netlify these were
       endpoints anyone could hit, and a public URL that sends a campaign is
       not something to carry across by accident. */
    for (const name of Object.keys(SCHEDULED)) expect(http.has(name)).toBe(false);
  });

  it("routes each function at its own name", () => {
    const { app, http } = fakeApp();
    registerNetlifyFunctions(app);
    expect(http.get("submit-lead").route).toBe("submit-lead");
    expect(http.get("submit-lead").authLevel).toBe("anonymous");
  });

  it("never routes anything under a path the Functions host reserves", () => {
    /* /api/admin-* is swallowed by the host's own admin API: team
       management answered 404/401 and never ran until it was moved. */
    const { app, http } = fakeApp();
    registerNetlifyFunctions(app);
    for (const [, cfg] of http) expect(cfg.route).not.toMatch(/^admin/i);
    expect(http.get("admin-users").route).toBe("team-accounts");
  });

  it("has nothing left unported — admin-users now runs on Azure", () => {
    expect(Object.keys(UNPORTED)).toEqual([]);
  });

  it("does not let one broken handler stop the others registering", () => {
    /* Imports happen on first call, not at registration. */
    const { app, http } = fakeApp();
    registerNetlifyFunctions(app);
    expect(http.size).toBeGreaterThan(20);
  });
});

/* -- THE ONE THAT MATTERS ---------------------------------------------
   An untouched handler, through the bridge, against a real database, with
   the service client underneath it instead of Supabase. If the swap in
   netlify/lib/auth.mjs is wrong, this is where it shows. */

d("a real handler, unchanged, on the Azure stack", () => {
  afterAll(async () => { await closePool(); });

  it("refuses an unauthenticated caller on a guarded endpoint", async () => {
    forgetCatalog();
    const res = await bridge("integration-status")(request({
      method: "POST", headers: new Map(), text: async () => "{}",
    }));
    /* Whatever it answers, it must not be a 500: a handler that fell over
       reaching for Supabase would show up here. */
    expect(res.status).not.toBe(500);
    expect([401, 403, 405]).toContain(res.status);
  });

  it("runs the public registration form end to end", async () => {
    forgetCatalog();
    const owner = "15151515-1515-1515-1515-151515151515";
    await asService(async (c) => {
      await c.query(`insert into auth.users (id, email, raw_user_meta_data)
        values ($1,'bridge@techzoid.in','{"name":"Bridge"}') on conflict (id) do nothing`, [owner]);
      const company = (await c.query(
        `select id from public.companies order by created_at limit 1`)).rows[0].id;
      await c.query(`insert into public.company_members (company_id, user_id, role)
        values ($1,$2,'Sales') on conflict do nothing`, [company, owner]);
      await c.query(`delete from public.customers where data->>'company' = 'Bridge Test Industries'`);
    });

    const res = await bridge("submit-lead")(request({
      url: "http://localhost/api/submit-lead",
      headers: new Map([["content-type", "application/json"]]),
      text: async () => JSON.stringify({
        refId: owner,
        company: "Bridge Test Industries",
        contact: "A Person",
        email: "someone@example.com",
        phone: "9000000000",
      }),
    }));

    /* UNCONDITIONAL. The first draft of this guarded the real assertion
       behind `if (res.status === 200)`, which meant a handler that refused
       the request passed the test silently — and it did refuse, because the
       payload named the wrong field. A test that only checks when it
       succeeds checks nothing. */
    expect(res.status).toBe(200);

    const saved = await asService(async (c) =>
      (await c.query(
        `select count(*)::int as n from public.customers where data->>'company' = 'Bridge Test Industries'`
      )).rows[0].n);
    expect(saved).toBe(1);

    await asService(async (c) => {
      await c.query(`delete from public.customers where data->>'company' = 'Bridge Test Industries'`);
    });
  });
});

describe("when the bridged handlers are not in the package", () => {
  /* The deployment that found this built its zip without `netlify/`, and
     the eager readdirSync took the WHOLE api down with it -- `/api/q`
     included, which does not go through this file at all. */
  it("registers none rather than throwing", () => {
    expect(() => functionNames("/no/such/directory")).not.toThrow();
    expect(functionNames("/no/such/directory")).toEqual([]);
  });

  it("still registers the real endpoints when the bridge finds nothing", () => {
    const http = new Map();
    const app = { http: (n, o) => http.set(n, o), timer: () => {} };
    expect(() => registerNetlifyFunctions(app, "/no/such/directory")).not.toThrow();
    expect(http.size).toBe(0);
  });
});
