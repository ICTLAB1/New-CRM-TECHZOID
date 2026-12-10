import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signState, verifyState, STATE_TTL_MS } from "./state.mjs";
import { escapeHtml, resultPage } from "./html.mjs";
import { checkAttachment, emailList, isEmail, isGstin, isPan, str } from "./validate.mjs";
import { corsHeaders, clientIp, readJson } from "./http.mjs";
import { tooManyMessage } from "./ratelimit.mjs";
import {
  backoffMs, buildEnvelope, isValidEventKind, parseSignatureHeader, signBody,
  verifySignature, MAX_DELIVERY_ATTEMPTS, SIGNATURE_TOLERANCE_SECONDS,
} from "./webhookSign.mjs";
import {
  crmIdForWebsiteDeal, customerFieldsFromEvent, noteFromEvent, normaliseStage, websiteDealId,
} from "./inboundMap.mjs";
import { stopReason, TABLE_FOR } from "./followupRules.mjs";
import { expiryOf, providerMessage } from "./sandbox.mjs";
import {
  readCallbackData, readFailureDetail, readMessageId, readStatus,
} from "./interaktStatus.mjs";

const ENV = { MS_STATE_SECRET: "a-test-secret-value" };
const USER = "3f2a6c1e-0000-4000-8000-abcdef123456";

describe("OAuth state signing", () => {
  it("round-trips a user id", () => {
    const state = signState(USER, ENV);
    expect(verifyState(state, ENV)).toEqual({ ok: true, userId: USER, purpose: "own" });
  });

  it("round-trips which kind of mailbox is being connected", () => {
    const state = signState(USER, ENV, Date.now(), "shared");
    expect(verifyState(state, ENV)).toEqual({ ok: true, userId: USER, purpose: "shared" });
  });

  it("reads a state from before purposes existed as the personal one it was", () => {
    /* Three-part payloads are still in flight for fifteen minutes after this
       deploys. Rejecting them would tell everyone mid-connection that their
       link is no longer valid. */
    const payload = `${USER}.${Date.now()}.abcd1234`;
    const sig = createHmac("sha256", ENV.MS_STATE_SECRET).update(payload).digest("hex");
    const legacy = Buffer.from(`${payload}.${sig}`).toString("base64url");
    expect(verifyState(legacy, ENV)).toEqual({ ok: true, userId: USER, purpose: "own" });
  });

  it("will not sign a purpose it does not know", () => {
    expect(() => signState(USER, ENV, Date.now(), "anything-else")).toThrow();
  });

  it("rejects a purpose swapped after signing", () => {
    /* The attack: take your own `own` consent link, change it to `shared`,
       and your personal mailbox becomes the company's sending address. */
    const state = signState(USER, ENV, Date.now(), "own");
    const decoded = Buffer.from(state, "base64url").toString("utf8");
    const tampered = Buffer.from(decoded.replace(".own.", ".shared.")).toString("base64url");
    expect(verifyState(tampered, ENV).ok).toBe(false);
  });

  it("rejects a forged state naming someone else", () => {
    // The attack this exists to stop: consent with your own Microsoft
    // account, hand back a state naming another CRM user, and from then on
    // their quotations send from your mailbox.
    const forged = Buffer.from(`${USER}.${Date.now()}.deadbeef.` + "0".repeat(64)).toString("base64url");
    expect(verifyState(forged, ENV).ok).toBe(false);
    expect(verifyState(forged, ENV).reason).toBe("signature");
  });

  it("rejects a state signed with a different secret", () => {
    const state = signState(USER, { MS_STATE_SECRET: "someone-elses-secret" });
    expect(verifyState(state, ENV).ok).toBe(false);
  });

  it("rejects a tampered user id even with the original signature", () => {
    const state = signState(USER, ENV);
    const decoded = Buffer.from(state, "base64url").toString("utf8");
    const swapped = decoded.replace(USER, "11111111-0000-4000-8000-abcdef123456");
    expect(verifyState(Buffer.from(swapped).toString("base64url"), ENV).ok).toBe(false);
  });

  it("expires after fifteen minutes", () => {
    const issued = Date.now();
    const state = signState(USER, ENV, issued);
    expect(verifyState(state, ENV, issued + STATE_TTL_MS - 1000).ok).toBe(true);
    expect(verifyState(state, ENV, issued + STATE_TTL_MS + 1000)).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects a state dated in the future", () => {
    const state = signState(USER, ENV, Date.now() + 10 * 60_000);
    expect(verifyState(state, ENV).reason).toBe("future");
  });

  it("never throws on rubbish input", () => {
    for (const bad of ["", null, undefined, "!!!", "a.b", 42, {}]) {
      expect(() => verifyState(bad, ENV)).not.toThrow();
      expect(verifyState(bad, ENV).ok).toBe(false);
    }
  });

  it("issues a different state each time, so one cannot be recognised", () => {
    expect(signState(USER, ENV)).not.toBe(signState(USER, ENV));
  });

  it("refuses to sign without a secret configured", () => {
    expect(() => signState(USER, {})).toThrow();
    expect(verifyState("x", {}).ok).toBe(false);
  });
});

