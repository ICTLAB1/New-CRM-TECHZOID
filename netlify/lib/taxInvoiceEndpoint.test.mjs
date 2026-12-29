import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Send the tax invoice on WhatsApp", end to end at the endpoint.
 *
 * ── WHY THIS FILE CHANGED SHAPE ──────────────────────────────────────
 *
 * REPORTED: "tax invoices are not reaching customers on WhatsApp."
 *
 * They were not reaching Meta either. This endpoint used to POST to a
 * relay at wa.techzoidtechnologies.com keyed by WA_SENDER_API_KEY, which
 * is not set, and needed CRM_PUBLIC_URL to build a public link for Meta
 * to fetch, which is not set either — so it returned 500 at one of those
 * guards before any request was made. These tests used to assert that
 * relay's body shape, which is why they said nothing about the failure.
 *
 * The relay STAYS — it logs every outbound message into the admin's
 * chat panel, and a direct Meta send would bypass that. So what matters
 * here, and cannot be checked in the pure rules: that the message is
 * built from the BILL and not from anything the browser sent, that the
 * header link is sent only for the template that declares one, that an
 * invoice in a foreign currency takes the other template, and that
 * EVERY outcome is written where the delivery webhook can find it.
 */

/* ── a stand-in database ────────────────────────────────────────────── */
const DB = { payment_bills: [], attachments: [], whatsapp_messages: [] };

function makeClient() {
  const from = (table) => {
    const eqs = [];
    const q = {
      select() { return q; },
      eq(c, v) { eqs.push([c, v]); return q; },
      order() { return q; },
      limit() { return q; },
      _rows() {
        return (DB[table] ?? []).filter((r) => eqs.every(([c, v]) => r[c] === v));
      },
      single() { return Promise.resolve({ data: q._rows()[0] ?? null, error: null }); },
      maybeSingle() { return Promise.resolve({ data: q._rows()[0] ?? null, error: null }); },
      async insert(row) {
        (DB[table] ??= []).push({ ...row });
        return { data: null, error: null };
      },
      update(patch) {
        return {
          eq: async (c, v) => {
            for (const r of DB[table] ?? []) if (r[c] === v) Object.assign(r, patch);
            return {};
          },
        };
      },
      then(res) {
        return Promise.resolve({ data: q._rows(), error: null }).then(res);
      },
    };
    return q;
  };
  return { from };
}

const signedIn = vi.fn(async () => ({
  user: { id: "user-1" }, profile: { name: "Abhinav Jain" }, role: "Admin",
}));

vi.mock("./auth.mjs", () => ({
  adminClient: () => makeClient(),
  signedInProfile: (...a) => signedIn(...a),
  signedInUser: async () => ({ id: "user-1" }),
  isAdmin: (r) => r === "Admin",
}));

/* ── the WhatsApp Sender, stood in for ──────────────────────────────── */
const sent = [];
let senderStatus = 200;
let senderAnswer = { ok: true, wamid: "wamid.HBgMOTE5ODE4MDU1NTE5" };
let senderThrows = false;

/** What the relay was actually POSTed. */
const bodyOf = (i = 0) => JSON.parse(sent[i].init.body);

const { handler } = await import("../functions/whatsapp-tax-invoice.mjs");

const ask = (body) => handler({
  httpMethod: "POST",
  headers: { origin: "https://crm.example" },
  body: JSON.stringify(body),
});

const answerOf = (res) => JSON.parse(res.body);
const logged = () => DB.whatsapp_messages;

beforeEach(() => {
  DB.payment_bills = [{
    id: "b1",
    invoice_no: "TZ/INV/2026-27/0033",
    invoice_date: "2026-12-17",
    due_date: "2027-01-16",
    amount: 1727258,
    currency: "INR",
    customer_id: "cust-1",
    customer_name: "Northwind Advisory Private Limited",
    phone: "919818055519",
    company_id: "co-1",
    data: {},
  }];
  DB.attachments = [{
    id: "a1", record_type: "payment_bill", record_id: "b1", kind: "Invoice",
    path: "u/payment_bill/b1/x.pdf", name: "TZ-INV-2026-27-0033.pdf", mime: "application/pdf",
    created_at: "2026-12-17T10:00:00Z",
  }];
  DB.whatsapp_messages = [];

  sent.length = 0;
  senderStatus = 200;
  senderAnswer = { ok: true, wamid: "wamid.HBgMOTE5ODE4MDU1NTE5" };
  senderThrows = false;

  process.env.WA_SENDER_API_KEY = "sender-key-not-in-any-response";
  process.env.CRM_PUBLIC_URL = "https://crm.ttpldelhi.com";
  process.env.JWT_SECRET = "a-long-server-side-signing-secret";

  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    sent.push({ url, init });
    if (senderThrows) throw new Error("ECONNREFUSED");
    return new Response(JSON.stringify(senderAnswer), {
      status: senderStatus, headers: { "content-type": "application/json" },
    });
  }));
});

