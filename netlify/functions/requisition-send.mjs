import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { newToken, sendToVendor, sendSummary } from "../lib/requisitionSend.mjs";
import { requisitionNotice } from "../lib/requisitionNotice.mjs";

/**
 * Send one requirement to the vendors chosen for it.
 *
 * ── WHY THE SERVER COMPOSES THE MESSAGE ──────────────────────────────
 *
 * Each vendor gets its own link, and a link is a secret. The secret is
 * minted here, hashed here, and the hash is what is stored — so the
 * message containing it has to be built here too. The browser shows a
 * preview built from the same rule (see lib/requisitionNotice.mjs and
 * the test that pins the two together), with the link left out.
 *
 * ── ONE VENDOR, ONE LINK, AND NO VENDOR LEARNS OF ANOTHER ────────────
 *
 * Every vendor gets its own token, its own row and its own message.
 * There is no path below that puts two vendors in one To or one Cc.
 *
 * ── WHATSAPP IS NOT SENT FROM HERE, AND THAT IS NOT AN OVERSIGHT ─────
 *
 * Meta only delivers a business-initiated WhatsApp from an approved
 * template, and a requirement is free text that changes every time. So
 * the text and a wa.me link are RETURNED for the buyer to send from
 * their own WhatsApp, which is how a distributor's desk is reached
 * anyway. Nothing here pretends a WhatsApp went when it did not.
 */

