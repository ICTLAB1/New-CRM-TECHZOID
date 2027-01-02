import { randomBytes, randomUUID } from "node:crypto";
import { clientIp, fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient } from "../lib/auth.mjs";
import { isEmail, isGstin, isPan, str } from "../lib/validate.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { resolveRef } from "../lib/leadRef.mjs";
import { companyForOwner, withCompany } from "../lib/company.mjs";
import { currencyForCountry } from "../lib/currencyForCountry.mjs";
import { publicOrigin } from "../lib/publicOrigin.mjs";
import { hashToken, looksLikeToken } from "../lib/portalToken.mjs";

/** How long the account link a registration opens stays good for.
 *  Matches the CRM's own default for portal links (DEFAULT_PORTAL_DAYS),
 *  so a link issued by the form and one issued by a salesperson from the
 *  customer's panel behave the same way. */
const ACCOUNT_LINK_DAYS = 30;

/**
 * The public customer registration form.
 *
 * INTENTIONALLY UNAUTHENTICATED — anyone with a salesperson's link may submit
 * — which is why it is the endpoint that most needs a rate limit and strict
 * bounds on every field. v1 had the bounds but no limit.
 *
 * The lead is filed to the person whose link was used: `ref` identifies a
 * salesperson, the enquiry lands in their pipeline, and it is checked against
 * a real profile so a made-up id cannot plant rows.
 */

/** Matches SEGMENTS in src/domain/pipeline/stages.ts. Anything else is
 *  ignored rather than stored: this field feeds reports, and a segment
 *  nobody recognises quietly becomes its own category. */
const SEGMENTS = ["SMB", "Mid-Market", "Enterprise", "Government / PSU", "Education"];

/** The workspace's own fields, as answered. Ids are matched loosely and
 *  values bounded — this is an unauthenticated endpoint, and the shape of
 *  what arrives is entirely up to whoever posts it. */
function cleanCustomFields(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw).slice(0, 8)) {
    const id = str(key, 64);
    const text = str(value, 300);
    if (id && text) out[id] = text;
  }
  return out;
}

