import { beforeEach, describe, expect, it, vi } from "vitest";

import { CACHE_DAYS, gstinChecksumOk, irpToRegisterShape, lookupGstin } from "./gstinLookup.mjs";

/**
 * Cache first, register second, and what happens when the register is
 * down — which is the case worth most of these tests, because it is the
 * one nobody tries by hand.
 */

/* Fabricated. A real customer's GSTIN is never written into a test file. */
const GOOD = "27AAPFU0939F1ZV";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2027-01-01T00:00:00Z");

const REGISTER_ANSWER = {
  Gstin: GOOD,
  LegalName: "UMBRELLA TRADING COMPANY",
  TradeName: "Umbrella",
  AddrBnm: "Sunrise Towers",
  AddrBno: "14",
  AddrFlno: "3rd Floor",
  AddrSt: "MG Road",
  AddrLoc: "Pune",
  StateCode: 27,
  AddrPncd: 411001,
  TxpType: "Regular",
  Status: "ACT",
  BlkStatus: null,
  DtReg: "2018-07-01",
  DtDReg: "",
};

const ENV_SET = {
  CLEARIRP_USERNAME: "u", CLEARIRP_PASSWORD: "p", CLEARIRP_CLIENT_ID: "c",
  CLEARIRP_CLIENT_SECRET: "s", CLEARIRP_GSTIN: "07AAACT5606J1ZX",
  CLEARIRP_BASE_URL: "https://irp.example.test", CLEARIRP_PUBLIC_KEY: "key",
};

let rows;
let upserts;
let rpcCalls;

function fakeAdmin() {
  return {
    from: () => ({
      select: () => ({
        eq: (_col, value) => ({
          maybeSingle: async () => ({ data: rows.get(value) ?? null, error: null }),
        }),
      }),
      upsert: async (row) => { upserts.push(row); rows.set(row.gstin, row); return { error: null }; },
    }),
    rpc: async (name) => { rpcCalls.push(name); return { data: 0, error: null }; },
  };
}

/* lookupGstin talks to the register through irpGstinDetails; the crypto is
   tested against a simulated portal in clearIrp.test.mjs, so here it is the
   decision-making that matters. */
vi.mock("./clearIrp.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, irpGstinDetails: vi.fn() };
});
const { irpGstinDetails } = await import("./clearIrp.mjs");

beforeEach(() => {
  rows = new Map();
  upserts = [];
  rpcCalls = [];
  irpGstinDetails.mockReset();
  irpGstinDetails.mockResolvedValue({ ok: true, details: REGISTER_ANSWER });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const look = (gstin, extra = {}) =>
  lookupGstin(gstin, { admin: fakeAdmin(), env: ENV_SET, now: NOW, ...extra });

describe("the offline check, before a call is spent", () => {
  it("accepts a well-formed GSTIN", () => {
    expect(gstinChecksumOk(GOOD)).toBe(true);
  });

  it("catches a transposition the shape alone would pass", () => {
    /* The error people actually make. A regex cannot see it. */
    expect(gstinChecksumOk("27AAPFU0993F1ZV")).toBe(false);
  });

  it("REFUSES A BAD CHECKSUM WITHOUT ASKING THE REGISTER", async () => {
    const out = await look("27AAPFU0939F1ZX");

    expect(out.ok).toBe(false);
    expect(out.reason).toBe("checksum");
    expect(irpGstinDetails).not.toHaveBeenCalled();
  });

  it("refuses something that is not a GSTIN shape at all", async () => {
    const out = await look("HELLO");
    expect(out.reason).toBe("shape");
    expect(irpGstinDetails).not.toHaveBeenCalled();
  });

  it("tidies case and spacing rather than refusing over them", async () => {
    const out = await look("  27aapfu0939f1zv  ");
    expect(out.ok).toBe(true);
  });
});

describe("the 30-day cache", () => {
  it("asks the register when nothing is stored, and stores what comes back", async () => {
    const out = await look(GOOD);

    expect(out.ok).toBe(true);
    expect(out.source).toBe("register");
    expect(upserts).toHaveLength(1);
    expect(upserts[0].gstin).toBe(GOOD);
    expect(upserts[0].legal_name).toBe("UMBRELLA TRADING COMPANY");
  });

  it("answers from the cache inside the window, spending nothing", async () => {
    rows.set(GOOD, { gstin: GOOD, payload: { lgnm: "Stored" }, fetched_at: new Date(NOW - 5 * DAY).toISOString() });

    const out = await look(GOOD);

    expect(out.source).toBe("cache");
    expect(out.payload.lgnm).toBe("Stored");
    expect(irpGstinDetails).not.toHaveBeenCalled();
  });

  it("re-asks once the answer is older than the window", async () => {
    rows.set(GOOD, { gstin: GOOD, payload: { lgnm: "Stale" }, fetched_at: new Date(NOW - (CACHE_DAYS + 1) * DAY).toISOString() });

    const out = await look(GOOD);

    expect(out.source).toBe("register");
    expect(irpGstinDetails).toHaveBeenCalledTimes(1);
  });

  it("treats the boundary as still fresh at 29 days and spent at 31", async () => {
    rows.set(GOOD, { gstin: GOOD, payload: {}, fetched_at: new Date(NOW - 29 * DAY).toISOString() });
    expect((await look(GOOD)).source).toBe("cache");

    rows.set(GOOD, { gstin: GOOD, payload: {}, fetched_at: new Date(NOW - 31 * DAY).toISOString() });
    expect((await look(GOOD)).source).toBe("register");
  });

  it("lets a signed-in person force a fresh reading", async () => {
    rows.set(GOOD, { gstin: GOOD, payload: { lgnm: "Stored" }, fetched_at: new Date(NOW - 1 * DAY).toISOString() });

    const out = await look(GOOD, { force: true });

    expect(out.source).toBe("register");
  });

  it("sweeps old rows on the way past, so there is no job to forget", async () => {
    await look(GOOD);
    expect(rpcCalls).toContain("purge_gstin_cache");
  });

  it("still answers when the cache cannot be written", async () => {
    const admin = fakeAdmin();
    admin.from = () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      upsert: async () => { throw new Error("read-only replica"); },
    });

    const out = await lookupGstin(GOOD, { admin, env: ENV_SET, now: NOW });

    /* Having the answer matters more than storing it. */
    expect(out.ok).toBe(true);
    expect(out.source).toBe("register");
  });
});

