import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Send the tax invoice on WhatsApp", end to end at the endpoint.
 *
 * What matters here and cannot be checked in the pure rules: that the
 * message is built from the BILL and not from anything the browser sent,
 * that the API key comes only from the environment and never leaves,
 * that nothing is sent without a PDF behind the link, and that a send is
 * written down.
 */

/* ── a stand-in database ────────────────────────────────────────────── */
const DB = { payment_bills: [], attachments: [], profiles: [] };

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
      update(patch) {
        return {
          eq: async (c, v) => {
            for (const r of DB[table] ?? []) if (r[c] === v) Object.assign(r, patch);
            return {};
          },
        };
      },
      then(res) {
        const rows = q._rows();
        return Promise.resolve({ data: rows, error: null }).then(res);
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

const { handler } = await import("../functions/whatsapp-tax-invoice.mjs");

const ask = (body) => handler({
  httpMethod: "POST",
  headers: { origin: "https://crm.example" },
  body: JSON.stringify(body),
});

const answerOf = (res) => JSON.parse(res.body);

let fetched;

beforeEach(() => {
  DB.payment_bills = [{
    id: "b1",
    invoice_no: "TZ/INV/2026-27/0033",
    invoice_date: "2026-12-17",
    due_date: "2027-01-16",
    amount: 1727258,
    currency: "INR",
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

  process.env.JWT_SECRET = "a-long-server-side-signing-secret";
  process.env.CRM_PUBLIC_URL = "https://crm.example";
  process.env.WA_SENDER_API_KEY = "sender-key-not-in-any-response";

  fetched = [];
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    fetched.push({ url, init });
    return new Response(JSON.stringify({ ok: true, wamid: "wamid.HBg..." }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }));
});

afterEach(() => { vi.unstubAllGlobals(); signedIn.mockClear(); });

describe("previewing the message", () => {
  it("builds all five values out of the bill, not out of the request", async () => {
    /* A browser that could supply the name and the amount could send any
       customer any text inside an approved UTILITY template. */
    const res = await ask({
      billId: "b1", mode: "preview",
      customerName: "ATTACKER", amount: 1, variables: ["x", "x", "x", "x", "x"],
    });
    const out = answerOf(res);
    expect(out.ok).toBe(true);
    expect(out.variables).toEqual([
      "Northwind Advisory Private Limited",
      "TZ/INV/2026-27/0033",
      "17 December 2026",
      "17,27,258",
      "16 January 2027",
    ]);
    expect(out.to).toBe("919818055519");
    expect(out.filename).toBe("TZ-INV-2026-27-0033.pdf");
  });

  it("sends nothing while only previewing", async () => {
    await ask({ billId: "b1", mode: "preview" });
    expect(fetched).toHaveLength(0);
  });

  it("names what is missing rather than sending a sentence with a hole in it", async () => {
    DB.payment_bills[0].due_date = "";
    DB.payment_bills[0].phone = "";
    const out = answerOf(await ask({ billId: "b1", mode: "preview" }));
    expect(out.ok).toBe(false);
    expect(out.missing).toContain("a WhatsApp number for this customer");
    expect(out.missing).toContain("the payment due date");
  });

  it("refuses when no invoice PDF is filed, because Meta would fetch nothing", async () => {
    DB.attachments = [];
    const out = answerOf(await ask({ billId: "b1", mode: "preview" }));
    expect(out.ok).toBe(false);
    expect(out.missing.join(" ")).toMatch(/invoice PDF/);
  });
});

describe("sending it", () => {
  it("posts the approved template to the Sender, with the key in the header", async () => {
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(true);
    expect(out.wamid).toBe("wamid.HBg...");

    expect(fetched).toHaveLength(1);
    const [{ url, init }] = fetched;
    expect(url).toBe("https://wa.techzoidtechnologies.com/api/v1/send");
    expect(init.headers["x-api-key"]).toBe("sender-key-not-in-any-response");

    const body = JSON.parse(init.body);
    expect(body.template).toBe("tax_invoice_notification");
    expect(body.language).toBe("en");
    expect(body.source).toBe("CRM");
    expect(body.variables).toHaveLength(5);
    expect(body.header.filename).toBe("TZ-INV-2026-27-0033.pdf");
    expect(body.header.link).toMatch(/^https:\/\/crm\.example\/api\/invoice-pdf\?t=/);
  });

  it("never returns the key, in a success or in an error", async () => {
    const good = await ask({ billId: "b1", mode: "send" });
    expect(good.body).not.toMatch(/sender-key-not-in-any-response/);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ error: "template paused" }), { status: 400 },
    )));
    const bad = await ask({ billId: "b1", mode: "send" });
    expect(bad.body).not.toMatch(/sender-key-not-in-any-response/);
    expect(answerOf(bad).error).toBe("template paused");
    expect(answerOf(bad).sent).toBe(false);
  });

  it("takes the key only from the environment", async () => {
    delete process.env.WA_SENDER_API_KEY;
    const res = await ask({ billId: "b1", mode: "send", apiKey: "from-the-browser" });
    expect(res.statusCode).toBe(500);
    expect(res.body).toMatch(/WA_SENDER_API_KEY/);
    expect(fetched).toHaveLength(0);
    process.env.WA_SENDER_API_KEY = "sender-key-not-in-any-response";
  });

  it("writes down what went, when and by whom", async () => {
    await ask({ billId: "b1", mode: "send" });
    const log = DB.payment_bills[0].data.whatsappSends;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      by: "user-1", byName: "Abhinav Jain",
      to: "919818055519", wamid: "wamid.HBg...",
      status: "accepted", template: "tax_invoice_notification",
    });
    expect(Date.parse(log[0].at)).toBeGreaterThan(0);
  });

  it("reports the Sender's own error instead of claiming it went", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ ok: false, error: "24h window closed" }), { status: 200 },
    )));
    const out = answerOf(await ask({ billId: "b1", mode: "send" }));
    expect(out.sent).toBe(false);
    expect(out.error).toBe("24h window closed");
    expect(DB.payment_bills[0].data.whatsappSends).toBeUndefined();
  });

  it("says so plainly when the Sender cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    const res = await ask({ billId: "b1", mode: "send" });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toMatch(/sender-key-not-in-any-response/);
  });

  it("will not send for a bill that is not there", async () => {
    const res = await ask({ billId: "b-nope", mode: "send" });
    expect(res.statusCode).toBe(404);
    expect(fetched).toHaveLength(0);
  });

  it("will not send for somebody who is not signed in", async () => {
    signedIn.mockResolvedValueOnce(null);
    const res = await ask({ billId: "b1", mode: "send" });
    expect(res.statusCode).toBe(403);
    expect(fetched).toHaveLength(0);
  });
});
