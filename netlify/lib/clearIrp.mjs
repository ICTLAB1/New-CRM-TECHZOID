import crypto from "node:crypto";

/**
 * TechZoid's own Clear IRP (IRP 4) credentials, used to read the GST
 * register.
 *
 * WHAT THIS IS FOR, AND WHAT IT DELIBERATELY IS NOT. Clear IRP is an
 * Invoice Registration Portal: its main business is minting IRNs for
 * e-invoices. This file uses exactly two of its calls — authenticate, and
 * read a GSTIN — and nothing here can generate, cancel or touch an IRN.
 * That is not an oversight. An IRN is a legal act: once minted against our
 * GSTIN it is a filed document, and a bug in a CRM auto-fill must not be
 * able to file one. The brief said to leave the e-invoice functions alone
 * and this file is built so that the rest of the CRM *cannot* reach them.
 *
 * THE CRYPTO, BECAUSE IT IS UNUSUAL AND EASY TO GET WRONG. The IRP does not
 * take an API key in a header. Authentication is:
 *
 *   1. We invent a 32-byte AppKey, fresh for every authentication.
 *   2. {UserName, Password, AppKey, ForceRefreshAccessToken} is encrypted
 *      with the e-Invoice system's RSA PUBLIC key and sent as "Data". The
 *      password therefore never crosses the wire in a form anybody but the
 *      IRP can read — not even a proxy holding a trusted certificate.
 *   3. The reply carries a Session Encryption Key ("Sek"), itself encrypted
 *      with the AppKey we just invented. Decrypting it proves the reply came
 *      from someone who could read our RSA blob.
 *   4. Every later response body is AES-encrypted with that Sek.
 *
 * So there are two layers, with different keys, and a mistake in either
 * surfaces as unreadable bytes rather than a clear error. Each step below
 * says which key it is using and why.
 *
 * WHY THE PUBLIC KEY IS CONFIGURATION AND NOT A CONSTANT. It is an RSA
 * certificate issued to the e-Invoice system, it is rotated, and it differs
 * between sandbox and production. Pinning a copy in the repository would
 * mean a silent outage on the day it rotates, diagnosed as "auth stopped
 * working". It is read from the environment with everything else.
 *
 * NOTHING HERE IS EVER LOGGED. Not the password, not the AppKey, not the
 * Sek, not the auth token. The errors this file returns are written to be
 * shown to a person and carry no secret material.
 */

/* 360 minutes on production, 60 on sandbox, per the spec. We re-authenticate
   at 300 to leave room: a token that expires mid-request costs a user-visible
   failure, and authenticating again is cheap — within the window the IRP
   hands back the same token anyway. */
const TOKEN_LIFE_MS = 300 * 60 * 1000;
const TIMEOUT_MS = 20_000;

const PATHS = {
  auth: "/eivital/v1.04/auth",
  /* Master/gstin reads the IRP's own copy. There is also Master/syncgstin,
     which forces a refresh from the GST common portal — deliberately not
     used: it is the heavier call, and a customer's registration does not
     change between one quotation and the next. */
  gstin: "/eivital/v1.04/Master/gstin/",
};

export const IRP_ENV_KEYS = [
  "CLEARIRP_USERNAME",
  "CLEARIRP_PASSWORD",
  "CLEARIRP_CLIENT_ID",
  "CLEARIRP_CLIENT_SECRET",
  "CLEARIRP_GSTIN",
  "CLEARIRP_BASE_URL",
  "CLEARIRP_PUBLIC_KEY",
];

export function irpSettings(env = process.env) {
  return {
    username: String(env.CLEARIRP_USERNAME ?? "").trim(),
    password: String(env.CLEARIRP_PASSWORD ?? ""),
    clientId: String(env.CLEARIRP_CLIENT_ID ?? "").trim(),
    clientSecret: String(env.CLEARIRP_CLIENT_SECRET ?? "").trim(),
    /* Our own GSTIN. It goes in a header on every call: the IRP bills and
       audits against the taxpayer asking, not the one being asked about. */
    gstin: String(env.CLEARIRP_GSTIN ?? "").trim().toUpperCase(),
    baseUrl: String(env.CLEARIRP_BASE_URL ?? "").trim().replace(/\/+$/, ""),
    publicKey: String(env.CLEARIRP_PUBLIC_KEY ?? "").trim(),
  };
}

/** Which settings are missing, by name — so the screen can say which one. */
export function irpMissing(env = process.env) {
  const s = irpSettings(env);
  const missing = [];
  if (!s.username) missing.push("CLEARIRP_USERNAME");
  if (!s.password) missing.push("CLEARIRP_PASSWORD");
  if (!s.clientId) missing.push("CLEARIRP_CLIENT_ID");
  if (!s.clientSecret) missing.push("CLEARIRP_CLIENT_SECRET");
  if (!s.gstin) missing.push("CLEARIRP_GSTIN");
  if (!s.baseUrl) missing.push("CLEARIRP_BASE_URL");
  if (!s.publicKey) missing.push("CLEARIRP_PUBLIC_KEY");
  return missing;
}