describe("HTML escaping on the callback page", () => {
  it("neutralises a script tag", () => {
    // v1 interpolated Microsoft's error_description — a query-string value —
    // straight into this page.
    expect(escapeHtml('<script>alert(1)</script>')).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("escapes quotes and ampersands", () => {
    expect(escapeHtml(`"x" & 'y'`)).toBe("&quot;x&quot; &amp; &#39;y&#39;");
  });

  it("renders an attacker-supplied message harmlessly", () => {
    const page = resultPage("Connection cancelled", '<img src=x onerror="alert(1)">', false);
    expect(page).not.toContain("<img");
    expect(page).toContain("&lt;img");
  });

  it("escapes the title too", () => {
    expect(resultPage("<b>hi</b>", "ok", true)).not.toContain("<b>hi</b>");
  });

  it("handles null and undefined", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
  });
});

describe("validation", () => {
  it("accepts and rejects email addresses", () => {
    expect(isEmail("rajesh@acme.co.in")).toBe(true);
    expect(isEmail("no-at-sign")).toBe(false);
    expect(isEmail("two@@at.com")).toBe(false);
    expect(isEmail("")).toBe(false);
  });

  it("validates a GSTIN by checksum, not just by shape", () => {
    // A shape-only check passes transposed digits, which is the error people
    // actually make.
    expect(isGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isGstin("07AAPFU0939F1ZX")).toBe(true);
    expect(isGstin("27AAPFU0939F1ZW")).toBe(false);
    expect(isGstin("72AAPFU0939F1ZV")).toBe(false);
    expect(isGstin("nonsense")).toBe(false);
  });

  it("accepts a lower-cased GSTIN", () => {
    expect(isGstin(" 27aapfu0939f1zv ")).toBe(true);
  });

  it("validates a PAN", () => {
    expect(isPan("AAPFU0939F")).toBe(true);
    expect(isPan("AAPFU0939")).toBe(false);
  });

  it("caps a string so an unbounded field cannot fill the database", () => {
    expect(str("x".repeat(500), 200)).toHaveLength(200);
    expect(str("  padded  ")).toBe("padded");
    expect(str(null)).toBe("");
  });

  it("cleans a CC list and names the invalid entry", () => {
    expect(emailList("a@b.com, c@d.com")).toEqual({ list: ["a@b.com", "c@d.com"], invalid: null });
    expect(emailList(["a@b.com", "nope"]).invalid).toBe("nope");
    expect(emailList("")).toEqual({ list: [], invalid: null });
  });
});

describe("attachments", () => {
  const base64 = Buffer.from("a PDF would go here").toString("base64");

  it("accepts a well-formed attachment", () => {
    const out = checkAttachment(base64, "quote.pdf");
    expect(out.ok).toBe(true);
    expect(out.attachment?.name).toBe("quote.pdf");
  });

  it("accepts no attachment at all", () => {
    expect(checkAttachment(undefined, undefined)).toEqual({ ok: true, attachment: null });
  });

  it("rejects contents without a name, and a name without contents", () => {
    expect(checkAttachment(base64, "").ok).toBe(false);
    expect(checkAttachment("", "quote.pdf").ok).toBe(false);
  });

  it("rejects something that is not base64", () => {
    expect(checkAttachment("not base64!!", "quote.pdf").ok).toBe(false);
  });

  it("rejects an attachment over the size cap, and says how big it was", () => {
    const huge = "A".repeat(12 * 1024 * 1024);
    const out = checkAttachment(huge, "huge.pdf");
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/MB/);
  });
});

