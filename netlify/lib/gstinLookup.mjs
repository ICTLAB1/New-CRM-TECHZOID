import { irpConfigured, irpGstinDetails, irpMissing } from "./clearIrp.mjs";

/**
 * One GSTIN lookup: cache first, register second, never the browser.
 *
 * WHAT THIS FILE DECIDES, AND WHAT IT DOES NOT. It decides whether a
 * cached answer is still good, whether to spend a call, and what to hand
 * back when the register cannot be reached. It does NOT decide what the
 * answer means — whether a status counts as active, whether a name
 * disagrees with the one typed in, what to write onto a customer record.
 * All of that already lives in src/domain/verification/, is tested there,
 * and runs in the browser where the person can see and correct it.
 *
 * THE ONE HARD RULE. The register is asked about a GSTIN only after the
 * GSTIN has passed the offline checksum. A malformed number cannot be
 * registered to anybody, so asking is a call spent to be told what
 * fifteen characters of arithmetic already knew.
 */

export const CACHE_DAYS = 30;
const CACHE_MS = CACHE_DAYS * 24 * 60 * 60 * 1000;

/* The same 15-character shape the rest of the CRM enforces. Checked again
   here because a request does not have to come from the app. */
const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

const GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * The statutory GSTIN checksum, duplicated from the browser's
 * src/domain/gstin/validate.ts.
 *
 * DUPLICATION ON PURPOSE. That file is TypeScript the functions cannot
 * import, and the alternative — trusting the browser's word that a number
 * is well-formed — would mean anybody who can call this endpoint can spend
 * TechZoid's IRP calls on fifteen random characters. The algorithm is
 * statutory and has not changed since 2017; of the things worth keeping in
 * one place, this is the safest to have in two. Both copies are tested.
 */
