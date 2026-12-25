import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import {
  approvedTemplates, forgetApprovedTemplates,
  FOOTER_NOTICE, FOOTER_REPLY,
  TEMPLATES, TEMPLATE_NAMES, buildParams, checkTemplate, fillBody, metaError,
  readApprovedTemplates, waDate, waList, waMoney, waText,
} from "./whatsappTemplates.mjs";

/** For the child process below, which imports this module on its own. */
const TEMPLATES_URL = new URL("./whatsappTemplates.mjs", import.meta.url).href;

/**
 * These rules decide what a customer reads, and the failures they prevent
 * are all silent ones: a message Meta refuses for an empty blank, a line
 * break Meta will not take, or two parameters in the wrong order putting
 * somebody else's invoice number in front of the wrong company.
 */

describe("the formats the business asked for", () => {
  it("writes a date as 15 Nov 2026", () => {
    expect(waDate("2026-11-15")).toBe("15 Nov 2026");
    expect(waDate("2026-01-05")).toBe("5 Jan 2026");
  });

  it("reads a date whether it came with a time on it or not", () => {
    expect(waDate("2026-11-15T09:30:00.000Z")).toBe("15 Nov 2026");
    expect(waDate(new Date("2026-11-15T00:00:00"))).toBe("15 Nov 2026");
  });

  it("does not shift a date across a day boundary", () => {
    expect(waDate("2026-03-01")).toBe("1 Mar 2026");
    expect(waDate("2026-12-31")).toBe("31 Dec 2026");
  });

  it("STILL does not shift it on a machine that is not on UTC", () => {
    /* `new Date("2026-03-01")` is midnight UTC, which on a host behind UTC
       is the evening of 28 February — so a renewal reminder for the 1st
       goes out saying the 28th. This container runs on UTC and cannot see
       that, so the rule is pinned where it bites: in a child process with
       the clock somewhere else. Without the explicit time in waDate, this
       assertion fails with "28 Feb 2026". */
    const read = (tz) => execFileSync(
      process.execPath,
      ["--input-type=module", "-e",
        `import { waDate } from ${JSON.stringify(TEMPLATES_URL)};`
        + ` process.stdout.write(waDate("2026-03-01"));`],
      { env: { ...process.env, TZ: tz }, encoding: "utf8" },
    );

    expect(read("America/New_York")).toBe("1 Mar 2026");
    expect(read("Asia/Kolkata")).toBe("1 Mar 2026");
    expect(read("Pacific/Kiritimati")).toBe("1 Mar 2026");
  });

  it("hands back something rather than nothing for rubbish", () => {
    expect(waDate("not a date")).toBe("not a date");
    expect(waDate("")).toBe("");
  });

  it("writes money the Indian way, without a symbol or paise", () => {
    expect(waMoney(118000)).toBe("1,18,000");
    expect(waMoney(1500)).toBe("1,500");
    expect(waMoney(10000000)).toBe("1,00,00,000");
  });

  it("keeps real paise and drops imaginary ones", () => {
    expect(waMoney(1180.5)).toBe("1,180.50");
    expect(waMoney(118000.004)).toBe("1,18,000");
  });
});