describe("CORS", () => {
  const event = (origin) => ({ headers: { origin } });

  it("echoes a configured origin", () => {
    process.env.ALLOWED_ORIGINS = "https://crm.ttpldelhi.com,https://staging.example.com";
    expect(corsHeaders(event("https://crm.ttpldelhi.com"))["Access-Control-Allow-Origin"])
      .toBe("https://crm.ttpldelhi.com");
  });

  it("refuses an origin that is not configured", () => {
    process.env.ALLOWED_ORIGINS = "https://crm.ttpldelhi.com";
    expect(corsHeaders(event("https://evil.example"))["Access-Control-Allow-Origin"])
      .toBe("https://crm.ttpldelhi.com");
  });

  it("varies on Origin, so a proxy cannot cache one answer for everyone", () => {
    expect(corsHeaders(event("https://crm.ttpldelhi.com")).Vary).toBe("Origin");
  });

  it("never lets a response be cached", () => {
    expect(corsHeaders(event("x"))["Cache-Control"]).toBe("no-store");
  });
});

describe("request helpers", () => {
  it("reads a JSON body and returns null rather than throwing on rubbish", () => {
    expect(readJson({ body: '{"a":1}' })).toEqual({ a: 1 });
    expect(readJson({ body: "not json" })).toBeNull();
    expect(readJson({})).toEqual({});
  });

  it("finds the caller's IP behind the platform's proxy", () => {
    expect(clientIp({ headers: { "x-nf-client-connection-ip": "203.0.113.9" } })).toBe("203.0.113.9");
    expect(clientIp({ headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } })).toBe("203.0.113.9");
    expect(clientIp({ headers: {} })).toBe("unknown");
  });

  it("phrases a rate limit in minutes", () => {
    expect(tooManyMessage(60)).toContain("1 minute");
    expect(tooManyMessage(600)).toContain("10 minutes");
  });
});

