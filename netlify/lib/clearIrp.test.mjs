import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  decryptWithSek,
  irpAuthenticate,
  irpConfigured,
  irpGstinDetails,
  irpMissing,
  irpSettings,
  readIrpError,
  resetIrpToken,
} from "./clearIrp.mjs";

/**
 * The Clear IRP client, tested against a Clear IRP that is a real one in
 * every respect that matters.
 *
 * WHY A SIMULATED PORTAL AND NOT A STUBBED fetch(). The hard part of this
 * integration is not the HTTP — it is two layers of cryptography with
 * different keys, where a mistake produces unreadable bytes rather than an
 * error. A stub that returns `{Status: 1, Data: {...}}` in plain text would
 * pass whatever the client did with the RSA blob and the session key, which
 * is precisely the part that can be wrong.
 *
 * So the portal below does the real work, in the opposite direction, per
 * the ClearIRP API specification:
 *
 *   - generates a genuine RSA key pair and decrypts what the client sent
 *   - reads the AppKey out of the decrypted credentials
 *   - AES-256-ECB encrypts a session key WITH THAT AppKey and returns it
 *   - AES-256-ECB encrypts the GSTIN details with the session key
 *
 * If the client can hold a conversation with this, it has implemented the
 * specification. The one thing it cannot prove is that the real portal
 * reads the spec the same way — which is why nothing here is reported as a
 * live verification.
 */

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();

/* From the specification's own worked example. A fabricated GSTIN in a
   fabricated register — no real customer is named in this file. */
const SAMPLE = {
  Gstin: "29AWGPV7107B1Z1",
  TradeName: "VIKAS EXPORTS",
  LegalName: "VIKASEXPORTS ",
  AddrBnm: "RAMANAGARA",
  AddrBno: "562160",
  AddrFlno: "1st floor",
  AddrSt: "6th main",
  AddrLoc: "CHANNAPATNA",
  StateCode: 29,
  AddrPncd: 562160,
  TxpType: "REG",
  Status: "ACT",
  BlkStatus: null,
  DtReg: "2021-05-03",
  DtDReg: "",
};

const ENV = {
  CLEARIRP_USERNAME: "API_techzoidcrm",
  CLEARIRP_PASSWORD: "not-the-real-one",
  CLEARIRP_CLIENT_ID: "client-id-here",
  CLEARIRP_CLIENT_SECRET: "client-secret-here",
  CLEARIRP_GSTIN: "07AAACT5606J1ZX",
  CLEARIRP_BASE_URL: "https://irp.example.test",
  CLEARIRP_PUBLIC_KEY: PUBLIC_PEM,
};

const aesEncrypt = (key, plain) => {
  const c = crypto.createCipheriv("aes-256-ecb", key, null);
  return Buffer.concat([c.update(Buffer.from(plain)), c.final()]).toString("base64");
};