afterEach(() => { vi.unstubAllGlobals(); signedIn.mockClear(); });

describe("previewing the message", () => {
  it("builds every value out of the bill, not out of the request", async () => {
    /* A browser that could supply the name and the amount could send any
       customer any text inside an approved UTILITY template. */
    const res = await ask({
      billId: "b1", mode: "preview",
      customerName: "ATTACKER", amount: 1, variables: ["x", "x", "x", "x", "x"],
    });
    const out = answerOf(res);
    expect(out.ok).toBe(true);
    expect(out.variables[0]).toBe("Northwind Advisory Private Limited");
    expect(out.variables[1]).toBe("TZ/INV/2026-27/0033");
    expect(out.variables).not.toContain("x");
  });

  it("takes exactly five values on the rupee template", async () => {
    const out = answerOf(await ask({ billId: "b1", mode: "preview" }));
    expect(out.template).toBe("tax_invoice_notification");
    expect(out.variables).toHaveLength(5);
  });

  it("sends the amount bare, the approved wording already saying INR", async () => {
    const out = answerOf(await ask({ billId: "b1", mode: "preview" }));
    expect(out.variables[3]).toBe("17,27,258");
    expect(out.variables[3]).not.toMatch(/INR|₹/);
  });

  it("goes out in language en", async () => {
    expect(answerOf(await ask({ billId: "b1", mode: "preview" })).language).toBe("en");
  });

  it("previews without sending anything", async () => {
    await ask({ billId: "b1", mode: "preview" });
    expect(sent).toHaveLength(0);
    expect(logged()).toHaveLength(0);
  });

  it("names what is missing rather than sending a sentence with a hole in it", async () => {
    DB.payment_bills[0].due_date = "";
    const out = answerOf(await ask({ billId: "b1", mode: "preview" }));
    expect(out.ok).toBe(false);
    expect(out.missing.join(" ")).toMatch(/Due date/i);
  });
});

describe("sending it", () => {
  it("posts to the WhatsApp Sender with the key in the header", async () => {
    await ask({ billId: "b1", mode: "send" });
    expect(sent).toHaveLength(1);
    expect(String(sent[0].url)).toMatch(/wa\.techzoidtechnologies\.com/);
    expect(sent[0].init.headers["x-api-key"]).toBe("sender-key-not-in-any-response");
  });

  it("sends the approved name, language and five variables", async () => {
    await ask({ billId: "b1", mode: "send" });
    const body = bodyOf();
    expect(body.template).toBe("tax_invoice_notification");
    expect(body.language).toBe("en");
    expect(body.variables).toHaveLength(5);
    expect(body.source).toBe("CRM invoice");
  });

  /* Meta fetches this itself, so it has to be public HTTPS. */
  it("sends a public header link and the invoice's own filename", async () => {
    await ask({ billId: "b1", mode: "send" });
    const body = bodyOf();
    expect(body.header.link).toMatch(/^https:\/\/crm\.ttpldelhi\.com\/api\/invoice-pdf\?t=/);
    expect(body.header.filename).toBe("TZ-INV-2026-27-0033.pdf");
  });

  it("returns the wamid the Sender gave back", async () => {
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(true);
    expect(out.wamid).toBe("wamid.HBgMOTE5ODE4MDU1NTE5");
  });

  it("never returns the key, in a success or in an error", async () => {
    const good = (await ask({ billId: "b1", mode: "send" })).body;
    senderAnswer = { error: "Template name does not exist." };
    const bad = (await ask({ billId: "b1", mode: "send" })).body;
    expect(good).not.toMatch(/sender-key/);
    expect(bad).not.toMatch(/sender-key/);
  });

  /* The row the delivery webhook updates. Without it, "sent" could never
     become "delivered" or "failed" — which is how a failure stayed
     invisible even when a message did leave. */
  it("writes the send down against the wamid, where applyStatus looks", async () => {
    await ask({ billId: "b1", mode: "send" });
    const [row] = logged();
    expect(row.wa_message_id).toBe("wamid.HBgMOTE5ODE4MDU1NTE5");
    expect(row.status).toBe("sent");
    expect(row.record_type).toBe("payment_bill");
    expect(row.record_id).toBe("b1");
    expect(row.template).toBe("tax_invoice_notification");
  });
});