const MAX = {
  company: 200, contact: 120, designation: 100, email: 200, phone: 40,
  gstin: 15, pan: 10, taxId: 40, address: 300, city: 100, state: 100, country: 100,
  pincode: 12, message: 2000, website: 200,
};

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const body = readJson(event);
  if (!body) return fail(event, 400, "That submission wasn't valid.");

  /* The honeypot: a field a real person never sees, so a value here is a
     bot. Answer 200 so it learns nothing, and store nothing. */
  if (str(body.website, 200)) {
    console.log("honeypot triggered from", clientIp(event));
    return json(event, 200, { ok: true });
  }

  const refId = str(body.refId, 64);
  const company = str(body.company, MAX.company);
  const contact = str(body.contact, MAX.contact);
  const email = str(body.email, MAX.email);
  const phone = str(body.phone, MAX.phone);

  if (!refId) return fail(event, 400, "This link looks incomplete. Please ask for a fresh one.");
  if (!company) return fail(event, 400, "Company / organisation name is required.");
  if (!contact) return fail(event, 400, "Contact person's name is required.");
  if (!email && !phone) return fail(event, 400, "Please provide at least an email or phone number so we can reach you.");
  if (email && !isEmail(email)) return fail(event, 400, "That email address doesn't look valid.");

  const gstin = str(body.gstin, MAX.gstin).toUpperCase();
  /* Verified server-side with the full checksum. The form checks too, but a
     client check is a convenience — anyone can post here directly. */
  if (gstin && !isGstin(gstin)) {
    return fail(event, 400, "That GSTIN doesn't look right — please double-check it and try again.");
  }
  const pan = str(body.pan, MAX.pan).toUpperCase();
  if (pan && !isPan(pan)) {
    return fail(event, 400, "That PAN doesn't look right — it should be 10 characters, e.g. AAAAA0000A.");
  }

  /* The tax number of a customer outside India — a TRN, a VAT number, an
     ABN. SANITY-CHECKED, NOT FORMAT-CHECKED, and for the same reason the
     browser does not format-check it either (src/domain/geo/taxId.ts):
     these formats differ by country and change by statute, so a rule
     invented here would refuse a real customer's real number.

     NOT UPPERCASED, unlike the GSTIN and the PAN. What prints on an
     invoice is what the customer said their number is. */
  const taxId = str(body.taxId, MAX.taxId).replace(/\s+/g, " ");
  const taxBare = taxId.replace(/[\s.\-/]/g, "");
  if (taxId && (!/^[A-Za-z0-9]+$/.test(taxBare) || taxBare.length < 8 || taxBare.length > 20)) {
    return fail(event, 400, "That tax registration number doesn't look right — please check it and try again.");
  }

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Something went wrong submitting your details. Please try again in a moment.", err?.message);
  }

  const rl = await consume(admin, "submit-lead", clientIp(event));
  if (!rl.allowed) {
    return fail(event, 429, tooManyMessage(rl.retryAfterSeconds) + " If this is urgent, please email us directly.");
  }

  /* Only a real, current profile may receive leads — resolved from either
     shape of link. See ../lib/leadRef.mjs. */
  let ownerId;
  try {
    ownerId = await resolveRef(admin, refId);
    if (!ownerId) return fail(event, 400, "This link is no longer valid. Please ask for a fresh one.");
  } catch (err) {
    return fail(event, 500, "Something went wrong submitting your details. Please try again in a moment.", err?.message);
  }

  const id = randomUUID();
  const now = Date.now();
  const message = str(body.message, MAX.message);

  /* The same allocator the app uses, for the same reason: this runs on a
     server with nobody watching, and a customer ID handed out twice here is
     one that would never be noticed. Postgres settles it. A failure is not
     fatal — a customer who has just filled in a form must not be turned away
     because a counter would not advance. */
  let code = "";
  try {
    const { data } = await admin.rpc("next_customer_code");
    code = data ? String(data) : "";
  } catch (err) {
    console.error("could not allocate a customer code:", err?.message ?? err);
  }

  /* The shape here is the customer record the whole CRM reads. Every field
     the app expects is written, including the empty ones: a record missing
     `customFields` or `notes` is the "legacy record" problem being created
     fresh rather than inherited. */
  const country = str(body.country, MAX.country) || "India";
  const isIndia = country === "India";

  const record = {
    code,
    company, contact,
    designation: str(body.designation, MAX.designation),
    email, phone, gstin, pan,
    /* INDIA'S NUMBER IS THE GSTIN AND NOTHING ELSE. A posted taxId on an
       Indian record is dropped rather than stored beside it: two fields
       holding one company's tax number is how the wrong one reaches an
       invoice. The form does not show the box there either. */
    taxId: isIndia ? "" : taxId,
    address: str(body.address, MAX.address),
    city: str(body.city, MAX.city),
    state: str(body.state, MAX.state),
    country,
    pincode: str(body.pincode, MAX.pincode),
    altPhone: str(body.altPhone, MAX.phone),
    /* Only an explicit yes. Anything else — absent, empty, a bot posting
       junk — is not consent, and Meta's rules turn on consent. */
    whatsappOptIn: body.whatsappOptIn === "yes" || body.whatsappOptIn === true,
    /* Sent as `companyWebsite`, NOT `website`: `website` is the honeypot
       above, and a real field sharing its name would mark every honest
       submission as a bot. */
    website: str(body.companyWebsite, MAX.website),

    /* Where the goods go. The tick decides, not whether the boxes have
       something in them — somebody who typed an address and then changed
       their mind must not have it delivered to. */
    shipSame: body.shipSame !== false,
    shipAddress: str(body.shipAddress, MAX.address),
    shipCity: str(body.shipCity, MAX.city),
    shipState: str(body.shipState, MAX.state),
    shipPincode: str(body.shipPincode, MAX.pincode),
    shipContact: str(body.shipContact, MAX.contact),
    shipPhone: str(body.shipPhone, MAX.phone),

    segment: SEGMENTS.includes(str(body.segment, 40)) ? str(body.segment, 40) : "SMB",
    /* NEVER SET BEFORE, AND IT SHOWED. Without these a lead from the form
       reached the app with no currency and no tax regime, so the first
       quotation raised for an overseas customer carried the workspace
       default — Indian rupees and GST — until somebody noticed. They are
       derived from the country here, exactly as the app derives them. */
    /* A CURRENCY, NOT A BLANK. This was "" for anybody outside India, and
       normalisation then filled the blank with INR — so a customer in Dubai
       was set up to be quoted in rupees. Nobody had to make a mistake for
       that to happen. See domain/geo/currencyForCountry. */
    currency: currencyForCountry(country),
    /* An export from India is zero-rated, so a quotation to one carries no
       tax lines at all rather than GST the customer does not owe. */
    taxType: isIndia ? "gst" : "none",
    source: "Customer Registration Form",
    stage: "lead",
    value: "",
    nextFollowUp: "",
    wonAt: null,
    notes: message
      ? [{ id: randomUUID(), ts: now, user: "Registration form", text: message, type: "Note" }]
      : [],
    customFields: cleanCustomFields(body.customFields),
    createdAt: now,
    updatedAt: now,
  };

  /* Which business this enquiry belongs to. The registration link names a
     salesperson, so the company is theirs — see companyForOwner. Resolved
     here rather than left to the column default, which answers "the company
     of whoever is signed in" and is therefore null for a public form. */
  const companyId = await companyForOwner(admin, ownerId);

  try {
    const { error } = await admin.from("customers").insert(withCompany({
      id,
      owner_id: ownerId,
      data: record,
      updated_at: new Date().toISOString(),
    }, companyId));
    if (error) throw error;
  } catch (err) {
    console.error("submit-lead: could not save the enquiry —", err?.message ?? err);
    return fail(event, 500, "Something went wrong submitting your details. Please try again in a moment.", err?.message);
  }

  /* ── their account, there and then ───────────────────────────────────
     A registration used to end at "thank you". The customer had just
     typed out their company, their address and their tax number, and got
     back a full stop — then waited for an email to find out whether any
     of it had landed.

     So the same submission opens their account: a portal link to the
     place that shows their quotations, invoices, subscriptions and
     tickets as they arrive. Nothing to sign in to, which is the whole
     point of a link — a customer who has to invent a password to watch
     one quotation will not do it.

     ISSUED AFTER THE CUSTOMER IS SAVED, NEVER BEFORE. A token pointing
     at a row that failed to insert is a link that resolves to nothing.

     AND IT NEVER FAILS THE REGISTRATION. Their details are safely in;
     an account link is the better ending, not the point. If minting it
     fails, the form says thank you as it always did, and a salesperson
     can issue one from the customer's own panel. The one thing that must
     not happen is telling somebody their details were lost when they
     were not. */
  let accountUrl = "";
  let accountDays = 0;
  try {
    const origin = publicOrigin();
    if (origin) {
      const token = randomBytes(32).toString("base64url");
      /* The same check the portal applies before it asks the database
         about a token. A mint that cannot satisfy it would store a hash
         nothing can ever match — a link that is born dead. */
      if (!looksLikeToken(token)) throw new Error("minted a token that fails its own check");

      /* NO withCompany HERE. portal_tokens has no company_id column —
         it is reached through its customer, which has one. Adding the
         field would fail the insert outright. */
      const { error } = await admin.from("portal_tokens").insert({
        customer_id: id,
        token_hash: hashToken(token),
        label: "Account opened from the registration form",
        expires_at: new Date(Date.now() + ACCOUNT_LINK_DAYS * 86400000).toISOString(),
        created_by: ownerId,
        /* The account view — their documents and everything around them.
           NOT "onboarding", which is the Microsoft tenant form and a
           different page entirely. The database pins this at issue, so a
           link cannot quietly change meaning later. */
        purpose: "documents",
      });
      if (error) throw error;
      accountUrl = `${origin}/p/${token}`;
      accountDays = ACCOUNT_LINK_DAYS;
    }
  } catch (err) {
    /* Logged, not surfaced. See above. */
    console.error("submit-lead: registered, but could not open the account —", err?.message ?? err);
  }

  return json(event, 200, { ok: true, accountUrl, accountDays });
}