describe("when the register cannot be reached", () => {
  it("SHOWS THE OLD ANSWER RATHER THAN NOTHING, and says it is old", async () => {
    rows.set(GOOD, { gstin: GOOD, payload: { lgnm: "Stored" }, fetched_at: new Date(NOW - 90 * DAY).toISOString() });
    irpGstinDetails.mockResolvedValue({ ok: false, code: "timeout", error: "Clear IRP did not answer within 20 seconds." });

    const out = await look(GOOD);

    expect(out.ok).toBe(true);
    expect(out.stale).toBe(true);
    expect(out.payload.lgnm).toBe("Stored");
    /* The screen has to be able to say so. A month-old answer presented as
       a live one is worse than no answer. */
    expect(out.note).toContain("could not be reached");
  });

  it("fails honestly when there is nothing stored either", async () => {
    irpGstinDetails.mockResolvedValue({ ok: false, code: "timeout", error: "Clear IRP did not answer." });

    const out = await look(GOOD);

    expect(out.ok).toBe(false);
    expect(out.reason).toBe("timeout");
  });

  it("does not overwrite a good stored answer with an outage", async () => {
    rows.set(GOOD, { gstin: GOOD, payload: { lgnm: "Stored" }, fetched_at: new Date(NOW - 90 * DAY).toISOString() });
    irpGstinDetails.mockResolvedValue({ ok: false, code: "unreachable", error: "down" });

    await look(GOOD);

    expect(upserts).toHaveLength(0);
  });

  it("passes on the register's own refusal for an unknown GSTIN", async () => {
    irpGstinDetails.mockResolvedValue({ ok: false, code: "3028", error: "GSTIN is not registered." });

    const out = await look(GOOD);

    expect(out.ok).toBe(false);
    expect(out.error).toContain("not registered");
    /* Never cached: a GSTIN registered tomorrow must not read as unknown
       for the next thirty days. */
    expect(upserts).toHaveLength(0);
  });

  it("does not cache an answer that holds neither a GSTIN nor a name", async () => {
    irpGstinDetails.mockResolvedValue({ ok: true, details: { Status: "ACT" } });

    const out = await look(GOOD);

    expect(out.ok).toBe(false);
    expect(out.reason).toBe("empty");
    expect(upserts).toHaveLength(0);
  });
});

describe("when it is not set up", () => {
  it("names the missing settings", async () => {
    const out = await look(GOOD, { env: {} });

    expect(out.ok).toBe(false);
    expect(out.reason).toBe("not-configured");
    expect(out.error).toContain("CLEARIRP_USERNAME");
  });

  it("still shows a stored answer, labelled", async () => {
    rows.set(GOOD, { gstin: GOOD, payload: { lgnm: "Stored" }, fetched_at: new Date(NOW - 99 * DAY).toISOString() });

    const out = await look(GOOD, { env: {} });

    expect(out.ok).toBe(true);
    expect(out.stale).toBe(true);
    expect(out.note).toContain("isn't connected");
  });
});

describe("turning the register's fields into ours", () => {
  it("maps the IRP's names onto the register's own abbreviations", () => {
    const shaped = irpToRegisterShape(REGISTER_ANSWER);

    expect(shaped).toMatchObject({
      gstin: GOOD,
      lgnm: "UMBRELLA TRADING COMPANY",
      tradeNam: "Umbrella",
      sts: "ACT",
      dty: "Regular",
      rgdt: "2018-07-01",
    });
    expect(shaped.pradr.addr).toMatchObject({
      bnm: "Sunrise Towers", bno: "14", flno: "3rd Floor", st: "MG Road", loc: "Pune", pncd: "411001",
    });
  });

  it("keeps a single-digit state code two characters wide", () => {
    /* StateCode comes back as a number: 7, not "07". Delhi's code is "07"
       and a bare 7 matches no state in the table. */
    expect(irpToRegisterShape({ ...REGISTER_ANSWER, StateCode: 7 }).stateCode).toBe("07");
  });

  it("turns a null into an empty string, never the text 'null'", () => {
    const shaped = irpToRegisterShape({ ...REGISTER_ANSWER, BlkStatus: null, DtDReg: null });
    expect(shaped.blkStatus).toBe("");
    expect(shaped.cxdt).toBe("");
  });

  it("survives a reply with nothing in it", () => {
    expect(irpToRegisterShape(undefined).gstin).toBe("");
  });
});
