import { createHash } from "node:crypto";
import { clientIp, clientIpForInet, fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";

/**
 * The page a supplier quotes on, and the answer it sends back.
 *
 * GET  — the requirement as that supplier may see it, plus whatever they
 *        have already said.
 * POST — their prices.
 *
 * ── THE LINK IS THE WHOLE OF THE AUTHENTICATION ──────────────────────
 *
 * A supplier has no account here and never will. What stands in for one
 * is a secret in their URL, and every rule below follows from that:
 *
 *   · The secret is never stored. requisition_vendors holds a SHA-256 of
 *     it, so a dump of that table opens nobody's form.
 *   · A token resolves to EXACTLY ONE invite row, and nothing below ever
 *     widens from there. The requirement and the vendor both come from
 *     that row — there is no requisitionId or vendorId parameter to
 *     tamper with, which is why there is nothing to check for one.
 *   · Every refusal answers the same way. A caller learns nothing from
 *     which check failed, so a guessed token cannot be told apart from a
 *     revoked one.
 *
 * ── WHAT A SUPPLIER IS ALLOWED TO SEE ────────────────────────────────
 *
 * The lines, the quantities and the date an answer is wanted by. NOT the
 * customer this is being bought for — a distributor who learns whose
 * order it is has the one thing a reseller sells, and some of them sell
 * direct. NOT the buyer's private notes. NOT who else was asked, and
 * above all NOT what anybody else quoted.
 *
 * ── A REVISION, NOT AN OVERWRITE ─────────────────────────────────────
 *
 * A supplier who sends a better price later gets a new row. The latest
 * is what the comparison uses; the earlier ones stay, because "they
 * quoted higher on Tuesday" is a fact somebody will want. Nothing here
 * can destroy what was said before.
 */

const REFUSED = "This link is not valid. Ask for a fresh one.";
const MAX_LINES = 200;

const hashToken = (token) => createHash("sha256").update(String(token), "utf8").digest("hex");

/**
 * A token shaped like one of ours. Cheap, and keeps nonsense off the
 * database.
 *
 * 32 IS THE FLOOR BECAUSE THAT IS WHAT WE MINT — requisitionSend's
 * newToken is 24 random bytes, which is 32 characters of base64url, and
 * src/domain/portal/token holds every other link to the same minimum.
 * Accepting 16 here would have let a guess half the length of a real
 * token reach the database before being refused.
 */
const looksLikeToken = (t) => /^[A-Za-z0-9_-]{32,128}$/.test(String(t ?? ""));

const num = (v) => {
  const n = Number(String(v ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

export async function handler(event) {
  const stop = guard(event, "GET, POST", "GET, POST, OPTIONS");
  if (stop) return stop;

  const method = event.httpMethod;
  const token = method === "GET"
    ? str(event.queryStringParameters?.token, 200)
    : str(readJson(event)?.token, 200);

  if (!looksLikeToken(token)) return fail(event, 404, REFUSED, null, "GET, POST, OPTIONS");

  /* BY THE LINK, NOT BY THE CALLER. There is nobody signed in to limit,
     and a token being guessed at is exactly what this is for. */
  const limit = await consume(`rfq:${hashToken(token).slice(0, 32)}`, 60, 60 * 60);
  if (!limit.allowed) return fail(event, 429, tooManyMessage(limit), null, "GET, POST, OPTIONS");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Not configured.", err?.message, "GET, POST, OPTIONS");
  }

  /* EXACTLY ONE ROW, and everything below comes from it. */
  const { data: invite, error: inviteError } = await admin
    .from("requisition_vendors")
    .select("id, requisition_id, vendor_id, company_id, revoked_at, expires_at, responded_at")
    .eq("token_hash", hashToken(token))
    .maybeSingle();
  if (inviteError) return fail(event, 500, REFUSED, inviteError.message, "GET, POST, OPTIONS");
  if (!invite || invite.revoked_at) return fail(event, 404, REFUSED, null, "GET, POST, OPTIONS");
  if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
    return fail(event, 404, REFUSED, null, "GET, POST, OPTIONS");
  }

  const { data: req, error: reqError } = await admin
    .from("requisitions")
    .select("id, number, state, closes_at, data")
    .eq("id", invite.requisition_id)
    .maybeSingle();
  if (reqError || !req) return fail(event, 404, REFUSED, reqError?.message, "GET, POST, OPTIONS");

  const { data: vendor } = await admin
    .from("vendors").select("id, data").eq("id", invite.vendor_id).maybeSingle();

  /* ── what they may see ─────────────────────────────────────────────
     Built field by field from the row. NOT a spread of req.data with the
     customer deleted: the next field added to a requirement would travel
     by default, and the one after that might be the margin. */
  const shown = {
    number: str(req.number, 60),
    closesAt: req.closes_at ? String(req.closes_at).slice(0, 10) : "",
    notes: str(req.data?.notes, 2000),
    deliverTo: str(req.data?.deliverTo, 400),
    currency: str(req.data?.currency, 8) || "INR",
    lines: (Array.isArray(req.data?.lines) ? req.data.lines : []).slice(0, MAX_LINES).map((l) => ({
      id: str(l?.id, 80),
      desc: str(l?.desc, 400),
      sku: str(l?.sku, 120),
      brand: str(l?.brand, 120),
      hsn: str(l?.hsn, 20),
      qty: num(l?.qty) ?? 1,
      unit: str(l?.unit, 24),
      notes: str(l?.notes, 400),
    })),
  };

  /* Open while the requirement is out, and still open after the closing
     date: a supplier who answers the morning after is telling us
     something true, and the quote is taken and marked late. Only a
     requirement that is finished stops taking answers. */
  const open = req.state === "sent" || req.state === "closed";
  const late = !!shown.closesAt && new Date().toISOString().slice(0, 10) > shown.closesAt;

  if (method === "GET") {
    /* Noted on first read so the buyer can tell "never opened it" from
       "opened it and said nothing" — two very different silences. Best
       effort: failing to note a view must not stop the page loading. */
    if (!invite.responded_at) {
      await admin.from("requisition_vendors")
        .update({ opened_at: new Date().toISOString() })
        .eq("id", invite.id)
        .is("opened_at", null)
        .then(() => {}, () => {});
    }

    const { data: mine } = await admin
      .from("requisition_quotes")
      .select("data, revision, submitted_at")
      .eq("requisition_id", req.id)
      .eq("vendor_id", invite.vendor_id)
      .order("revision", { ascending: false })
      .limit(1);

    const already = mine?.[0] ?? null;
    return json(event, {
      ok: true,
      open,
      late,
      vendorName: str(vendor?.data?.name, 200),
      requisition: shown,
      /* THEIR OWN last answer, so a revision starts from what they said
         rather than from a blank form. Never anybody else's. */
      quote: already ? { ...already.data, revision: already.revision, submittedAt: already.submitted_at } : null,
    }, "GET, POST, OPTIONS");
  }

  /* ── POST: their prices ────────────────────────────────────────────── */
  if (!open) return fail(event, 409, "This requirement is closed.", null, "GET, POST, OPTIONS");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.", null, "GET, POST, OPTIONS");

  const wanted = new Set(shown.lines.map((l) => l.id));
  const lines = (Array.isArray(body.lines) ? body.lines : [])
    /* ONLY THE LINES WE ASKED ABOUT. A line id we never sent is either a
       mistake or somebody probing, and neither belongs in the row. */
    .filter((l) => wanted.has(str(l?.lineId, 80)))
    .slice(0, MAX_LINES)
    .map((l) => ({
      lineId: str(l.lineId, 80),
      price: num(l.price),
      gst: num(l.gst),
      leadDays: num(l.leadDays),
      warranty: str(l.warranty, 120),
      remarks: str(l.remarks, 400),
      unable: !!l.unable,
    }));

  if (!lines.some((l) => l.unable || (l.price ?? 0) > 0)) {
    return fail(event, 400, "Put a price on at least one line, or mark it as one you cannot supply.", null, "GET, POST, OPTIONS");
  }

  const quote = {
    vendorId: invite.vendor_id,
    vendorName: str(vendor?.data?.name, 200),
    currency: str(body.currency, 8) || shown.currency,
    freight: num(body.freight),
    duty: num(body.duty),
    paymentTerms: str(body.paymentTerms, 160),
    validUntil: /^\d{4}-\d{2}-\d{2}$/.test(str(body.validUntil, 10)) ? str(body.validUntil, 10) : "",
    notes: str(body.notes, 2000),
    contactName: str(body.contactName, 160),
    lines,
    late,
  };

  /* NEXT REVISION, NEVER AN OVERWRITE. Read and insert rather than
     upsert: the point is that the earlier answer survives. */
  const { data: last } = await admin
    .from("requisition_quotes")
    .select("revision")
    .eq("requisition_id", req.id)
    .eq("vendor_id", invite.vendor_id)
    .order("revision", { ascending: false })
    .limit(1);
  const revision = Number(last?.[0]?.revision ?? 0) + 1;

  const { error: insertError } = await admin.from("requisition_quotes").insert({
    requisition_id: req.id,
    vendor_id: invite.vendor_id,
    invite_id: invite.id,
    company_id: invite.company_id,
    data: quote,
    revision,
    submitted_ip: clientIpForInet(event),
  });
  if (insertError) return fail(event, 500, "That did not save. Please try again.", insertError.message, "GET, POST, OPTIONS");

  await admin.from("requisition_vendors")
    .update({ responded_at: new Date().toISOString() })
    .eq("id", invite.id)
    .then(() => {}, () => {});

  return json(event, { ok: true, revision, late }, "GET, POST, OPTIONS");
}
