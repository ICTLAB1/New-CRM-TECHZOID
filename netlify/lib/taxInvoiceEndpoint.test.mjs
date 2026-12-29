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
 * What matters, and cannot be checked in the pure rules: that the
 * message is built from the BILL and not from anything the browser sent,
 * that the PDF is handed to META rather than linked, that an invoice in
 * a foreign currency takes the other template, and that EVERY outcome is
 * written where the delivery webhook can find it.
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

/* ── Meta, stood in for ─────────────────────────────────────────────── */
const uploaded = [];
const sent = [];
let uploadAnswer = { ok: true, id: "media-1" };
let sendAnswer = { ok: true, id: "wamid.HBgMOTE5ODE4MDU1NTE5" };
let connected = true;

vi.mock("./whatsappMeta.mjs", () => ({
  metaConfigured: () => connected,
  uploadDocument: async (args) => { uploaded.push(args); return uploadAnswer; },
  sendTemplate: async (args) => { sent.push(args); return sendAnswer; },
}));

/* The PDF is read out of blob storage before it goes to Meta. */
vi.mock("../../lib/azureBlob.mjs", () => ({
  getBlobs: async () => ({ sign: async (p) => `https://blob.example/${p}?sig=x` }),
}));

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

  uploaded.length = 0;
  sent.length = 0;
  uploadAnswer = { ok: true, id: "media-1" };
  sendAnswer = { ok: true, id: "wamid.HBgMOTE5ODE4MDU1NTE5" };
  connected = true;

  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 },
  )));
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
  it("hands the PDF to Meta rather than a link to it", async () => {
    await ask({ billId: "b1", mode: "send" });
    expect(uploaded).toHaveLength(1);
    expect(uploaded[0].filename).toBe("TZ-INV-2026-27-0033.pdf");
    expect(uploaded[0].bytes.byteLength).toBeGreaterThan(0);
  });

  it("sends the uploaded media as the document header", async () => {
    await ask({ billId: "b1", mode: "send" });
    expect(sent[0].document).toEqual({ id: "media-1", filename: "TZ-INV-2026-27-0033.pdf" });
  });

  it("sends the approved name and five values", async () => {
    await ask({ billId: "b1", mode: "send" });
    expect(sent[0].templateName).toBe("tax_invoice_notification");
    expect(sent[0].values).toHaveLength(5);
    expect(sent[0].languageCode).toBe("en");
  });

  it("returns the wamid Meta gave back", async () => {
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(true);
    expect(out.wamid).toBe("wamid.HBgMOTE5ODE4MDU1NTE5");
  });

  /* The row the delivery webhook updates. Without it, "sent" could never
     become "delivered" or "failed" — which is how a failure stayed
     invisible even when a message did leave. */
  it("writes the send down against the wamid, where the webhook looks", async () => {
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
  it("reports Meta's own refusal instead of claiming it went", async () => {
    sendAnswer = { ok: false, code: 132000, error: "Number of parameters does not match." };
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/parameters/i);
    expect(out.code).toBe(132000);
  });

  it("records the refusal with Meta's code on the invoice", async () => {
    sendAnswer = { ok: false, code: 131026, error: "Receiver is incapable of receiving this message." };
    await ask({ billId: "b1", mode: "send" });
    const [row] = logged();
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/131026/);
    expect(row.record_id).toBe("b1");
  });

  it("records a PDF Meta would not take, and sends nothing after it", async () => {
    uploadAnswer = { ok: false, code: 131053, error: "Media upload error." };
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(sent).toHaveLength(0);
    expect(logged()[0].error).toMatch(/131053/);
  });

  it("says so, and records it, when WhatsApp is not connected at all", async () => {
    connected = false;
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toMatch(/WHATSAPP_TOKEN/);
    expect(logged()[0].status).toBe("failed");
  });

  it("records a send refused before it was even built", async () => {
    DB.payment_bills[0].phone = "";
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.ok).toBe(false);
    expect(logged()[0].status).toBe("failed");
    expect(logged()[0].error).toMatch(/WhatsApp number/i);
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
    expect(uploaded).toHaveLength(0);
  });
});

describe("the currency decides the template", () => {
  it("sends a dirham invoice on invoice_sent, with four values", async () => {
    DB.payment_bills[0].currency = "AED";
    DB.payment_bills[0].amount = 4500;
    await ask({ billId: "b1", mode: "send" });
    expect(sent[0].templateName).toBe("invoice_sent");
    expect(sent[0].values).toHaveLength(4);
  });

  /* invoice_sent declares no header; sending a component a template does
     not declare is refused outright. */
  it("sends no document with the foreign-currency template", async () => {
    DB.payment_bills[0].currency = "USD";
    await ask({ billId: "b1", mode: "send" });
    expect(sent[0].document).toBe(null);
    expect(uploaded).toHaveLength(0);
  });

  it("puts the currency code in the amount, nothing preceding that blank", async () => {
    DB.payment_bills[0].currency = "AED";
    DB.payment_bills[0].amount = 4500;
    await ask({ billId: "b1", mode: "send" });
    expect(sent[0].values[2]).toBe("AED 4,500");
  });

  it("still sends a dirham invoice even with no PDF filed", async () => {
    DB.attachments = [];
    DB.payment_bills[0].currency = "AED";
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(true);
  });
});
