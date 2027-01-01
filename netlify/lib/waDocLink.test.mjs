import { describe, expect, it } from "vitest";
import { LINK_SECONDS, docLinkFor, mintDocToken, readDocToken } from "./waDocLink.mjs";
import { mintInvoiceToken } from "./invoicePdfLink.mjs";
import { MAX_DOC_BYTES, parkDocument } from "./waDocStore.mjs";

const env = { JWT_SECRET: "a-secret", CRM_PUBLIC_URL: "https://crm.ttpldelhi.com" };
const ID = "11111111-2222-3333-4444-555555555555";

describe("the token that names a parked document", () => {
  it("comes back out of its own token", () => {
    const claim = readDocToken(mintDocToken(ID, env), env);
    expect(claim?.docId).toBe(ID);
  });

  it("refuses a forged signature", () => {
    const token = mintDocToken(ID, env);
    const [payload] = token.split(".");
    expect(readDocToken(`${payload}.not-the-mac`, env)).toBeNull();
  });

  it("refuses a payload edited to name another document", () => {
    /* The attack this stops: take your own valid link, change the id in
       it, read somebody else's quotation. */
    const token = mintDocToken(ID, env);
    const [, mac] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ d: "another-id", e: 2 ** 31 }))
      .toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(readDocToken(`${forged}.${mac}`, env)).toBeNull();
  });

  it("expires after 48 hours", () => {
    const now = Date.now();
    const token = mintDocToken(ID, env, now);
    expect(readDocToken(token, env, now + (LINK_SECONDS - 60) * 1000)?.docId).toBe(ID);
    expect(readDocToken(token, env, now + (LINK_SECONDS + 60) * 1000)).toBeNull();
  });

  it("will not mint without a secret to sign with", () => {
    /* Better no link than one Meta cannot be answered about. */
    expect(mintDocToken(ID, {})).toBe("");
    expect(readDocToken(mintDocToken(ID, env), {})).toBeNull();
  });

  it("is not interchangeable with an invoice token", () => {
    /* DOMAIN SEPARATION. Both are signed from JWT_SECRET, and a token
       for one endpoint must be worthless at the other. */
    expect(readDocToken(mintInvoiceToken(ID, env), env)).toBeNull();
  });

  it("survives rubbish without throwing", () => {
    for (const bad of ["", ".", "a.b", "....", null, undefined, "%%%.%%%"]) {
      expect(readDocToken(bad, env)).toBeNull();
    }
  });
});

describe("the public link", () => {
  it("is an absolute https URL at /api/wa-doc", () => {
    expect(docLinkFor("tok", env)).toBe("https://crm.ttpldelhi.com/api/wa-doc?t=tok");
  });

  it("refuses to build a link that is not https", () => {
    /* Meta will not fetch http, and a localhost link only works on the
       developer's own machine. */
    expect(docLinkFor("tok", { CRM_PUBLIC_URL: "http://localhost:8888" })).toBe("");
    expect(docLinkFor("tok", {})).toBe("");
  });

  it("escapes the token into the query string", () => {
    expect(docLinkFor("a+b/c", env)).toContain("t=a%2Bb%2Fc");
  });
});

/** A Supabase-shaped double that records what it was asked to insert. */
const fakeAdmin = ({ id = ID, error = null } = {}) => {
  const calls = { inserted: null, purged: 0 };
  return {
    calls,
    rpc: async (name) => { if (name === "purge_wa_documents") calls.purged += 1; return {}; },
    from: () => ({
      insert: (row) => {
        calls.inserted = row;
        return { select: () => ({ single: async () => (error ? { error } : { data: { id } }) }) };
      },
    }),
  };
};

const pdf = Buffer.from("%PDF-1.4 a quotation");

describe("parking a PDF for Meta to fetch", () => {
  it("stores the bytes and hands back a link", async () => {
    const admin = fakeAdmin();
    const out = await parkDocument(admin, {
      companyId: "co-1", filename: "TZ-QT-001.pdf", bytes: pdf, env,
    });

    expect(out.ok).toBe(true);
    expect(out.link).toBe(`https://crm.ttpldelhi.com/api/wa-doc?t=${encodeURIComponent(mintDocToken(ID, env))}`);
    expect(out.filename).toBe("TZ-QT-001.pdf");
    expect(admin.calls.inserted.content).toBe(pdf.toString("base64"));
    expect(admin.calls.inserted.bytes).toBe(pdf.byteLength);
    expect(admin.calls.inserted.company_id).toBe("co-1");
  });

  it("accepts base64 as well as a buffer", async () => {
    const out = await parkDocument(fakeAdmin(), {
      companyId: "co-1", filename: "x.pdf", bytes: pdf.toString("base64"), env,
    });
    expect(out.ok).toBe(true);
  });

  it("sweeps expired rows on the way past", async () => {
    /* A sweep on a schedule is a job somebody has to remember exists. */
    const admin = fakeAdmin();
    await parkDocument(admin, { companyId: "co-1", filename: "x.pdf", bytes: pdf, env });
    expect(admin.calls.purged).toBe(1);
  });

  it("refuses when there is no PDF at all", async () => {
    /* A document template sent without its document arrives as a message
       about a PDF that is not there, over the company's name. */
    const out = await parkDocument(fakeAdmin(), { companyId: "co-1", filename: "x.pdf", bytes: "", env });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/no PDF/i);
  });

  it("refuses a PDF too large for WhatsApp", async () => {
    const huge = Buffer.alloc(MAX_DOC_BYTES + 1);
    const out = await parkDocument(fakeAdmin(), { companyId: "co-1", filename: "x.pdf", bytes: huge, env });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/too large/i);
  });

  it("refuses before writing a row when it cannot sign the link", async () => {
    /* Writing first would park a customer's document for two days for a
       message that was never sent. */
    const admin = fakeAdmin();
    const out = await parkDocument(admin, {
      companyId: "co-1", filename: "x.pdf", bytes: pdf,
      env: { CRM_PUBLIC_URL: "https://crm.ttpldelhi.com" },
    });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/JWT_SECRET/);
    expect(admin.calls.inserted).toBeNull();
  });

  it("refuses before writing a row when it has no public address", async () => {
    const admin = fakeAdmin();
    const out = await parkDocument(admin, {
      companyId: "co-1", filename: "x.pdf", bytes: pdf, env: { JWT_SECRET: "a-secret" },
    });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/CRM_PUBLIC_URL/);
    expect(admin.calls.inserted).toBeNull();
  });

  it("says so when the row cannot be written", async () => {
    const out = await parkDocument(fakeAdmin({ error: { message: "table is gone" } }), {
      companyId: "co-1", filename: "x.pdf", bytes: pdf, env,
    });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/table is gone/);
  });

  it("never puts the signing secret in what it returns", async () => {
    const out = await parkDocument(fakeAdmin(), { companyId: "co-1", filename: "x.pdf", bytes: pdf, env });
    expect(JSON.stringify(out)).not.toContain("a-secret");
  });
});