describe("what Meta will not accept in a blank", () => {
  it("flattens a line break, which fails the whole message", () => {
    expect(waText("Microsoft 365 E3\nVisio Plan 2")).toBe("Microsoft 365 E3, Visio Plan 2");
    expect(waText("a\tb")).toBe("a, b");
    expect(waText("a\r\n\r\nb")).toBe("a, b");
  });

  it("collapses a run of spaces", () => {
    expect(waText("Dell     Latitude")).toBe("Dell Latitude");
  });

  it("never leaves a trailing or doubled comma behind", () => {
    expect(waText("\n\nAcme\n\n")).toBe("Acme");
    expect(waText("a,\n,b")).toBe("a, b");
  });

  it("trims a very long value rather than letting Meta refuse it", () => {
    const long = waText("x".repeat(500));
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("a list of items on one line", () => {
  const items = [
    { desc: "Microsoft 365 E3", qty: 10 },
    { desc: "Visio Plan 2", qty: 2 },
    { desc: "Power BI Pro", qty: 1 },
    { desc: "Acrobat Pro", qty: 4 },
  ];

  it("names three and counts the rest", () => {
    expect(waList(items)).toBe("Microsoft 365 E3 ×10, Visio Plan 2 ×2, Power BI Pro and 1 more item");
  });

  it("says nothing about a quantity of one", () => {
    expect(waList([{ desc: "Acrobat Pro", qty: 1 }])).toBe("Acrobat Pro");
  });

  it("pluralises the remainder", () => {
    expect(waList([...items, { desc: "Windows Server", qty: 1 }])).toContain("and 2 more items");
  });

  it("takes plain strings too, and survives an empty list", () => {
    expect(waList(["Acrobat", "Visio"])).toBe("Acrobat, Visio");
    expect(waList([])).toBe("");
    expect(waList(null)).toBe("");
  });
});

describe("filling the blanks in order", () => {
  it("puts every fact in the position its template expects", () => {
    const { values } = buildParams("payment_overdue_reminder", {
      customer: "Acme Industries",
      invoiceNo: "TZ/INV/26-27/0042",
      /* Already carries its currency, because factsFor() formats it. */
      amount: "INR 1,18,000",
      dueOn: "2026-11-15",
      daysOverdue: 8,
    });
    expect(values).toEqual(["Acme Industries", "TZ/INV/26-27/0042", "INR 1,18,000", "15 Nov 2026", "8"]);
  });

  it("REPORTS an empty blank rather than inventing something to fill it", () => {
    /* "param text cannot be empty" fails the send outright — so a blank
       with nothing behind it used to be filled with a stand-in phrase, and
       a customer could read "your quotation (number to follow) is ready".
       Now the hole is named and the sender refuses to send at all. */
    for (const name of TEMPLATE_NAMES) {
      const { values, missing } = buildParams(name, {});
      expect(values).toHaveLength(TEMPLATES[name].params.length);
      expect(missing).toEqual(TEMPLATES[name].params.map((p) => p.key));
    }
  });

  /* MONEY MUST ARRIVE WITH ITS CURRENCY, OR NOT AT ALL.
     This business invoices in INR, USD and AED. "4,500" against a dirham
     invoice is a figure the customer cannot read, and against a dollar
     one it understates by a factor of eighty. So a money blank with no
     three-letter code is treated as empty and the send stops. */
  it("refuses an amount that does not say which currency it is in", () => {
    /* THE CURRENCY-INCLUDED ONES ONLY. The rupee templates have the
       symbol in the wording Meta approved, so their blank takes a bare
       grouped number -- putting a code in it would print "₹INR 4,500". */
    for (const name of ["invoice_sent", "receipt_voucher_sent",
                        "payment_due_reminder_fx", "payment_overdue_reminder_fx",
                        "proforma_advance_reminder_fx"]) {
      const bare = buildParams(name, { amount: 118000 });
      expect(bare.missing, `${name} let a bare number through`).toContain("amount");

      const grouped = buildParams(name, { amount: "1,18,000" });
      expect(grouped.missing, `${name} let a grouped number through`).toContain("amount");

      const withCode = buildParams(name, { amount: "AED 4,500" });
      expect(withCode.missing, `${name} rejected a proper amount`).not.toContain("amount");
    }
  });

  it("reports only the blanks that are actually empty", () => {
    const { values, missing } = buildParams("payment_received", {
      customer: "Rahul Verma", amount: "INR 1,18,000",
    });
    expect(missing).toEqual(["against"]);
    expect(values[0]).toBe("Rahul Verma");
    expect(values[1]).toBe("INR 1,18,000");
    expect(values[2]).toBe("");
  });

  it("says which facts it had to fall back on", () => {
    const { values, missing } = buildParams("quotation_sent", { customer: "Acme Industries" });
    expect(missing).toEqual(["quoteNo", "product", "validTill"]);
    expect(values[0]).toBe("Acme Industries");
  });

  it("counts a blank string as missing, not as a value", () => {
    const { missing } = buildParams("quotation_sent", { customer: "   ", quoteNo: "" });
    expect(missing).toContain("customer");
    expect(missing).toContain("quoteNo");
  });

  it("flattens a list handed to an items blank", () => {
    const { values } = buildParams("order_delivered", {
      customer: "Acme", orderNo: "SO/1", deliveredOn: "2026-11-15",
      items: [{ desc: "M365 E3", qty: 10 }, { desc: "Visio", qty: 2 }],
    });
    expect(values[2]).toBe("M365 E3 ×10, Visio ×2");
    expect(values[2]).not.toMatch(/[\r\n\t]/);
  });

  it("refuses a template nobody has heard of", () => {
    expect(buildParams("made_up", {}).error).toMatch(/no template called/i);
  });
});

describe("the templates, as a set", () => {
  it("is the set the business asked for, named exactly", () => {
    expect(TEMPLATE_NAMES).toEqual([
      "quotation_sent", "quotation_followup",
      "proforma_sent", "proforma_followup", "proforma_advance_reminder",
      "company_profile",
      "order_confirmed", "order_delivered", "licence_delivered",
      /* The rupee tax invoice, which every INR invoice uses, and the
         currency-carrying one for the invoices it cannot serve. */
      "tax_invoice_notification",
      "invoice_sent", "receipt_voucher_sent",
      "payment_due_reminder", "payment_overdue_reminder", "payment_received",
      /* The foreign-currency halves of three rupee messages. Separate
         approved templates, not a formatting switch -- the rupee wording
         has the symbol in the sentence Meta approved. */
      "payment_due_reminder_fx", "payment_overdue_reminder_fx",
      "proforma_advance_reminder_fx",
      "renewal_reminder",
      /* The review request, added last and deliberately at the end: it is
         the only template here that no automatic job may fire. */
      "customer_review_request",
    ]);
  });

  /* THE NAME THAT GOES ON THE WIRE, pinned for every template.
     metaName is DERIVED, not written: a template without `fresh: true` is
     asked for as `<key>_v2`, because those twelve were resubmitted to Meta
     under new names. Nothing tested that derivation, and getting it wrong
     is the quietest failure this file can produce — Meta answers "no such
     template", the send fails, and the template list in WhatsApp Manager
     looks perfect, because the template it shows is the one we never
     asked for.

     So this is a table, not a rule: each line says what Meta is actually
     asked for. Changing a `fresh` flag has to change a line here, which is
     the argument being had on purpose rather than by accident. */
  it("asks Meta for the name Meta actually has", () => {
    const wire = Object.fromEntries(
      TEMPLATE_NAMES.map((n) => [n, [TEMPLATES[n].metaName, TEMPLATES[n].legacyName]]),
    );
    expect(wire).toEqual({
      /* Resubmitted as _v2, with the original kept to fall back to. */
      quotation_sent: ["quotation_sent_v2", ""],
      quotation_followup: ["quotation_followup_v2", ""],
      /* Never submitted before, so no _v2 and nothing to fall back to. */
      order_confirmed: ["order_confirmed", ""],
      tax_invoice_notification: ["tax_invoice_notification", ""],
      payment_due_reminder_fx: ["payment_due_reminder_fx", ""],
      payment_overdue_reminder_fx: ["payment_overdue_reminder_fx", ""],
      proforma_advance_reminder_fx: ["proforma_advance_reminder_fx", ""],
      order_delivered: ["order_delivered_v2", ""],
      licence_delivered: ["licence_delivered_v2", ""],
      /* Never submitted before, so there is nothing to fall back to and
         no _v2: these go to Meta under their own names. */
      invoice_sent: ["invoice_sent", ""],
      receipt_voucher_sent: ["receipt_voucher_sent", ""],
      payment_due_reminder: ["payment_due_reminder_v2", ""],
      payment_overdue_reminder: ["payment_overdue_reminder_v2", ""],
      payment_received: ["payment_received_v2", ""],
      renewal_reminder: ["renewal_reminder_v2", ""],
      /* Created once, under their own names: no _v2 exists to prefer and
         no older name to fall back to. */
      proforma_sent: ["proforma_sent", ""],
      proforma_followup: ["proforma_followup", ""],
      proforma_advance_reminder: ["proforma_advance_reminder", ""],
      company_profile: ["company_profile", ""],
      /* The review request is approved in this account under exactly this
         name. `customer_review_request_v2` does not exist. */
      customer_review_request: ["customer_review_request", ""],
    });
  });

  it("has the parameter order the business wrote down", () => {
    const order = (n) => TEMPLATES[n].params.map((p) => p.key);
    expect(order("quotation_sent")).toEqual(["customer", "quoteNo", "product", "validTill"]);
    expect(order("quotation_followup")).toEqual(["customer", "quoteNo", "product", "sharedOn"]);
    expect(order("proforma_sent")).toEqual(["customer", "proformaNo", "amount", "validTill"]);
    expect(order("proforma_followup")).toEqual(["customer", "proformaNo", "product", "sharedOn"]);
    expect(order("proforma_advance_reminder")).toEqual(["customer", "proformaNo", "amount", "sharedOn"]);
    /* ONE BLANK — the name, and nothing else. The approved wording in this
       WhatsApp account names TechZoid in the sentence rather than through
       a blank. This list said two until the live preview refused the send
       with "the approved wording uses 1 blank and the CRM fills 2", which
       is checkTemplate doing the job it exists for. Meta fixes the count
       at approval, so this line follows the approved wording and never
       leads it. */
    expect(order("customer_review_request")).toEqual(["customer"]);
    expect(order("company_profile")).toEqual(["customer", "senderCompany"]);
    expect(order("order_delivered")).toEqual(["customer", "orderNo", "items", "deliveredOn"]);
    expect(order("licence_delivered")).toEqual(["customer", "product", "orderNo", "sentTo"]);
    expect(order("payment_due_reminder")).toEqual(["customer", "invoiceNo", "amount", "dueOn"]);
    expect(order("payment_overdue_reminder")).toEqual(["customer", "invoiceNo", "amount", "dueOn", "daysOverdue"]);
    expect(order("payment_received")).toEqual(["customer", "amount", "against"]);
    expect(order("renewal_reminder")).toEqual(["customer", "product", "renewsOn"]);
  });

  it("gives every message that can send itself its own switch", () => {
    /* A CURRENCY PAIR IS ONE MESSAGE, so it has one switch. The rule
       below exists because two DIFFERENT messages sharing a key would
       silently stop one nobody meant to stop; the rupee and foreign
       halves of "payment overdue" are not two messages, and stopping
       both together is the only sane reading of turning it off. Making
       them separate switches would mean somebody could turn off
       overdue chasing and still chase a dirham invoice. */
    const own = TEMPLATE_NAMES.filter((n) => !TEMPLATES[n].fxFor);
    const keys = own.map((n) => TEMPLATES[n].auto).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);

    /* And a foreign half shares ITS OWN parent's switch, not some
       other message's. */
    for (const name of TEMPLATE_NAMES) {
      const spec = TEMPLATES[name];
      if (!spec.fxFor) continue;
      expect(spec.auto ?? "", `${name} does not follow ${spec.fxFor}`)
        .toBe(TEMPLATES[spec.fxFor].auto ?? "");
    }
    /* Every one that is not sent by hand alone has a switch to turn it off
       with. Two switches sharing a key would silently turn off a message
       nobody meant to stop, which is what the uniqueness above is for. */
    for (const name of TEMPLATE_NAMES) {
      if (TEMPLATES[name].auto) continue;
      expect(TEMPLATES[name].manual, `${name} has no switch, so it must be sendable by hand`).toBe(true);
    }
  });

  /* THE ONE THAT ONLY A PERSON CAN SEND. Asking a customer for an advance
     is a judgement about that customer, and the figure it names is only
     available where the document is drawn — so it has no switch, by
     design. If it ever grows one, this test is the place that argument has
     to be had again. */
  it("sends the advance reminder only by hand", () => {
    expect(TEMPLATES.proforma_advance_reminder.auto).toBeUndefined();
    expect(TEMPLATES.proforma_advance_reminder.manual).toBe(true);
  });

  it("carries no wording of its own", () => {
    /* The sentences belong to the approved template in Meta. A copy here
       would drift, and the preview would then show something the customer
       never receives. */
    const source = JSON.stringify(TEMPLATES);
    expect(source).not.toMatch(/Dear |Hello |Thank you|Your quotation is/i);
  });
});

describe("the preview uses Meta's own wording", () => {
  it("substitutes into the approved body", () => {
    const body = "Hi {{1}}, quotation {{2}} for {{3}} is valid till {{4}}.";
    const { values } = buildParams("quotation_sent", {
      customer: "Ravi", quoteNo: "TZ/Q/0042", product: "Microsoft 365 E3", validTill: "2026-11-22",
    });
    expect(fillBody(body, values))
      .toBe("Hi Ravi, quotation TZ/Q/0042 for Microsoft 365 E3 is valid till 22 Nov 2026.");
  });

  it("leaves a blank it has no value for visible", () => {
    expect(fillBody("A {{1}} B {{9}}", ["one"])).toBe("A one B {{9}}");
  });

  it("tolerates the spacing Meta allows inside the braces", () => {
    expect(fillBody("{{ 1 }}", ["x"])).toBe("x");
  });
});

describe("reading the approved templates from Meta", () => {
  const reply = (body, ok = true) => async () => ({
    ok,
    json: async () => body,
  });

  it("asks the WhatsApp Business account, with the token", async () => {
    let seen = null;
    await readApprovedTemplates({
      token: "T", wabaId: "W",
      fetchImpl: async (url, opts) => { seen = { url, opts }; return { ok: true, json: async () => ({ data: [] }) }; },
    });
    expect(seen.url).toContain("/v25.0/W/message_templates");
    expect(seen.opts.headers.Authorization).toBe("Bearer T");
  });

  it("reads the wording and counts the blanks it uses", async () => {
    const out = await readApprovedTemplates({
      token: "T", wabaId: "W",
      fetchImpl: reply({
        data: [{
          name: "quotation_sent", status: "APPROVED", language: "en",
          components: [{ type: "BODY", text: "Hi {{1}}, quote {{2}} for {{3}} valid till {{4}}." }],
        }],
      }),
    });
    expect(out.ok).toBe(true);
    expect(out.templates.quotation_sent.placeholders).toBe(4);
    expect(out.templates.quotation_sent.body).toContain("{{4}}");
  });

  it("comes back with a reason rather than throwing", async () => {
    const nothingSet = await readApprovedTemplates({});
    expect(nothingSet.ok).toBe(false);
    expect(nothingSet.error).toMatch(/not set on the server/i);

    const refused = await readApprovedTemplates({
      token: "T", wabaId: "W",
      fetchImpl: reply({ error: { message: "Invalid OAuth access token" } }, false),
    });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("Invalid OAuth access token");

    const broken = await readApprovedTemplates({
      token: "T", wabaId: "W",
      fetchImpl: async () => { throw new Error("socket hang up"); },
    });
    expect(broken.ok).toBe(false);
    expect(broken.error).toContain("socket hang up");
  });
});

describe("telling somebody a template will not work BEFORE it is needed", () => {
  /* quotation_sent carries the quotation, so a correct approval has a
     DOCUMENT header and the plain "en" language — anything else and the
     send fails at Meta rather than here. */
  const approved = (over = {}) => ({
    name: "quotation_sent", status: "APPROVED", placeholders: 4, body: "",
    language: "en", headerFormat: "DOCUMENT", ...over,
  });

  it("passes one that is approved and the right shape", () => {
    expect(checkTemplate("quotation_sent", approved())).toEqual({ ok: true, problem: "" });
  });

  it("catches one still in review", () => {
    expect(checkTemplate("quotation_sent", approved({ status: "PENDING" })).problem).toMatch(/pending/i);
  });

  it("catches one Meta has never heard of", () => {
    expect(checkTemplate("quotation_sent", null).problem).toMatch(/not found/i);
  });

  it("CATCHES A WORDING THAT TAKES A DIFFERENT NUMBER OF BLANKS", () => {
    /* Somebody edits the template in Meta to add a line with {{5}} in it.
       Every send then fails with an error nobody is watching, and the
       customer simply never hears from us. */
    const problem = checkTemplate("quotation_sent", approved({ placeholders: 5 })).problem;
    expect(problem).toContain("5 blanks");
    expect(problem).toContain("fills 4");
  });
});

describe("Meta's error wording", () => {
  it("prefers the message written for a person", () => {
    expect(metaError({ error: { error_user_title: "Template not found", error_user_msg: "Check the name." } }))
      .toBe("Template not found: Check the name.");
  });

  it("falls back to the developer message, and to nothing at all", () => {
    expect(metaError({ error: { message: "(#132001) Template name does not exist" } }))
      .toContain("132001");
    expect(metaError({})).toBe("");
  });
});

describe("remembering the approved wording", () => {
  const reply = () => new Response(JSON.stringify({ data: [
    { name: "quotation_sent", status: "APPROVED", language: "en",
      components: [{ type: "BODY", text: "Hello {{1}}, quotation {{2}} is ready." }] },
  ] }), { status: 200 });

  beforeEach(() => forgetApprovedTemplates());

  it("asks Meta once for a run of many messages", async () => {
    let asked = 0;
    const fetchImpl = async () => { asked += 1; return reply(); };
    for (let i = 0; i < 50; i += 1) {
      const out = await approvedTemplates({ token: "t", wabaId: "w", fetchImpl });
      expect(out.ok).toBe(true);
    }
    expect(asked).toBe(1);
  });

  it("asks again once the answer is old", async () => {
    let asked = 0;
    const fetchImpl = async () => { asked += 1; return reply(); };
    await approvedTemplates({ token: "t", wabaId: "w", fetchImpl });
    await approvedTemplates({ token: "t", wabaId: "w", fetchImpl, maxAgeMs: 0 });
    expect(asked).toBe(2);
  });

  it("asks again for a different WhatsApp Business account", async () => {
    let asked = 0;
    const fetchImpl = async () => { asked += 1; return reply(); };
    await approvedTemplates({ token: "t", wabaId: "w1", fetchImpl });
    await approvedTemplates({ token: "t", wabaId: "w2", fetchImpl });
    expect(asked).toBe(2);
  });

  it("NEVER REMEMBERS A FAILURE — one blip must not silence a whole run", async () => {
    let asked = 0;
    const fetchImpl = async () => {
      asked += 1;
      if (asked === 1) return new Response("nope", { status: 500 });
      return reply();
    };
    const first = await approvedTemplates({ token: "t", wabaId: "w", fetchImpl });
    expect(first.ok).toBe(false);
    const second = await approvedTemplates({ token: "t", wabaId: "w", fetchImpl });
    expect(second.ok).toBe(true);
    expect(asked).toBe(2);
  });

  it("does not ask at all when the account is not configured", async () => {
    let asked = 0;
    const fetchImpl = async () => { asked += 1; return reply(); };
    const out = await approvedTemplates({ token: "", wabaId: "", fetchImpl });
    expect(out.ok).toBe(false);
    expect(asked).toBe(0);
  });
});


/* ── the two things that look right in WhatsApp Manager and still fail ──
   Both of these produce a template list that reads perfectly on screen
   while nothing arrives, which is the worst way to lose an afternoon. */
describe("a template approved under the wrong language or header", () => {
  const approved = (over = {}) => ({
    name: "quotation_sent", status: "APPROVED", placeholders: 4, body: "",
    language: "en", headerFormat: "DOCUMENT", ...over,
  });

  it("catches en_US, which Meta treats as a different template entirely", () => {
    const out = checkTemplate("quotation_sent", approved({ language: "en_US" }));
    expect(out.ok).toBe(false);
    expect(out.problem).toMatch(/en_US/);
    expect(out.problem).toMatch(/different templates/);
  });

  it("accepts the plain en the CRM actually sends", () => {
    expect(checkTemplate("quotation_sent", approved({ language: "en" })).ok).toBe(true);
  });

  it("catches a file-carrying template created with no header", () => {
    const out = checkTemplate("quotation_sent", approved({ headerFormat: "" }));
    expect(out.ok).toBe(false);
    expect(out.problem).toMatch(/no header/);
    expect(out.problem).toMatch(/Media → Document/);
  });

  it("catches a text template created WITH a document header", () => {
    const out = checkTemplate("quotation_followup", {
      name: "quotation_followup", status: "APPROVED", placeholders: 4, body: "",
      language: "en", headerFormat: "DOCUMENT",
    });
    expect(out.ok).toBe(false);
    expect(out.problem).toMatch(/sends it as text/);
  });

  /* The proforma three and the broadcast, checked the way the company
     actually created them. */
  it("passes the four new templates as they were submitted", () => {
    const cases = [
      ["proforma_sent", 4, "DOCUMENT"],
      ["proforma_followup", 4, ""],
      ["proforma_advance_reminder", 4, ""],
      ["company_profile", 2, "DOCUMENT"],
    ];
    for (const [name, blanks, header] of cases) {
      const out = checkTemplate(name, {
        name, status: "APPROVED", placeholders: blanks, body: "", language: "en", headerFormat: header,
      });
      expect(out.problem, name).toBe("");
      expect(out.ok, name).toBe(true);
    }
  });
});

describe("the line at the foot of every approved message", () => {
  /* These strings are not sent by the CRM — Meta holds the wording. They
     record what the footer must say, and Settings → WhatsApp shows them to
     be pasted into the WhatsApp Manager. The tests are about the things
     that would make a template REJECTED or STOP SENDING once pasted. */

  it("FITS META'S 60-CHARACTER FOOTER LIMIT", () => {
    /* Over 60 and Meta rejects the template outright, so the message simply
       stops going out — and the only sign is a template stuck in review. */
    for (const [name, spec] of Object.entries(TEMPLATES)) {
      expect(spec.footer, `${name} has no footer recorded`).toBeTruthy();
      expect(spec.footer.length, `${name}: "${spec.footer}" is ${spec.footer.length} characters`)
        .toBeLessThanOrEqual(60);
    }
  });

  it("CONTAINS NO BLANK, so it cannot change the count the CRM fills", () => {
    /* A {{1}} in the footer would make the approved wording take one more
       blank than this file declares, and the CRM would refuse every send of
       that template — which is how customer_review_request broke. */
    for (const [name, spec] of Object.entries(TEMPLATES)) {
      expect(spec.footer, name).not.toMatch(/\{\{|\}\}/);
    }
  });

  it("NEVER TELLS A CUSTOMER NOT TO REPLY", () => {
    /* WhatsApp replies reach a person here, through whatsapp-webhook. "Do
       not reply" on a message chasing money is how a supplier becomes
       unreachable at the worst moment — the same rule the email notices
       follow (src/domain/integrations/automated.ts). */
    for (const [name, spec] of Object.entries(TEMPLATES)) {
      expect(spec.footer.toLowerCase(), name).not.toContain("do not reply");
      expect(spec.footer.toLowerCase(), name).not.toContain("noreply");
    }
  });

  it("SAYS A MACHINE SENT IT, and who to ask", () => {
    for (const [name, spec] of Object.entries(TEMPLATES)) {
      expect(spec.footer.toLowerCase(), name).toContain("automated");
      expect(spec.footer.toLowerCase(), name).toContain("salesperson");
    }
  });

  it("ONLY SAYS 'NO REPLY NEEDED' WHERE NOTHING IS BEING ASKED", () => {
    /* The distinction that matters. A delivery note wants nothing back; a
       payment chase, a renewal question and a quotation all do, and telling
       that customer no reply is needed contradicts the message above it and
       loses the answer the business is waiting for. */
    /* A receipt is the END of a conversation about money: it confirms what
       already happened and asks for nothing, so it joins the notices. An
       invoice is the start of one, and stays a question. */
    const NOTICES = new Set(["order_delivered", "licence_delivered", "payment_received", "receipt_voucher_sent"]);
    for (const [name, spec] of Object.entries(TEMPLATES)) {
      const saysNoReply = /no reply needed/i.test(spec.footer);
      expect(saysNoReply, `${name} is ${NOTICES.has(name) ? "a notice" : "a question"} but says ${saysNoReply ? "" : "nothing about"} "no reply needed"`)
        .toBe(NOTICES.has(name));
    }
  });

  it("asks for an answer on every message that wants one", () => {
    for (const [name, spec] of Object.entries(TEMPLATES)) {
      if (["order_delivered", "licence_delivered", "payment_received", "receipt_voucher_sent"].includes(name)) continue;
      expect(spec.footer.toLowerCase(), name).toContain("reply here");
    }
  });
});

describe("the footer the browser shows and the one recorded here", () => {
  it("IS WORD-FOR-WORD THE SAME IN BOTH PLACES", () => {
    /* The Settings panel cannot import this file — it is browser
       TypeScript and this is server JavaScript — so the two strings are
       written out there as well. Somebody pasting a footer into the
       WhatsApp Manager reads the panel, so a word that moved in one and not
       the other would put the wrong text on a customer's message. Same
       arrangement as the automatic-email line in automated.ts. */
    const panel = readFileSync("src/features/settings/WhatsAppPanel.tsx", "utf8");
    for (const [label, value] of [["FOOTER_NOTICE", FOOTER_NOTICE], ["FOOTER_REPLY", FOOTER_REPLY]]) {
      const found = new RegExp(`const ${label} = "([^"]+)"`).exec(panel)?.[1];
      expect(found, `${label} is not declared in WhatsAppPanel.tsx`).toBeTruthy();
      expect(found, `${label} differs between the panel and this file`).toBe(value);
    }
  });

  it("is the same footer on the same templates in both places", () => {
    /* A row that said FOOTER_NOTICE in the panel while this file said
       FOOTER_REPLY would show somebody the wrong line to paste. */
    const panel = readFileSync("src/features/settings/WhatsAppPanel.tsx", "utf8");
    for (const [name, spec] of Object.entries(TEMPLATES)) {
      const row = new RegExp(`name: "${name}".*?footer: (FOOTER_[A-Z]+)`).exec(panel);
      if (!row) continue;  /* not every template has a fallback row */
      const wanted = spec.footer === FOOTER_NOTICE ? "FOOTER_NOTICE" : "FOOTER_REPLY";
      expect(row[1], `${name} shows the wrong footer in Settings`).toBe(wanted);
    }
  });
});