export function irpConfigured(env = process.env) {
  return irpMissing(env).length === 0;
}

/* One cached token per process. The IRP returns the same token for any
   authentication inside the window, so this mostly saves latency — but it
   also holds the Sek, which is NOT reissued with it: a new authentication
   mints a new Sek against a new AppKey, and an old Sek cannot decrypt a new
   response. Token and Sek therefore live and die together, in one object. */
let cached = null;

/** Tests and the diagnostics endpoint; never called in normal operation. */
export function resetIrpToken() {
  cached = null;
}

export function irpTokenLifeSeconds() {
  if (!cached) return 0;
  return Math.max(0, Math.round((cached.expiresAt - Date.now()) / 1000));
}

/** An RSA certificate may arrive as a bare base64 body or as full PEM. */
function asPem(key) {
  const trimmed = key.trim();
  if (trimmed.includes("-----BEGIN")) return trimmed;
  const body = trimmed.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? "";
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----\n`;
}

async function postJson(url, headers, body, fetchImpl) {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), TIMEOUT_MS);
  try {
    const resp = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...headers },
      body: JSON.stringify(body),
      signal: control.signal,
    });
    const text = await resp.text();
    return { status: resp.status, text };
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url, headers, fetchImpl) {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), TIMEOUT_MS);
  try {
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json", ...headers },
      signal: control.signal,
    });
    const text = await resp.text();
    return { status: resp.status, text };
  } finally {
    clearTimeout(timer);
  }
}

/* The IRP is inconsistent about case — the spec shows "Status" in one
   response and "status" in another, on the same page. Read both rather than
   have a lookup silently report failure because of a capital letter. */
function pick(bag, ...names) {
  for (const name of names) {
    if (bag && bag[name] !== undefined && bag[name] !== null) return bag[name];
  }
  return undefined;
}

function succeeded(bag) {
  return String(pick(bag, "Status", "status") ?? "") === "1";
}

/**
 * Errors come back base64-encoded, holding a JSON array of
 * {ErrorCode, ErrorMessage}. Decoding is best-effort on purpose: a failure
 * we cannot decode is still a failure, and must not become an exception that
 * hides it.
 */
export function readIrpError(raw) {
  const out = { code: "", message: "" };
  if (!raw) return out;
  const original = String(raw).trim();

  const fields = (text) => {
    const parsed = JSON.parse(text);
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    return {
      code: String(pick(first, "ErrorCode", "errorCode") ?? ""),
      message: String(pick(first, "ErrorMessage", "errorMessage") ?? ""),
    };
  };

  /* Already JSON — some gateways decode it on the way through. */
  try {
    return fields(original);
  } catch { /* not JSON; try base64 below */ }

  /* Node's base64 decoder does not throw on input that merely looks like
     base64: "service unavailable" decodes happily into rubbish. So the
     test is whether what comes out parses as JSON, not whether decoding
     raised — otherwise a plain-text message from the portal is replaced
     by mojibake and the reason for the failure is lost. */
  try {
    return fields(Buffer.from(original, "base64").toString("utf8"));
  } catch { /* neither; fall through to the text itself */ }

  out.message = original.slice(0, 300);
  return out;
}

/**
 * Authenticate, and keep the token and its session key.
 *
 * Returns {ok:true, authToken, sek} or {ok:false, error, code}. It never
 * throws for an IRP refusal — a wrong password is an answer, and the caller
 * has to be able to show it.
 */
export async function irpAuthenticate({ env = process.env, fetchImpl = fetch, force = false } = {}) {
  if (!force && cached && cached.expiresAt > Date.now()) {
    return { ok: true, authToken: cached.authToken, sek: cached.sek, cached: true };
  }

  const missing = irpMissing(env);
  if (missing.length) {
    return { ok: false, error: `Clear IRP is not set up yet — ${missing.join(", ")} missing.`, code: "not-configured" };
  }
  const s = irpSettings(env);

  /* Fresh for every authentication, never reused and never stored. It is the
     only thing that can decrypt the Sek we are about to be given. */
  const appKey = crypto.randomBytes(32);

  let data;
  try {
    data = crypto
      .publicEncrypt(
        { key: asPem(s.publicKey), padding: crypto.constants.RSA_PKCS1_PADDING },
        Buffer.from(
          JSON.stringify({
            UserName: s.username,
            Password: s.password,
            AppKey: appKey.toString("base64"),
            ForceRefreshAccessToken: true,
          }),
          "utf8",
        ),
      )
      .toString("base64");
  } catch (err) {
    /* A malformed certificate fails here rather than as a puzzling rejection
       from the IRP, which would otherwise look like wrong credentials. */
    return {
      ok: false,
      code: "bad-public-key",
      error: `The e-Invoice public key could not be read: ${err?.message ?? err}. Check CLEARIRP_PUBLIC_KEY holds the certificate's public key.`,
    };
  }

  let resp;
  try {
    resp = await postJson(
      s.baseUrl + PATHS.auth,
      { client_id: s.clientId, client_secret: s.clientSecret, Gstin: s.gstin },
      { Data: data },
      fetchImpl,
    );
  } catch (err) {
    const timedOut = err?.name === "AbortError";
    return {
      ok: false,
      code: timedOut ? "timeout" : "unreachable",
      error: timedOut
        ? "Clear IRP did not answer within 20 seconds."
        : `Clear IRP could not be reached: ${err?.message ?? err}`,
    };
  }

  let body;
  try {
    body = JSON.parse(resp.text);
  } catch {
    /* An HTML error page, typically a gateway or a wrong base URL. Saying so
       is more use than "unexpected token < in JSON". */
    return {
      ok: false,
      code: "bad-response",
      error: `Clear IRP answered ${resp.status} with something that was not JSON. Check CLEARIRP_BASE_URL points at the API, not the web portal.`,
    };
  }

  if (!succeeded(body)) {
    const err = readIrpError(pick(body, "ErrorDetails", "errorDetails"));
    return {
      ok: false,
      code: err.code || "refused",
      error: err.message || "Clear IRP refused the credentials.",
    };
  }

  const payload = pick(body, "Data", "data") ?? {};
  const authToken = String(pick(payload, "AuthToken", "authToken") ?? "");
  const sekRaw = String(pick(payload, "Sek", "sek") ?? "");
  if (!authToken || !sekRaw) {
    return { ok: false, code: "bad-response", error: "Clear IRP authenticated but returned no token." };
  }

  /* The Sek is AES-256-ECB, encrypted with the AppKey we invented above.
     Decrypting it yields the key every later response is encrypted with. */
  let sek;
  try {
    const decipher = crypto.createDecipheriv("aes-256-ecb", appKey, null);
    sek = Buffer.concat([decipher.update(Buffer.from(sekRaw, "base64")), decipher.final()]);
  } catch (err) {
    return {
      ok: false,
      code: "bad-sek",
      error: `The session key from Clear IRP could not be decrypted: ${err?.message ?? err}`,
    };
  }

  cached = { authToken, sek, expiresAt: Date.now() + TOKEN_LIFE_MS };
  return { ok: true, authToken, sek, cached: false };
}