/** A Clear IRP that does the real crypto. */
function portal(options = {}) {
  const state = {
    sessionKey: options.sessionKey ?? crypto.randomBytes(32),
    authCalls: 0,
    gstinCalls: 0,
    lastAuthHeaders: null,
    lastGstinHeaders: null,
    lastGstinUrl: "",
    credentialsSeen: null,
  };

  const fetchImpl = vi.fn(async (url, init) => {
    const headers = init.headers ?? {};

    if (String(url).includes("/auth")) {
      state.authCalls += 1;
      state.lastAuthHeaders = headers;

      const sent = JSON.parse(init.body);
      /* Decrypt exactly as the portal would. A client that sent the wrong
         padding, or base64 of base64, fails right here. */
      const plain = crypto.privateDecrypt(
        { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING },
        Buffer.from(sent.Data, "base64"),
      );
      const creds = JSON.parse(plain.toString("utf8"));
      state.credentialsSeen = creds;

      if (options.authFails) {
        return new Response(
          JSON.stringify({
            status: "0",
            Data: null,
            ErrorDetails: Buffer.from(
              JSON.stringify([{ ErrorCode: "1005", ErrorMessage: "Invalid login credentials." }]),
            ).toString("base64"),
          }),
          { status: 200 },
        );
      }

      const appKey = Buffer.from(creds.AppKey, "base64");
      return new Response(
        JSON.stringify({
          Status: 1,
          Data: {
            ClientId: "client-id-here",
            UserName: creds.UserName,
            AuthToken: options.token ?? "token-" + state.authCalls,
            /* The session key, encrypted with the client's own AppKey. */
            Sek: aesEncrypt(appKey, state.sessionKey),
            TokenExpiry: "2027-01-01 23:59:59",
          },
          ErrorDetails: null,
          InfoDtls: null,
        }),
        { status: 200 },
      );
    }

    state.gstinCalls += 1;
    state.lastGstinHeaders = headers;
    state.lastGstinUrl = String(url);

    if (options.gstinStatus401 && state.gstinCalls === 1) {
      return new Response(JSON.stringify({ status: "0" }), { status: 401 });
    }
    if (options.gstinUnknown) {
      return new Response(
        JSON.stringify({
          status: "0",
          Data: null,
          ErrorDetails: Buffer.from(
            JSON.stringify([{ ErrorCode: "3028", ErrorMessage: "GSTIN is not registered on e-invoice system." }]),
          ).toString("base64"),
        }),
        { status: 200 },
      );
    }

    const key = options.wrongSessionKey ? crypto.randomBytes(32) : state.sessionKey;
    return new Response(
      JSON.stringify({
        status: "1",
        data: aesEncrypt(key, JSON.stringify(options.details ?? SAMPLE)),
        ErrorDetails: null,
        InfoDtls: null,
      }),
      { status: 200 },
    );
  });

  return { state, fetchImpl };
}

beforeEach(() => {
  resetIrpToken();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  resetIrpToken();
});

describe("what counts as set up", () => {
  it("names every missing setting, not just the first", () => {
    expect(irpMissing({})).toEqual([
      "CLEARIRP_USERNAME", "CLEARIRP_PASSWORD", "CLEARIRP_CLIENT_ID",
      "CLEARIRP_CLIENT_SECRET", "CLEARIRP_GSTIN", "CLEARIRP_BASE_URL",
      "CLEARIRP_PUBLIC_KEY",
    ]);
  });

  it("is configured only when all seven are there", () => {
    expect(irpConfigured(ENV)).toBe(true);
    const { CLEARIRP_PUBLIC_KEY: _drop, ...short } = ENV;
    expect(irpConfigured(short)).toBe(false);
    expect(irpMissing(short)).toEqual(["CLEARIRP_PUBLIC_KEY"]);
  });

  it("strips a trailing slash off the base URL, so paths do not double up", () => {
    expect(irpSettings({ ...ENV, CLEARIRP_BASE_URL: "https://irp.example.test/" }).baseUrl)
      .toBe("https://irp.example.test");
  });
});