const MAX_VENDORS = 40;

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const limit = await consume(`requisition-send:${user.id}`, 20, 60 * 60);
  if (!limit.allowed) return fail(event, 429, tooManyMessage(limit));

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.");

  const requisitionId = str(body.requisitionId, 80);
  const vendorIds = Array.isArray(body.vendorIds)
    ? [...new Set(body.vendorIds.map((v) => str(v, 80)).filter(Boolean))].slice(0, MAX_VENDORS)
    : [];
  if (!requisitionId) return fail(event, 400, "Which requirement?");
  if (!vendorIds.length) return fail(event, 400, "Choose at least one supplier to ask.");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Not configured.", err?.message);
  }

  /* THE CALLER'S OWN REQUIREMENT, checked here rather than trusted. The
     admin client bypasses row-level security, so this function has to do
     by hand what RLS would otherwise do for it. */
  const { data: req, error: reqError } = await admin
    .from("requisitions")
    .select("*")
    .eq("id", requisitionId)
    .maybeSingle();
  if (reqError) return fail(event, 500, "The requirement could not be read.", reqError.message);
  if (!req) return fail(event, 404, "That requirement no longer exists.");

  const { data: membership } = await admin
    .from("company_members")
    .select("user_id")
    .eq("company_id", req.company_id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!membership) return fail(event, 403, "That requirement is not yours to send.");

  const { data: vendorRows, error: vendorError } = await admin
    .from("vendors")
    .select("id, data")
    .eq("company_id", req.company_id)
    .in("id", vendorIds);
  if (vendorError) return fail(event, 500, "The suppliers could not be read.", vendorError.message);

  const vendors = (vendorRows ?? []).map((r) => ({
    id: r.id,
    name: String(r.data?.name ?? "").trim(),
    contacts: Array.isArray(r.data?.contacts) ? r.data.contacts : [],
  }));

  /* planSend's rule, inlined rather than imported: this file cannot load
     TypeScript, and the shape is four lines. Its own tests live beside
     the domain copy. */
  const plan = { reachable: [], unreachable: [] };
  for (const v of vendors) {
    const marked = v.contacts.filter((c) => c?.forQuotes);
    const use = marked.length ? marked : v.contacts;
    const emails = [...new Set(use.map((c) => cleanEmail(c?.email)).filter(Boolean))];
    const phones = [...new Set(use.map((c) => cleanPhone(c?.phone)).filter(Boolean))];
    if (!emails.length && !phones.length) { plan.unreachable.push(v.name || v.id); continue; }
    plan.reachable.push({ vendorId: v.id, vendorName: v.name || v.id, emails, phones });
  }

  const origin = publicOrigin();
  const companyName = String(body.companyName ?? "").trim().slice(0, 160) || "Our company";
  const buyerName = str(body.buyerName, 120);
  const buyerPhone = str(body.buyerPhone, 40);

  const requisition = {
    number: req.number ?? "",
    closesAt: req.closes_at ? String(req.closes_at).slice(0, 10) : "",
    notes: req.data?.notes ?? "",
    lines: Array.isArray(req.data?.lines) ? req.data.lines : [],
  };

  const results = [];
  const whatsapp = [];

  for (const vendor of plan.reachable) {
    const { secret, hash } = newToken();
    const link = origin ? `${origin}/rfq/${secret}` : "";

    /* THE ROW BEFORE THE MESSAGE. A link that works must exist before
       anything carrying it leaves the building; the other way round, a
       vendor can open a link the database has never heard of. */
    const { error: inviteError } = await admin
      .from("requisition_vendors")
      .upsert({
        requisition_id: requisitionId,
        vendor_id: vendor.vendorId,
        company_id: req.company_id,
        token_hash: hash,
        sent_to: [...vendor.emails, ...vendor.phones].join(", ").slice(0, 400),
        sent_at: new Date().toISOString(),
        expires_at: expiryFor(requisition.closesAt),
      }, { onConflict: "requisition_id,vendor_id" });
    if (inviteError) {
      results.push({
        vendorId: vendor.vendorId, vendorName: vendor.vendorName,
        emailed: [], whatsapped: [], reached: false,
        problems: [`could not be invited: ${inviteError.message}`],
      });
      continue;
    }

    const notice = requisitionNotice({
      req: requisition, companyName, buyerName, buyerPhone, link, vendorName: vendor.vendorName,
    });

    const result = await sendToVendor({
      vendor,
      notice,
      sendEmail: async ({ to, subject, message }) => {
        try {
          const sent = await sendMail({ admin, userId: user.id, to, subject, message });
          return sent?.ok === false ? { ok: false, error: sent?.error } : { ok: true };
        } catch (err) {
          return { ok: false, error: err?.message ?? "failed" };
        }
      },
      /* NOT SENT, AND SAID SO. Returning ok:true here would record a
         WhatsApp that Meta never delivered. */
      sendWhatsApp: async () => ({ ok: false, error: "not sent from here" }),
    });

    /* The WhatsApp outcome above is always a refusal, so it must not read
       as a failure the buyer should chase. */
    result.problems = result.problems.filter((p) => !/^WhatsApp to /.test(p));
    result.reached = result.emailed.length > 0;
    results.push(result);

    for (const phone of vendor.phones) {
      whatsapp.push({
        vendorId: vendor.vendorId,
        vendorName: vendor.vendorName,
        phone,
        text: notice.whatsapp,
        link: `https://wa.me/${phone}?text=${encodeURIComponent(notice.whatsapp)}`,
      });
    }
  }

  if (results.some((r) => r.reached)) {
    await admin.from("requisitions")
      .update({ state: "sent", sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", requisitionId);
  }

  return json(event, {
    ok: true,
    summary: sendSummary(results, plan.unreachable),
    results,
    unreachable: plan.unreachable,
    /* One per vendor number, for the buyer to send themselves. */
    whatsapp,
    linksWorked: !!origin,
  });
}

/** The public https origin a vendor's link is built on, or "". */
export function publicOrigin(env = process.env) {
  const origin = String(env.CRM_PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  /* HOST AND PORT ONLY. The looser `[^/\s]+` lets a query string
     through — "https://host?x=1" passes it — and the link is then built
     as "https://host?x=1/rfq/<token>", which puts the secret in a path
     under a query and reaches nothing. Caught by the test, not by
     review. */
  return /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin) ? origin : "";
}

/**
 * When a vendor's link stops working.
 *
 * A WEEK AFTER THE REPLY-BY DATE, not on it: a vendor who answers the
 * morning after is still telling us something true, and the domain rule
 * takes a late quote and marks it late rather than refusing it. A link
 * that died at midnight would make that rule unreachable.
 */
export function expiryFor(closesAt, now = new Date()) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(closesAt ?? ""))
    ? new Date(`${closesAt}T23:59:59Z`)
    : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
}

const cleanEmail = (v) => {
  const e = String(v ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : "";
};

const cleanPhone = (v) => {
  const digits = String(v ?? "").replace(/\D/g, "");
  if (digits.length === 10) return "91" + digits;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
};