describe("webhook signing", () => {
  it("accepts only the five defined event kinds", () => {
    expect(isValidEventKind("deal.created")).toBe(true);
    expect(isValidEventKind("deal.stage_changed")).toBe(true);
    expect(isValidEventKind("deal.won")).toBe(true);
    expect(isValidEventKind("deal.lost")).toBe(true);
    expect(isValidEventKind("activity.logged")).toBe(true);
    expect(isValidEventKind("deal.deleted")).toBe(false);
    expect(isValidEventKind("")).toBe(false);
  });

  it("builds an envelope carrying a fresh id, the kind, a timestamp and the payload untouched", () => {
    const payload = { dealId: "c1", stage: "won" };
    const envelope = buildEnvelope("deal.won", payload, Date.parse("2026-08-24T12:00:00Z"));
    expect(envelope.kind).toBe("deal.won");
    expect(envelope.occurredAt).toBe("2026-08-24T12:00:00.000Z");
    expect(envelope.data).toEqual(payload);
    expect(envelope.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("gives two different envelopes for the same event two different ids", () => {
    const a = buildEnvelope("deal.created", { dealId: "c1" });
    const b = buildEnvelope("deal.created", { dealId: "c1" });
    expect(a.id).not.toBe(b.id);
  });

  it("carries a version, so the far end can tell formats apart later", () => {
    expect(buildEnvelope("deal.created", {}).version).toBe(1);
  });

  it("produces the documented t=<unix>,v1=<hex> header", () => {
    const at = Date.parse("2026-08-24T12:00:00Z");
    const header = signBody(JSON.stringify({ a: 1 }), "shh", at);
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    // `t` is whole seconds, not milliseconds — a receiver comparing it
    // against its own clock in seconds must not be out by a factor of 1000.
    expect(parseSignatureHeader(header)).toMatchObject({ t: Math.floor(at / 1000) });
  });

  it("signs deterministically — same body, secret and moment give the same signature", () => {
    const body = JSON.stringify({ kind: "deal.won", data: { dealId: "c1" } });
    const at = Date.parse("2026-08-24T12:00:00Z");
    expect(signBody(body, "shh", at)).toBe(signBody(body, "shh", at));
  });

  it("the same body signed a second later signs differently — the timestamp is inside the signature", () => {
    const body = JSON.stringify({ kind: "deal.won" });
    const at = Date.parse("2026-08-24T12:00:00Z");
    expect(signBody(body, "shh", at)).not.toBe(signBody(body, "shh", at + 1000));
  });

  it("round-trips: a body signed here verifies here", () => {
    const body = JSON.stringify({ kind: "deal.won", data: { dealId: "c1" } });
    const at = Date.parse("2026-08-24T12:00:00Z");
    expect(verifySignature(body, signBody(body, "shh", at), "shh", at)).toEqual({ ok: true });
  });

  it("rejects a body altered after signing", () => {
    const at = Date.parse("2026-08-24T12:00:00Z");
    const header = signBody(JSON.stringify({ amount: 100 }), "shh", at);
    const tampered = JSON.stringify({ amount: 999999 });
    expect(verifySignature(tampered, header, "shh", at).ok).toBe(false);
    expect(verifySignature(tampered, header, "shh", at).reason).toBe("signature");
  });

  it("rejects a signature made with someone else's secret", () => {
    const body = JSON.stringify({ kind: "deal.won" });
    const at = Date.parse("2026-08-24T12:00:00Z");
    expect(verifySignature(body, signBody(body, "guessed", at), "shh", at).ok).toBe(false);
  });

  it("rejects a replayed delivery once it is older than the tolerance", () => {
    // The attack this stops: capture a real "deal.won" delivery and send it
    // again later. The timestamp is inside the signed material, so it cannot
    // be moved forward without invalidating the signature.
    const body = JSON.stringify({ kind: "deal.won" });
    const at = Date.parse("2026-08-24T12:00:00Z");
    const header = signBody(body, "shh", at);
    const justInside = at + (SIGNATURE_TOLERANCE_SECONDS - 5) * 1000;
    const wellOutside = at + (SIGNATURE_TOLERANCE_SECONDS + 60) * 1000;
    expect(verifySignature(body, header, "shh", justInside).ok).toBe(true);
    expect(verifySignature(body, header, "shh", wellOutside)).toEqual({ ok: false, reason: "stale" });
  });

  it("rejects a future-dated delivery just as firmly as a stale one", () => {
    const body = JSON.stringify({ kind: "deal.won" });
    const at = Date.parse("2026-08-24T12:00:00Z");
    const header = signBody(body, "shh", at + 3600_000);
    expect(verifySignature(body, header, "shh", at).ok).toBe(false);
  });

  it("refuses everything when no secret is configured, rather than accepting anything", () => {
    const body = JSON.stringify({ kind: "deal.won" });
    expect(verifySignature(body, signBody(body, ""), "")).toEqual({ ok: false, reason: "unconfigured" });
  });

  it("treats a malformed or missing header as a rejection, never a partial match", () => {
    for (const header of ["", "garbage", "t=abc,v1=xyz", "v1=deadbeef", "t=123", null, undefined]) {
      expect(verifySignature("{}", header, "shh").ok, String(header)).toBe(false);
    }
    expect(parseSignatureHeader("t=123,v1=nothex!")).toBeNull();
  });

  it("backs off exponentially, doubling each attempt", () => {
    expect(backoffMs(1)).toBe(1000);
    expect(backoffMs(2)).toBe(2000);
    expect(backoffMs(3)).toBe(4000);
    expect(backoffMs(MAX_DELIVERY_ATTEMPTS)).toBe(128_000);
  });
});

describe("mapping a website event onto a customer", () => {
  it("finds the website's deal id under any of the names it might use", () => {
    expect(websiteDealId({ dealId: "D1" })).toBe("D1");
    expect(websiteDealId({ deal_id: "D2" })).toBe("D2");
    expect(websiteDealId({ id: 42 })).toBe("42");
    expect(websiteDealId({ enquiryId: "E9" })).toBe("E9");
    expect(websiteDealId({ nothing: "here" })).toBeNull();
  });

  it("derives the same CRM row id every time, so a retry never duplicates a customer", () => {
    expect(crmIdForWebsiteDeal("D1")).toBe(crmIdForWebsiteDeal("D1"));
    expect(crmIdForWebsiteDeal("D1")).toBe("web-D1");
    expect(crmIdForWebsiteDeal("D1")).not.toBe(crmIdForWebsiteDeal("D2"));
  });

  it("strips anything unexpected out of an id rather than trusting it into a key", () => {
    expect(crmIdForWebsiteDeal("../../etc/passwd")).toBe("web-etcpasswd");
  });

  it("reads the fields a website plausibly sends, whatever it calls them", () => {
    expect(customerFieldsFromEvent({ companyName: "Acme Ltd", emailAddress: "a@b.com", mobile: "98765" }))
      .toMatchObject({ company: "Acme Ltd", email: "a@b.com", phone: "98765" });
    expect(customerFieldsFromEvent({ company: "Acme", email: "a@b.com", phone: "98765" }))
      .toMatchObject({ company: "Acme", email: "a@b.com", phone: "98765" });
  });

  it("returns only what the event supplied, so a merge cannot wipe fields it never mentioned", () => {
    // A stage-change event carrying no phone number must not erase the
    // phone number a salesperson typed into the CRM.
    const fields = customerFieldsFromEvent({ dealId: "D1", stage: "won" });
    expect(fields).not.toHaveProperty("phone");
    expect(fields).not.toHaveProperty("company");
    expect(fields.stage).toBe("won");
  });

  it("defaults the source to Website when the event doesn't say", () => {
    expect(customerFieldsFromEvent({}).source).toBe("Website");
    expect(customerFieldsFromEvent({ source: "Google Ads" }).source).toBe("Google Ads");
  });

  it("reads a money value written with symbols and separators", () => {
    expect(customerFieldsFromEvent({ value: "₹1,25,000" }).value).toBe(125000);
    expect(customerFieldsFromEvent({ amount: 4500 }).value).toBe(4500);
  });

  it("maps stage names onto the CRM's own, and leaves an unknown one alone", () => {
    expect(normaliseStage("won")).toBe("won");
    expect(normaliseStage("Closed Won")).toBe("won");
    expect(normaliseStage("NEW")).toBe("lead");
    expect(normaliseStage("enquiry")).toBe("lead");
    expect(normaliseStage("something we invented")).toBeNull();
  });

  it("builds a note whose id comes from the event, so a redelivery cannot double-post it", () => {
    const a = noteFromEvent({ text: "Called" }, "evt-1", 1000);
    const b = noteFromEvent({ text: "Called" }, "evt-1", 2000);
    expect(a.id).toBe(b.id);
    expect(a.text).toBe("Called");
  });

  it("files an unrecognised activity kind as a plain Note rather than a type no filter matches", () => {
    expect(noteFromEvent({ kind: "Call" }, "e", 0).type).toBe("Call");
    expect(noteFromEvent({ kind: "carrier-pigeon" }, "e", 0).type).toBe("Note");
  });
});

describe("whether the scheduler should still chase a document", () => {
  /* This rule is a deliberate second copy of `stopReason` in
     src/domain/followups/followups.ts — the scheduler is plain JavaScript
     and cannot import the app's TypeScript. Both are tested, so a change to
     one shows up as a failure on the other side. */
  const TODAY = "2026-08-24";

  it("carries on while nobody has decided anything", () => {
    expect(stopReason({ status: "Sent" }, TODAY)).toBeNull();
    expect(stopReason({ status: "Sent", validUntil: "2026-09-23" }, TODAY)).toBeNull();
    expect(stopReason({ status: "Issued" }, TODAY)).toBeNull();
  });

  /* ── the off switch, which is the only reason here that is a decision
     about the CHASING rather than about the document ──────────────── */

  it("stops when somebody turned follow-ups off for the document", () => {
    expect(stopReason({ status: "Sent", followUpsOff: true }, TODAY))
      .toBe("follow-ups were turned off for it");
  });

  /* THE WHOLE POINT OF CHECKING IT HERE. The app decides what to queue,
     but weeks pass before a row is sent. Turning the switch on has to
     stop rows that were already queued, not merely prevent new ones. */
  it("stops a perfectly chaseable quotation when the switch is on", () => {
    expect(stopReason({ status: "Sent", validUntil: "2026-09-23", followUpsOff: true }, TODAY))
      .toBe("follow-ups were turned off for it");
  });

  it("says the switch rather than the expiry when both apply", () => {
    expect(stopReason({ status: "Sent", validUntil: "2026-08-01", followUpsOff: true }, TODAY))
      .toBe("follow-ups were turned off for it");
  });

  it("carries on when the switch is off, absent, or anything but true", () => {
    expect(stopReason({ status: "Sent", followUpsOff: false }, TODAY)).toBeNull();
    expect(stopReason({ status: "Sent" }, TODAY)).toBeNull();
  });


  it("carries on for a Draft, because emailing does not set the status", () => {
    // The status field is set by hand. Stopping on Draft cancelled every
    // sequence the morning after it was armed.
    expect(stopReason({ status: "Draft" }, TODAY)).toBeNull();
    expect(stopReason({}, TODAY)).toBeNull();
    expect(stopReason(null, TODAY)).toBeNull();
  });

  it("stops the moment the customer has decided", () => {
    // The worst thing this feature could do is chase somebody for a decision
    // they already gave.
    expect(stopReason({ status: "Accepted" }, TODAY)).toBe("the customer accepted it");
    expect(stopReason({ status: "Rejected" }, TODAY)).toBe("the customer turned it down");
    expect(stopReason({ status: "Cancelled" }, TODAY)).toBe("it has been cancelled");
  });

  it("treats a lapsed validity as expired however the row is marked", () => {
    // A quotation still marked "Sent" whose validity ran out yesterday has
    // expired. Chasing it asks the customer to accept something that is gone.
    expect(stopReason({ status: "Sent", validUntil: "2026-08-23" }, TODAY)).toBe("it has expired");
  });

  it("does not call a quotation expired on its last valid day", () => {
    expect(stopReason({ status: "Sent", validUntil: "2026-08-24" }, TODAY)).toBeNull();
  });

  it("stops on a status it does not recognise rather than guessing", () => {
    expect(stopReason({ status: "Superseded" }, TODAY)).toBe("its status is now Superseded");
  });

  it("knows which table each kind of document lives in", () => {
    expect(TABLE_FOR.quotation).toBe("quotes");
    expect(TABLE_FOR.proforma).toBe("proformas");
    // Anything else is not followed up, and the scheduler stops rather than
    // reading a table that does not exist.
    expect(TABLE_FOR.invoice).toBeUndefined();
  });
});

describe("reading a WhatsApp delivery status", () => {
  /* Interakt documents the shape in prose rather than field by field, so
     this reads the places the status could plausibly be. The cost of being
     wrong is a follow-up showing "sent" instead of "delivered"; the cost of
     being brittle is nothing ever updating and nobody knowing why. */

  it("reads the status wherever the provider puts it", () => {
    expect(readStatus({ type: "message_api_delivered" })).toBe("delivered");
    expect(readStatus({ data: { message: { message_status: "Read" } } })).toBe("read");
    expect(readStatus({ status: "FAILED" })).toBe("failed");
    expect(readStatus({ data: { status: "sent" } })).toBe("sent");
  });

  it("calls a payload that mentions both a send and a failure a failure", () => {
    // Reading this as a send would show a customer as reached when they
    // were not.
    expect(readStatus({ type: "message_api_sent", data: { status: "failed" } })).toBe("failed");
  });

  it("says nothing for a payload that is not about delivery", () => {
    // Incoming customer messages arrive on the same webhook.
    expect(readStatus({ type: "message_received" })).toBe("");
    expect(readStatus({})).toBe("");
    expect(readStatus(null)).toBe("");
  });

  it("finds the follow-up id we sent as callback data", () => {
    const id = "5f2a1c3e-0000-4000-8000-abcdef123456";
    expect(readCallbackData({ callback_data: id })).toBe(id);
    expect(readCallbackData({ data: { message: { callbackData: id } } })).toBe(id);
    expect(readCallbackData({ callback_data: "  " })).toBe("");
    expect(readCallbackData({})).toBe("");
  });

  it("finds the provider's own message id as a fallback match", () => {
    expect(readMessageId({ data: { message: { id: "abc123" } } })).toBe("abc123");
    expect(readMessageId({ id: "xyz" })).toBe("xyz");
    expect(readMessageId({})).toBe("");
  });

  it("keeps a failure reason short enough for a table cell", () => {
    expect(readFailureDetail({ data: { message: { failure_reason: "Number not on WhatsApp" } } }))
      .toBe("Number not on WhatsApp");
    expect(readFailureDetail({ error: "x".repeat(500) })).toHaveLength(300);
    expect(readFailureDetail({})).toBe("");
  });
});

describe("what the verification service's answer is turned into", () => {
  it("treats 'no such registration' as an answer, not a failure", () => {
    // The register replied, and its reply was about the number somebody
    // typed. Reporting that as "something went wrong" sends a salesperson
    // to an admin instead of back to the customer to ask for the right one.
    expect(providerMessage(404, {})).toBe("The register has no entry for that number.");
  });

  it("passes the provider's own words through when it explains itself", () => {
    expect(providerMessage(422, { message: "GSTIN checksum is invalid" })).toBe("GSTIN checksum is invalid");
    expect(providerMessage(400, { error: "malformed pan" })).toBe("malformed pan");
  });

  it("says something useful when the provider explains nothing", () => {
    expect(providerMessage(422, {})).toContain("check it for a typo");
  });

  it("sends a credentials problem to whoever can fix it, at the right dashboard", () => {
    for (const status of [401, 403]) {
      expect(providerMessage(status, {})).toContain("admin");
      /* Azure, not Netlify: the CRM moved, and a message naming the old
         dashboard sends the admin somewhere that holds nothing. */
      expect(providerMessage(status, {})).toContain("Azure");
      expect(providerMessage(status, {})).not.toContain("Netlify");
    }
  });

  it("tells the caller to wait rather than to worry", () => {
    expect(providerMessage(429, {})).toContain("Try again");
    expect(providerMessage(503, {})).toContain("Try again");
  });

  it("never leaks a provider payload it was not asked to show", () => {
    // Anything internal belongs in the function log. A body can name the
    // account, the plan, or the internal endpoint.
    const message = providerMessage(500, { stack: "at Object.<anonymous>", account_id: "acc_123" });
    expect(message).not.toContain("acc_123");
    expect(message).not.toContain("anonymous");
  });
});

describe("how long a verification token is held", () => {
  const jwt = (claims) =>
    "x." + Buffer.from(JSON.stringify(claims)).toString("base64") + ".y";

  it("believes the token's own expiry", () => {
    const exp = Math.floor(Date.UTC(2030, 0, 1) / 1000);
    expect(expiryOf(jwt({ exp }))).toBe(exp * 1000);
  });

  it("falls back to a day for anything it cannot read", () => {
    // Re-authenticating a little too often costs one cheap round trip.
    // Believing a dead token costs every verification after it.
    const day = 23 * 60 * 60 * 1000;
    for (const bad of ["not-a-jwt", "", jwt({ no: "exp" }), "a.!!!not-base64!!!.c"]) {
      const life = expiryOf(bad) - Date.now();
      expect(life).toBeGreaterThan(day - 5000);
      expect(life).toBeLessThanOrEqual(day + 5000);
    }
  });
});

describe("Microsoft Graph scopes", () => {
  const scopesIn = async (file) => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const { dirname, join } = await import("node:path");
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), file), "utf8");
    const m = /const (?:SCOPES|SEND_SCOPES) = "([^"]+)"/.exec(src);
    return m ? m[1].split(/\s+/).sort() : null;
  };

  /* THE INVARIANT, AND IT IS NOT EQUALITY. An earlier version of this test
     asserted the two strings were identical, and enforcing that is what
     nearly took quotation email offline: when Mail.Read was added to the
     consent request, the mailer's refresh string was changed to match, and
     every refresh token already in the database had been issued before
     Mail.Read was consented.

     OAuth permits a refresh to request a SUBSET of what was granted and
     rejects a SUPERSET. So the rule is containment, not equality — sending
     must never ask for more than the consent screen obtained, and asking for
     less is not only allowed but required for tokens that predate a new
     permission. */
  it("the mailer never asks for a scope the consent screen did not obtain", async () => {
    const consented = await scopesIn("../functions/ms-oauth-start.mjs");
    const refreshed = await scopesIn("./mailer.mjs");
    expect(consented, "ms-oauth-start.mjs declares no SCOPES").not.toBeNull();
    expect(refreshed, "mailer.mjs declares no SEND_SCOPES").not.toBeNull();

    const excess = refreshed.filter((s) => !consented.includes(s));
    expect(excess, "the mailer would request a scope that was never consented").toEqual([]);
  });

  /* Sending is the one thing that must keep working for a mailbox connected
     before any of this. */
  it("still asks for Mail.Send, and does NOT ask for Mail.Read when sending", async () => {
    const refreshed = await scopesIn("./mailer.mjs");
    expect(refreshed).toContain("Mail.Send");
    expect(refreshed).toContain("offline_access");
    expect(refreshed).not.toContain("Mail.Read");
  });

  /* THIS ASSERTED THE OPPOSITE, and the change is the point. Mail.Read was
     added to the consent request for a reply-detection feature that has not
     been built, so it was a permission asked for and never used — and every
     change to the scope list sends every user in a tenant that restricts
     consent back to "Need admin approval", including ones an administrator
     had already approved. That is exactly what happened: consent was
     granted, Mail.Read was added, and the next colleague to connect was
     stopped again.

     When reply detection exists it should ask for Mail.Read incrementally,
     at the moment somebody turns that feature on. READ_SCOPES in mailer.mjs
     is already written for it. */
  it("does not ask for Mail.Read until something actually reads mail", async () => {
    expect(await scopesIn("../functions/ms-oauth-start.mjs")).not.toContain("Mail.Read");
  });

  /* An administrator approving for the whole tenant and a user approving for
     themselves must be approving the SAME list. Consent granted for a
     different set than the one later requested puts everybody straight back
     on the approval screen, which is the failure the admin-consent button
     exists to end. */
  it("admin consent covers exactly what a user would be asked for", async () => {
    const user = await scopesIn("../functions/ms-oauth-start.mjs");
    const admin = await scopesIn("../functions/ms-admin-consent.mjs");
    expect(admin, "ms-admin-consent.mjs declares no SCOPES").not.toBeNull();
    expect([...admin].sort()).toEqual([...user].sort());
  });
});