describe("authentication", () => {
  it("encrypts the credentials so the portal, and only the portal, can read them", async () => {
    const { state, fetchImpl } = portal();
    const out = await irpAuthenticate({ env: ENV, fetchImpl });

    expect(out.ok).toBe(true);
    expect(state.credentialsSeen.UserName).toBe("API_techzoidcrm");
    expect(state.credentialsSeen.Password).toBe("not-the-real-one");

    /* The password is not in the request body in any readable form. This
       is the property the whole RSA step exists for. */
    expect(fetchImpl.mock.calls[0][1].body).not.toContain("not-the-real-one");
  });

  it("sends a 32-byte AppKey, fresh every time", async () => {
    const first = portal();
    await irpAuthenticate({ env: first.fetchImpl ? ENV : ENV, fetchImpl: first.fetchImpl });
    const keyA = first.state.credentialsSeen.AppKey;

    resetIrpToken();
    const second = portal();
    await irpAuthenticate({ env: ENV, fetchImpl: second.fetchImpl });
    const keyB = second.state.credentialsSeen.AppKey;

    expect(Buffer.from(keyA, "base64")).toHaveLength(32);
    expect(keyA).toHaveLength(44);
    /* Reusing it would let anyone who ever saw one Sek decrypt the next. */
    expect(keyA).not.toBe(keyB);
  });

  it("puts the client id, secret and our own GSTIN in the headers", async () => {
    const { state, fetchImpl } = portal();
    await irpAuthenticate({ env: ENV, fetchImpl });
    expect(state.lastAuthHeaders).toMatchObject({
      client_id: "client-id-here",
      client_secret: "client-secret-here",
      Gstin: "07AAACT5606J1ZX",
    });
  });

  it("DECRYPTS THE SESSION KEY with the AppKey it sent", async () => {
    const sessionKey = crypto.randomBytes(32);
    const { fetchImpl } = portal({ sessionKey });
    const out = await irpAuthenticate({ env: ENV, fetchImpl });

    expect(out.ok).toBe(true);
    expect(Buffer.compare(out.sek, sessionKey)).toBe(0);
  });

  it("reuses the token rather than authenticating for every lookup", async () => {
    const { state, fetchImpl } = portal();
    await irpAuthenticate({ env: ENV, fetchImpl });
    const again = await irpAuthenticate({ env: ENV, fetchImpl });

    expect(state.authCalls).toBe(1);
    expect(again.cached).toBe(true);
  });

  it("hands back the portal's own words when the credentials are refused", async () => {
    const { fetchImpl } = portal({ authFails: true });
    const out = await irpAuthenticate({ env: ENV, fetchImpl });

    expect(out.ok).toBe(false);
    expect(out.code).toBe("1005");
    expect(out.error).toContain("Invalid login credentials");
  });

  it("says what is missing instead of calling with half the settings", async () => {
    const { state, fetchImpl } = portal();
    const out = await irpAuthenticate({ env: { ...ENV, CLEARIRP_PASSWORD: "" }, fetchImpl });

    expect(out.ok).toBe(false);
    expect(out.code).toBe("not-configured");
    expect(out.error).toContain("CLEARIRP_PASSWORD");
    expect(state.authCalls).toBe(0);
  });

  it("blames the certificate, not the credentials, when the key will not parse", async () => {
    /* Otherwise this reads as "wrong password" and somebody resets one. */
    const { fetchImpl } = portal();
    const out = await irpAuthenticate({ env: { ...ENV, CLEARIRP_PUBLIC_KEY: "not a key" }, fetchImpl });

    expect(out.ok).toBe(false);
    expect(out.code).toBe("bad-public-key");
    expect(out.error).toContain("CLEARIRP_PUBLIC_KEY");
  });

  it("accepts a bare base64 certificate body as well as full PEM", async () => {
    const bare = PUBLIC_PEM
      .replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
    const { fetchImpl } = portal();
    const out = await irpAuthenticate({ env: { ...ENV, CLEARIRP_PUBLIC_KEY: bare }, fetchImpl });
    expect(out.ok).toBe(true);
  });

  it("says the base URL is wrong when an HTML page comes back", async () => {
    /* The web portal is behind a CDN that refuses POST. Pointing at it
       gives an HTML error page, and "unexpected token <" helps nobody. */
    const fetchImpl = async () => new Response("<html>403 Forbidden</html>", { status: 403 });
    const out = await irpAuthenticate({ env: ENV, fetchImpl });

    expect(out.ok).toBe(false);
    expect(out.code).toBe("bad-response");
    expect(out.error).toContain("CLEARIRP_BASE_URL");
  });

  it("reports a timeout as a timeout", async () => {
    const fetchImpl = async () => { const e = new Error("aborted"); e.name = "AbortError"; throw e; };
    const out = await irpAuthenticate({ env: ENV, fetchImpl });

    expect(out.ok).toBe(false);
    expect(out.code).toBe("timeout");
  });
});

