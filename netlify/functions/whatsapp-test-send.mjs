import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { str } from "../lib/validate.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { companyForOwner } from "../lib/company.mjs";
import { sendMessage } from "../lib/whatsappSender.mjs";

/**
 * One message to your own number, to prove WhatsApp actually works.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * The Integrations page can say a key is present. It cannot say the key
 * is right, that the Sender accepted it, that Meta approved the
 * template, or that the message arrived — and those are four different
 * failures that all look identical from a settings screen. Until now the
 * only way to find out was to send something to a customer and watch, on
 * a channel where a mistake is a real person receiving a real message.
 *
 * So: the same send path as everything else, pointed at a number the
 * person sending types in themselves.
 *
 * TWO CHECKS, BECAUSE TWO THINGS CAN BE BROKEN SEPARATELY.
 *
 *   plain     customer_review_request — one blank, no attachment. Proves
 *             the relay key, the template, and the wamid coming back.
 *
 *   document  company_profile — carries a PDF in its header. Proves the
 *             whole link path on top: JWT_SECRET, CRM_PUBLIC_URL, the
 *             row parked in wa_documents, and /api/wa-doc serving it to
 *             Meta. A CRM can have the first working and this failing.
 *
 * IT IS A REAL SEND. It costs a Meta conversation, it is logged against
 * the company like any other message, and it is rate limited. Nothing
 * here is a simulation, which is the point: a test that stubs the thing
 * it is testing proves nothing.
 *
 * WHOSE CONSENT. There is no customer record behind a typed number, so
 * there is no tick to read. The sender is declaring the number is their
 * own, and it is recorded against their user id on the row — the same
 * mechanism as the pasted list in whatsapp-profile-send.mjs. They are
 * messaging themselves; it is the one case where that declaration is
 * certainly true, and it is still written down.
 */

/* Three an hour is enough to set something up and not enough to be a way
   of sending WhatsApp messages through a settings screen. */
const PER_HOUR = 3;

const CHECKS = {
  plain: {
    template: "customer_review_request",
    /* One blank: who it is addressed to. */
    extra: (name) => ({ customerName: name }),
  },
  document: {
    template: "company_profile",
    extra: (name, company) => ({ customerName: name, senderCompany: company }),
  },
};

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.");

  const which = str(body.check, 16) || "plain";
  const spec = CHECKS[which];
  if (!spec) return fail(event, 400, "There is no such check.");

  /* DIGITS ONLY, AND ENOUGH OF THEM. Normalising happens in the sender;
     this is only to catch a half-typed number before it costs a
     conversation. */
  const phone = str(body.phone, 24).replace(/[^0-9]/g, "");
  /* ELEVEN, NOT TEN. A bare Indian mobile is ten digits, and sending one
     means something downstream guesses the country — which is how a
     message goes somewhere nobody meant. The country code is cheap to
     ask for and a misdirected WhatsApp is not. */
  if (phone.length < 11) {
    return fail(event, 400, "That doesn't look like a full number. Include the country code, e.g. 9198XXXXXXXX.");
  }

  if (body.declaredConsent !== true) {
    return fail(event, 400, "Confirm this is your own number before sending a test to it.");
  }

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "WhatsApp isn't configured on the server yet.", err?.message);
  }

  const companyId = await companyForOwner(admin, user.id);
  if (!companyId) return fail(event, 400, "You are not a member of any company.");

  const rl = await consume(admin, "whatsapp-send", user.id, { limit: PER_HOUR, windowSeconds: 3600 });
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));

  /* The company's own name, for the blank that says who is writing. */
  const { data: settings } = await admin
    .from("settings").select("data").eq("company_id", companyId).maybeSingle();
  const companyName = str(settings?.data?.company?.name, 120) || "TechZoid Technologies";
  /* Whoever pressed the button, by their own name where the CRM knows it.
     "there" is NOT a fallback here: it is the wording company_profile
     falls back to on its own when there is no name, and letting it in
     through this door produced a check that sent "Hello there," and read
     as working. A check that cannot name its recipient has not proved the
     templates fill correctly, so it says so instead. */
  const { data: profile } = await admin
    .from("profiles").select("name").eq("id", user.id).maybeSingle();
  const name = str(body.name, 120)
    || str(profile?.name, 120)
    || str(user.email?.split("@")[0], 120)
    || "TechZoid test";

  let documentLink = "";
  if (which === "document") {
    /* The stored company profile is the only PDF this endpoint can reach
       without inventing a document, and it is the right one: it is what
       the broadcast sends, so this tests the path somebody will actually
       use. */
    const { data: profile } = await admin
      .from("company_profiles").select("file_name, content").eq("company_id", companyId).maybeSingle();
    if (!profile?.content) {
      return fail(
        event, 400,
        "There is no company profile PDF stored yet, so there is nothing to attach. "
        + "Upload one in Settings → Company profile, or run the plain check instead.",
      );
    }
    const { parkDocument } = await import("../lib/waDocStore.mjs");
    const parked = await parkDocument(admin, {
      companyId,
      filename: str(profile.file_name, 120) || "CompanyProfile.pdf",
      bytes: Buffer.from(profile.content, "base64"),
    });
    if (!parked.ok) {
      return json(event, 200, {
        ok: false,
        stage: "link",
        error: parked.error,
      });
    }
    documentLink = parked.link;
  }

  let out;
  try {
    out = await sendMessage(admin, {
      companyId,
      template: spec.template,
      recordType: "customer",
      recordId: "",
      manual: true,
      trigger: "setup check",
      sentBy: user.id,
      extra: spec.extra(name, companyName),
      documentLink,
      declared: { phone, by: user.id, name },
    });
  } catch (err) {
    out = { ok: false, reason: err?.message ?? "The message was not sent." };
  }

  /* ALWAYS 200 WHEN THE REQUEST ITSELF WAS FINE. A refusal from WhatsApp
     is an answer, not a broken endpoint, and the screen needs the words
     to show — a 502 here would be swallowed as "something went wrong". */
  return json(event, 200, out.ok
    ? {
      ok: true,
      check: which,
      template: spec.template,
      /* The Meta message id. It is what the status webhook updates, so
         it is also how somebody matches this send to the row. */
      wamid: out.id,
      rowId: out.rowId ?? null,
      to: phone,
    }
    : {
      ok: false,
      check: which,
      template: spec.template,
      stage: "send",
      error: out.reason,
    });
}