export function gstinChecksumOk(gstin) {
  if (!GSTIN_SHAPE.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = GSTIN_CHARSET.indexOf(gstin[i]);
    if (value < 0) return false;
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARSET[(36 - (sum % 36)) % 36] === gstin[14];
}

/**
 * Clear IRP's flat fields, rearranged into the nested shape the CRM's own
 * parser already understands.
 *
 * WHY ADAPT RATHER THAN WRITE A SECOND PARSER. parseGstinResponse() in
 * src/domain/verification/gstin.ts already knows how to read a
 * registration: it de-duplicates the repeated address fragments, converts
 * the register's dd/mm/yyyy dates, and decides how a status should read.
 * All of that is tested. A second parser for the IRP's spelling would be a
 * second set of those decisions, free to drift from the first.
 *
 * So the IRP's names are mapped onto the register's own abbreviations —
 * `lgnm`, `tradeNam`, `sts` — and the existing parser does the rest.
 *
 * THE STATE IS DELIBERATELY NOT SET HERE. The IRP returns StateCode as a
 * number, and turning it into a name needs the statutory table, which
 * lives in the browser. It is not worth duplicating, because the first two
 * characters of the GSTIN *are* the state code: the browser reads the
 * state off the number itself, offline, and the register cannot disagree
 * with it. The code is passed through for display only.
 */
export function irpToRegisterShape(details) {
  const d = details ?? {};
  const text = (v) => (v === null || v === undefined ? "" : String(v).trim());
  return {
    gstin: text(d.Gstin).toUpperCase(),
    lgnm: text(d.LegalName),
    tradeNam: text(d.TradeName),
    sts: text(d.Status),
    dty: text(d.TxpType),
    rgdt: text(d.DtReg),
    cxdt: text(d.DtDReg),
    /* Straight through, unjudged. A blocked GSTIN is not a cancelled one
       and the difference belongs to whoever reads it. */
    blkStatus: text(d.BlkStatus),
    stateCode: text(d.StateCode).padStart(2, "0"),
    pradr: {
      addr: {
        bnm: text(d.AddrBnm),
        bno: text(d.AddrBno),
        flno: text(d.AddrFlno),
        st: text(d.AddrSt),
        loc: text(d.AddrLoc),
        pncd: text(d.AddrPncd),
      },
    },
  };
}

function freshEnough(fetchedAt, now) {
  const at = Date.parse(fetchedAt ?? "");
  if (!Number.isFinite(at)) return false;
  return now - at < CACHE_MS;
}

async function readCache(admin, gstin) {
  const { data, error } = await admin
    .from("gstin_cache")
    .select("gstin, payload, fetched_at")
    .eq("gstin", gstin)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

async function writeCache(admin, gstin, payload) {
  await admin.from("gstin_cache").upsert(
    {
      gstin,
      payload,
      legal_name: String(payload?.lgnm ?? "").slice(0, 200),
      status: String(payload?.sts ?? "").slice(0, 40),
      fetched_at: new Date().toISOString(),
    },
    { onConflict: "gstin" },
  );
}

/**
 * Look a GSTIN up.
 *
 * Always resolves — a refusal is an answer, and every caller has to be able
 * to show one. The shape is:
 *
 *   {ok:true,  payload, source:"cache"|"register", fetchedAt, stale?}
 *   {ok:false, reason, error}
 *
 * `stale:true` means the register could not be reached and this is an old
 * answer shown anyway. The screen must say so; this file only reports it.
 */
export async function lookupGstin(
  gstin,
  { admin, env = process.env, fetchImpl = fetch, force = false, now = Date.now() } = {},
) {
  const clean = String(gstin ?? "").trim().toUpperCase();

  if (!GSTIN_SHAPE.test(clean)) {
    return { ok: false, reason: "shape", error: "That isn't a GSTIN — it should be 15 characters." };
  }
  /* Before any call is spent. */
  if (!gstinChecksumOk(clean)) {
    return {
      ok: false,
      reason: "checksum",
      error: "That GSTIN's checksum doesn't add up — usually two characters transposed. Check it against the customer's certificate.",
    };
  }

  let cached = null;
  if (admin) {
    try {
      cached = await readCache(admin, clean);
    } catch (err) {
      /* A cache that cannot be read is a slow lookup, not a failed one. */
      console.error("gstin cache unreadable:", err?.message ?? err);
    }
  }

  if (!force && cached && freshEnough(cached.fetched_at, now)) {
    return { ok: true, payload: cached.payload, source: "cache", fetchedAt: cached.fetched_at };
  }

  if (!irpConfigured(env)) {
    /* Not set up. If there is an old answer, it is better than nothing —
       but it is labelled, so nobody mistakes it for a live check. */
    if (cached) {
      return {
        ok: true, payload: cached.payload, source: "cache", fetchedAt: cached.fetched_at, stale: true,
        note: "Shown from an earlier lookup — the GST register isn't connected.",
      };
    }
    return {
      ok: false,
      reason: "not-configured",
      error: `The GST register isn't connected yet — ${irpMissing(env).join(", ")} missing on the server.`,
    };
  }

  const out = await irpGstinDetails(clean, { env, fetchImpl });

  if (!out.ok) {
    /* An outage must not erase an answer we already had. */
    if (cached) {
      return {
        ok: true, payload: cached.payload, source: "cache", fetchedAt: cached.fetched_at, stale: true,
        note: `Shown from ${String(cached.fetched_at).slice(0, 10)} — the register could not be reached just now (${out.error}).`,
      };
    }
    return { ok: false, reason: out.code || "register", error: out.error };
  }

  const payload = irpToRegisterShape(out.details);

  /* A reply with no GSTIN and no name is not a registration, whatever the
     status field said. Caching it would pin an empty answer for 30 days. */
  if (!payload.gstin && !payload.lgnm) {
    return { ok: false, reason: "empty", error: "The register returned no details for that GSTIN." };
  }

  if (admin) {
    try {
      await writeCache(admin, clean, payload);
      await admin.rpc("purge_gstin_cache");
    } catch (err) {
      /* Having the answer matters more than storing it. */
      console.error("gstin cache not written:", err?.message ?? err);
    }
  }

  return { ok: true, payload, source: "register", fetchedAt: new Date(now).toISOString() };
}