describe("nothing fails silently", () => {
  it("reports the Sender's own error instead of claiming it went", async () => {
    senderAnswer = { error: "Number of parameters does not match." };
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/parameters/i);
  });

  it("records that refusal on the invoice", async () => {
    senderAnswer = { error: "Receiver is incapable of receiving this message." };
    await ask({ billId: "b1", mode: "send" });
    const [row] = logged();
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/incapable/i);
    expect(row.record_id).toBe("b1");
  });

  /* A non-200 is a failure even with no {error} in the body. */
  it("treats a non-200 as a failure even when the body says nothing", async () => {
    senderStatus = 502;
    senderAnswer = {};
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/502/);
    expect(logged()[0].status).toBe("failed");
  });

  /* And a 200 with no wamid is not a send, whatever it claims. */
  it("refuses to call it sent when no wamid came back", async () => {
    senderAnswer = { ok: true };
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(logged()[0].status).toBe("failed");
  });

  it("says so plainly when the Sender cannot be reached", async () => {
    senderThrows = true;
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/could not be reached/i);
    expect(logged()[0].status).toBe("failed");
  });

  it("records a send refused before it was even built", async () => {
    DB.payment_bills[0].phone = "";
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.ok).toBe(false);
    expect(sent).toHaveLength(0);
    expect(logged()[0].error).toMatch(/WhatsApp number/i);
  });

  it("refuses rather than sending a link it cannot sign", async () => {
    delete process.env.JWT_SECRET;
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/CRM_PUBLIC_URL and JWT_SECRET/);
    expect(sent).toHaveLength(0);
  });

  it("refuses when the Sender key is not set", async () => {
    delete process.env.WA_SENDER_API_KEY;
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/WA_SENDER_API_KEY/);
    expect(sent).toHaveLength(0);
  });
});

describe("no PDF, no send", () => {
  /* A document template sent without its file arrives as a message about
     a PDF that is not there. */
  it("refuses when nothing is filed against the bill", async () => {
    DB.attachments = [];
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.ok).toBe(false);
    expect(out.missing.join(" ")).toMatch(/upload it first/i);
    expect(sent).toHaveLength(0);
  });
});

describe("the currency decides the template", () => {
  it("sends a dirham invoice on invoice_sent, with four variables", async () => {
    DB.payment_bills[0].currency = "AED";
    DB.payment_bills[0].amount = 4500;
    await ask({ billId: "b1", mode: "send" });
    const body = bodyOf();
    expect(body.template).toBe("invoice_sent");
    expect(body.variables).toHaveLength(4);
  });

  /* invoice_sent declares no header, and a header sent to a template
     without one is refused outright. */
  it("sends no header at all with the foreign-currency template", async () => {
    DB.payment_bills[0].currency = "USD";
    await ask({ billId: "b1", mode: "send" });
    expect(bodyOf().header).toBeUndefined();
  });

  it("puts the currency code in the amount, nothing preceding that blank", async () => {
    DB.payment_bills[0].currency = "AED";
    DB.payment_bills[0].amount = 4500;
    await ask({ billId: "b1", mode: "send" });
    expect(bodyOf().variables[2]).toBe("AED 4,500");
  });

  it("strips INR only for the rupee template, which already says it", async () => {
    await ask({ billId: "b1", mode: "send" });
    expect(bodyOf().variables[3]).toBe("17,27,258");
  });

  it("still sends a dirham invoice with no PDF filed", async () => {
    DB.attachments = [];
    DB.payment_bills[0].currency = "AED";
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(true);
  });
});