describe("reading a GSTIN", () => {
  it("decrypts the register's answer with the session key", async () => {
    const { fetchImpl } = portal();
    const out = await irpGstinDetails("29AWGPV7107B1Z1", { env: ENV, fetchImpl });

    expect(out.ok).toBe(true);
    expect(out.details.LegalName).toBe("VIKASEXPORTS ");
    expect(out.details.Status).toBe("ACT");
    expect(out.details.AddrPncd).toBe(562160);
  });

  it("asks the documented path, with the GSTIN in the URL", async () => {
    const { state, fetchImpl } = portal();
    await irpGstinDetails("29AWGPV7107B1Z1", { env: ENV, fetchImpl });
    expect(state.lastGstinUrl)
      .toBe("https://irp.example.test/eivital/v1.04/Master/gstin/29AWGPV7107B1Z1");
  });

  it("carries the auth token and the user name, as the spec requires", async () => {
    const { state, fetchImpl } = portal({ token: "tok-abc" });
    await irpGstinDetails("29AWGPV7107B1Z1", { env: ENV, fetchImpl });

    expect(state.lastGstinHeaders).toMatchObject({
      AuthToken: "tok-abc",
      user_name: "API_techzoidcrm",
      client_id: "client-id-here",
      Gstin: "07AAACT5606J1ZX",
    });
  });

  it("NEVER GENERATES AN IRN — it only ever calls auth and Master/gstin", async () => {
    /* The brief said to leave the e-invoice functions alone. An IRN is a
       filed legal document; a CRM auto-fill must not be able to mint one. */
    const { state, fetchImpl } = portal();
    await irpGstinDetails("29AWGPV7107B1Z1", { env: ENV, fetchImpl });

    const paths = fetchImpl.mock.calls.map((c) => new URL(c[0]).pathname);
    expect(paths).toEqual(["/eivital/v1.04/auth", "/eivital/v1.04/Master/gstin/29AWGPV7107B1Z1"]);
    expect(paths.some((p) => /irn|ewb|waybill|cancel/i.test(p))).toBe(false);
    expect(state.gstinCalls).toBe(1);
  });

  it("passes on the register's reason for an unknown GSTIN", async () => {
    const { fetchImpl } = portal({ gstinUnknown: true });
    const out = await irpGstinDetails("29AWGPV7107B1Z1", { env: ENV, fetchImpl });

    expect(out.ok).toBe(false);
    expect(out.code).toBe("3028");
    expect(out.error).toContain("not registered");
  });

  it("re-authenticates once when the token has expired mid-flight", async () => {
    const { state, fetchImpl } = portal({ gstinStatus401: true });
    const out = await irpGstinDetails("29AWGPV7107B1Z1", { env: ENV, fetchImpl });

    expect(out.ok).toBe(true);
    expect(state.authCalls).toBe(2);
    expect(state.gstinCalls).toBe(2);
  });

  it("gives up rather than looping when a fresh token still cannot decrypt", async () => {
    const { state, fetchImpl } = portal({ wrongSessionKey: true });
    const out = await irpGstinDetails("29AWGPV7107B1Z1", { env: ENV, fetchImpl });

    expect(out.ok).toBe(false);
    expect(out.code).toBe("bad-payload");
    /* Exactly one retry. A loop here would spend calls until something
       else broke. */
    expect(state.gstinCalls).toBe(2);
  });
});

describe("the small pieces", () => {
  it("decodes a base64 error array", () => {
    const raw = Buffer.from(JSON.stringify([{ ErrorCode: "2150", ErrorMessage: "Duplicate IRN" }])).toString("base64");
    expect(readIrpError(raw)).toEqual({ code: "2150", message: "Duplicate IRN" });
  });

  it("survives an error body that is neither base64 nor JSON", () => {
    expect(readIrpError("service unavailable").message).toBe("service unavailable");
  });

  it("round-trips a payload through the session key", () => {
    const key = crypto.randomBytes(32);
    expect(decryptWithSek(aesEncrypt(key, '{"a":1}'), key)).toBe('{"a":1}');
  });
});