/** Decrypt a response body with the session key. Exported for its tests. */
export function decryptWithSek(dataB64, sek) {
  const decipher = crypto.createDecipheriv("aes-256-ecb", sek, null);
  const plain = Buffer.concat([
    decipher.update(Buffer.from(String(dataB64), "base64")),
    decipher.final(),
  ]);
  return plain.toString("utf8");
}

/**
 * Read one GSTIN from the register.
 *
 * Returns {ok:true, details} with the IRP's own field names untouched —
 * turning them into something the CRM understands is a separate job, done
 * and tested elsewhere. Mixing transport with meaning is how a renamed field
 * becomes a blank address nobody notices.
 */
export async function irpGstinDetails(gstin, { env = process.env, fetchImpl = fetch, retried = false } = {}) {
  const auth = await irpAuthenticate({ env, fetchImpl });
  if (!auth.ok) return auth;

  const s = irpSettings(env);
  let resp;
  try {
    resp = await getJson(
      s.baseUrl + PATHS.gstin + encodeURIComponent(gstin),
      {
        client_id: s.clientId,
        client_secret: s.clientSecret,
        Gstin: s.gstin,
        user_name: s.username,
        AuthToken: auth.authToken,
      },
      fetchImpl,
    );
  } catch (err) {
    const timedOut = err?.name === "AbortError";
    return {
      ok: false,
      code: timedOut ? "timeout" : "unreachable",
      error: timedOut
        ? "Clear IRP did not answer within 20 seconds."
        : `Clear IRP could not be reached: ${err?.message ?? err}`,
    };
  }

  /* A token can expire between our clock and theirs. One silent retry with a
     fresh token, once — beyond that something is actually wrong and looping
     would just spend calls. */
  if (resp.status === 401 && !retried) {
    resetIrpToken();
    return irpGstinDetails(gstin, { env, fetchImpl, retried: true });
  }

  let body;
  try {
    body = JSON.parse(resp.text);
  } catch {
    return {
      ok: false,
      code: "bad-response",
      error: `Clear IRP answered ${resp.status} with something that was not JSON.`,
    };
  }

  if (!succeeded(body)) {
    const err = readIrpError(pick(body, "ErrorDetails", "errorDetails"));
    return {
      ok: false,
      code: err.code || "refused",
      error: err.message || "Clear IRP could not return details for that GSTIN.",
    };
  }

  const dataRaw = pick(body, "Data", "data");
  if (!dataRaw) return { ok: false, code: "bad-response", error: "Clear IRP returned no details." };

  let details;
  try {
    details = JSON.parse(decryptWithSek(dataRaw, auth.sek));
  } catch (err) {
    /* Almost always a stale Sek against a reused token. Worth one fresh
       authentication before giving up. */
    if (!retried) {
      resetIrpToken();
      return irpGstinDetails(gstin, { env, fetchImpl, retried: true });
    }
    return {
      ok: false,
      code: "bad-payload",
      error: `The details from Clear IRP could not be read: ${err?.message ?? err}`,
    };
  }

  return { ok: true, details };
}
