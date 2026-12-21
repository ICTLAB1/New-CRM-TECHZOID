import { clientIp, clientIpForInet, fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { noteView, resolveToken } from "../lib/portalToken.mjs";

/**
 * The form a customer fills in so we can create their Microsoft tenant.
 *
 * GET  — what to show: who they are, what we already know, and whether
 *        this link has been answered already.
 * POST — their answers.
 *
 * ── THE SHAPE OF THE RISK IS DIFFERENT FROM portal.mjs ───────────────
 *
 * That endpoint READS a customer's sales history and the whole of its
 * care goes into not reading one word more. This one WRITES, from an
 * unauthenticated request, which is a different thing to get wrong. The
 * answers to that:
 *
 *   · Only one table is ever written, and only ever inserted into. There
 *     is no update path here at all, so a second submission cannot
 *     overwrite the first — it is a second row, and the salesperson sees
 *     both. A customer who corrects a typo and resubmits has not
 *     destroyed what they said the first time.
 *
 *   · The customer is taken from the LINK, never from the request. There
 *     is no customerId parameter to tamper with, which is why there is
 *     no need to check one.
 *
 *   · The answers are stored as given and used by nothing. They are not
 *     copied onto the customer record here; a salesperson does that from
 *     the panel, having looked at them. An unauthenticated request that
 *     silently rewrites a customer's billing address is exactly the
 *     thing worth not building.
 *
 *   · Field names are filtered against an allowlist and values are
 *     capped, so the column cannot be used as free storage.
 *
 * WHAT IS PRE-FILLED, AND WHY IT IS SO LITTLE. The form shows the
 * customer what we already have, so they correct rather than retype. It
 * shows only what they themselves gave us — company name, contact,
 * address, GSTIN — and never a note, a price, an owner or anything about
 * another document. Whoever holds this link may be a purchase clerk the
 * link was forwarded to.
 */

/** Every field either path may send. Mirrors src/domain/onboarding/tenantFields.ts. */
const ALLOWED = new Set([
  "companyName", "incorporationType", "firstName", "lastName",
  "businessEmail", "companyWebsite",
  "gstin", "address1", "address2", "city", "state", "country", "pincode",
  "contactPhone", "mobilePhone",
  "domain1", "domain2", "domain3",
  "existingDomain", "existingTenantId",
  "notes",
]);

/** Long enough for an address line, short enough not to be storage. */
const MAX_VALUE = 400;
const MAX_NOTES = 2000;

function cleanAnswers(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw)) {
    if (!ALLOWED.has(key)) continue;
    const text = str(value, key === "notes" ? MAX_NOTES : MAX_VALUE).trim();
    if (text) out[key] = text;
  }
  return out;
}

/** What the form may know about them before they type anything. */
function knownFromCustomer(data = {}) {
  return {
    companyName: str(data.company, MAX_VALUE),
    firstName: str(data.contact, MAX_VALUE).split(/\s+/)[0] ?? "",
    lastName: str(data.contact, MAX_VALUE).split(/\s+/).slice(1).join(" "),
    businessEmail: str(data.email, MAX_VALUE),
    companyWebsite: str(data.website, MAX_VALUE),
    gstin: str(data.gstin, MAX_VALUE),
    address1: str(data.address, MAX_VALUE),
    city: str(data.city, MAX_VALUE),
    state: str(data.state, MAX_VALUE),
    country: str(data.country, MAX_VALUE) || "India",
    pincode: str(data.pincode, MAX_VALUE),
    contactPhone: str(data.phone, MAX_VALUE),
  };
}

export async function handler(event) {
  const method = event.httpMethod === "GET" ? "GET" : "POST";
  const stop = guard(event, method, "GET, POST, OPTIONS");
  if (stop) return stop;

  const token = method === "GET"
    ? str(event.queryStringParameters?.t, 200)
    : str(readJson(event)?.token, 200);
  if (!token) return fail(event, 400, "This link looks incomplete.", null, "GET, POST, OPTIONS");

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "This page isn't available just now.", err?.message, "GET, POST, OPTIONS");
  }

  /* On the IP, as portal.mjs is, and for the same reason: the traffic
     worth stopping is somebody trying many tokens. */
  const rl = await consume(admin, "portal", clientIp(event));
  if (!rl.allowed) {
    return fail(event, 429, tooManyMessage(rl.retryAfterSeconds), null, "GET, POST, OPTIONS");
  }

  try {
    const found = await resolveToken(admin, token, "onboarding");
    if (!found.ok) {
      /* 200 and the same body whatever went wrong — a different answer for
         "revoked" than for "never existed" is a probe oracle. */
      console.warn("onboarding link rejected:", found.reason);
      return json(event, 200, { valid: false }, "GET, POST, OPTIONS");
    }
    const { link } = found;

    if (method === "GET") {
      const [customerRes, settingsRes, answeredRes] = await Promise.all([
        admin.from("customers").select("id, data").eq("id", link.customer_id).maybeSingle(),
        admin.from("settings").select("data").eq("id", "main").maybeSingle(),
        admin.from("tenant_onboarding").select("id, submitted_at")
          .eq("token_id", link.id).order("submitted_at", { ascending: false }).limit(1),
      ]);
      if (!customerRes.data) return json(event, 200, { valid: false }, "GET, POST, OPTIONS");

      noteView(admin, link);

      const company = settingsRes.data?.data?.company ?? {};
      return json(event, 200, {
        valid: true,
        known: knownFromCustomer(customerRes.data.data ?? {}),
        /* So the page can say who is asking. Nothing about the customer's
           account, and nothing a stranger should not see on a letterhead. */
        company: {
          name: str(company.name, 200),
          email: str(company.email, 200),
          phone: str(company.phone, 60),
        },
        /* Already answered is not an error: it is the common case of
           somebody opening the link a second time, and the page says so
           rather than letting them fill it in again for nothing. */
        answeredAt: answeredRes.data?.[0]?.submitted_at ?? null,
      }, "GET, POST, OPTIONS");
    }

    const body = readJson(event);
    if (!body) return fail(event, 400, "That didn't come through properly.", null, "GET, POST, OPTIONS");

    const path = str(body.path, 20) === "existing" ? "existing" : "new";
    const answers = cleanAnswers(body.answers);
    if (!Object.keys(answers).length) {
      return fail(event, 400, "Nothing was filled in.", null, "GET, POST, OPTIONS");
    }

    const { error } = await admin.from("tenant_onboarding").insert({
      customer_id: link.customer_id,
      token_id: link.id,
      path,
      answers,
      submitted_ip: clientIpForInet(event),
    });
    if (error) throw error;

    /* The link is NOT revoked here. A customer who realises on the way to
       the car park that they gave the wrong mobile number should be able
       to open it again and send a correction — which arrives as a second
       row, next to the first. Revoking is the salesperson's to do. */
    return json(event, 200, { ok: true }, "GET, POST, OPTIONS");
  } catch (err) {
    console.error("portal-onboarding:", err?.message ?? err);
    return fail(event, 500, "That didn't save. Please try again.", err?.message, "GET, POST, OPTIONS");
  }
}