describe("reading DNS answers", () => {
  /* Fixtures are the exact shapes Cloudflare and Google return. The live
     lookup could not be exercised from the build environment — that host is
     blocked by egress policy — so the PARSING is pinned instead, which is
     where the bugs actually live. */

  it("joins a long TXT record with nothing between the chunks", async () => {
    const { unquoteTxt } = await import("./dns.mjs");
    /* A record over 255 bytes arrives split. Joining with a space — the
       obvious thing — corrupts exactly the records this feature reads. */
    expect(unquoteTxt('"v=spf1 include:spf.protection.outlook.com " "include:sendgrid.net -all"'))
      .toBe("v=spf1 include:spf.protection.outlook.com include:sendgrid.net -all");
  });

  it("unwraps an ordinary quoted TXT record", async () => {
    const { unquoteTxt } = await import("./dns.mjs");
    expect(unquoteTxt('"v=DMARC1; p=reject; rua=mailto:d@techzoid.in"'))
      .toBe("v=DMARC1; p=reject; rua=mailto:d@techzoid.in");
    expect(unquoteTxt("v=spf1 -all")).toBe("v=spf1 -all");
    expect(unquoteTxt(null)).toBe("");
  });

  it("strips the priority and trailing dot from an MX answer", async () => {
    const { mxHost } = await import("./dns.mjs");
    expect(mxHost("10 techzoid-in.mail.protection.outlook.com."))
      .toBe("techzoid-in.mail.protection.outlook.com");
    expect(mxHost("0 .")).toBe("");
  });

  it("strips the trailing dot from a DKIM CNAME, and keeps null as null", async () => {
    const { cnameTarget } = await import("./dns.mjs");
    expect(cnameTarget("selector1-techzoid-in._domainkey.techzoid.onmicrosoft.com."))
      .toBe("selector1-techzoid-in._domainkey.techzoid.onmicrosoft.com");
    expect(cnameTarget(null)).toBeNull();
    expect(cnameTarget(undefined)).toBeNull();
  });

  it("only accepts things that look like domains", async () => {
    const { DOMAIN_RE } = await import("./dns.mjs");
    for (const good of ["techzoid.in", "techzoid.co.in", "mail-1.techzoid.ae"]) {
      expect(DOMAIN_RE.test(good), good).toBe(true);
    }
    for (const bad of ["techzoid", "-techzoid.in", "techzoid..in", "http://techzoid.in", "a b.in", ""]) {
      expect(DOMAIN_RE.test(bad), bad).toBe(false);
    }
  });

  /* A missing DKIM selector is an ANSWER — nothing published — not a fault.
     Returning [] rather than throwing is what lets the grader say "not
     signed" instead of the page showing an error. */
  it("treats no records as an empty answer, not an error", async () => {
    const { resolve } = await import("./dns.mjs");
    const fetchStub = async () => ({ ok: true, json: async () => ({ Status: 3 }) });
    await expect(resolve("nothing.here", "CNAME", fetchStub)).resolves.toEqual([]);
  });

  it("falls back to the second resolver when the first is unreachable", async () => {
    const { resolve, RESOLVERS } = await import("./dns.mjs");
    const seen = [];
    const fetchStub = async (url) => {
      seen.push(url);
      if (url.startsWith(RESOLVERS[0])) throw new Error("network down");
      return { ok: true, json: async () => ({ Answer: [{ data: '"v=spf1 -all"' }] }) };
    };
    const answers = await resolve("techzoid.in", "TXT", fetchStub);
    expect(answers).toHaveLength(1);
    expect(seen).toHaveLength(2);
  });

  it("throws only when every resolver fails", async () => {
    const { resolve } = await import("./dns.mjs");
    const fetchStub = async () => { throw new Error("no network"); };
    await expect(resolve("techzoid.in", "TXT", fetchStub)).rejects.toThrow();
  });
});
