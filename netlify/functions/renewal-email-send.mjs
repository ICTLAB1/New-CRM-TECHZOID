import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { emailList, str } from "../lib/validate.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { renderRenewalEmail } from "../lib/renewalMessages.mjs";
import { ccEmailsFor, MAX_CC } from "../lib/renewalCc.mjs";
import { renewalSender } from "../lib/renewalSender.mjs";
import { RENEWAL_STEPS } from "../lib/renewalSchedule.mjs";

/** The three scheduled reminders, plus the on-demand one. */
const SENDABLE_STEPS = [...RENEWAL_STEPS, 0];
import { todayInIndia } from "../lib/whatsappSchedule.mjs";

/**
 * Send one renewal reminder NOW, because somebody asked for it.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * The reminder could only ever be sent by the nightly job, which picks the
 * subscriptions that are exactly 60, 30 or 7 days out. Everything in
 * between had no route at all: a renewal 34 days away, a customer who rings
 * and asks for it in writing, a reminder that went to the wrong address.
 * The screen offered a WhatsApp button and nothing for email, which read as
 * the feature being missing rather than as being automatic.
 *
 * ── THE SAME WORDING, NOT A SECOND COPY ──────────────────────────────
 *
 * It renders through renderRenewalEmail, the same function the job uses, so
 * a reminder sent by hand is the one the customer would have received
 * anyway. Composing it in the browser would have meant a second copy of the
 * wording, and the two would have disagreed the first time either changed.
 * That is also why a step has to be chosen: the wording IS the step, and
 * there is no text for "34 days".
 *
 * ── IT DOES NOT SPEND THE SCHEDULED REMINDER ─────────────────────────
 *
 * The row is written with kind 'manual', which is outside the unique index
 * that stops the job sending twice. Reminding somebody today must not
 * silently cancel the 30-day reminder they were going to get — the
 * automated step is a promise to the account owner, not a quota. The row
 * exists so the history says who sent what, and when.
 *
 * ── WHO MAY ─────────────────────────────────────────────────────────
 *
 * may_remind_renewal in supabase/074, which is the subscriptions_select
 * policy with the profile passed in. Not re-typed here: see that file.
 * Fails closed — if the question cannot be answered, nothing is sent.
 */

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.");

  const subscriptionId = str(body.subscriptionId, 64);
  if (!subscriptionId) return fail(event, 400, "Which subscription?");

  /* The step is the wording. Anything else and renderRenewalEmail throws,
     which would be a 500 for what is really somebody asking for a reminder
     that has no text. */
  /* 0 is the on-demand wording — a person sending at whatever point in the
     term they happen to be at. It is NOT in RENEWAL_STEPS, because that
     list is what the nightly job matches days-remaining against and a 0
     there would mail every customer on the day their licence lapsed. */
  /* `Number(null)` and `Number("")` are both 0, which is the on-demand
     step — so a caller that simply forgot to say which reminder it wanted
     would have sent one. The value has to be there and has to be a number
     before it is compared to anything. */
  const step = typeof body.step === "number" || (typeof body.step === "string" && body.step.trim())
    ? Number(body.step)
    : NaN;
  if (!Number.isFinite(step) || !SENDABLE_STEPS.includes(step)) {
    return fail(event, 400, `A renewal reminder is written for ${RENEWAL_STEPS.join(", ")} days or on demand, not ${body.step}.`);
  }

  /* What a person typed in place of the generated wording. Capped: this is
     a covering note, not a newsletter, and the body is escaped wherever it
     is rendered. */
  const override = {
    subject: str(body.subject, 300),
    body: String(body.body ?? "").slice(0, 4000),
  };

  /* A preview changes nothing and sends nothing, so it stops short of the
     rate limit and the history row — somebody opening the dialog twice has
     not used up a send. */
  const previewOnly = body.preview === true;

  let admin;
  try {
    admin = adminClient();
  } catch {
    return fail(event, 500, "Email is not configured on this deployment.");
  }

  if (!previewOnly) {
    const rl = await consume(admin, "renewal-email-send", user.id);
    if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));
  }

  /* MAY THIS PERSON, ABOUT THIS SUBSCRIPTION. Asked before anything is
     read, and fails closed: an error here is not permission. */
  let allowed = false;
  try {
    const { data, error } = await admin.rpc("may_remind_renewal", {
      p_subscription: subscriptionId, p_profile: user.id,
    });
    if (error) throw error;
    allowed = data === true;
  } catch (err) {
    console.error("renewal-email-send: permission check failed —", err?.message ?? err);
    return fail(event, 403, "That subscription could not be checked. Try again.");
  }
  if (!allowed) return fail(event, 403, "That subscription is not yours to send about.");

  const { data: sub } = await admin
    .from("subscriptions")
    .select("id, owner_id, company_id, customer_id, data")
    .eq("id", subscriptionId)
    .maybeSingle();
  if (!sub) return fail(event, 404, "That subscription no longer exists.");

  const { data: customer } = sub.customer_id
    ? await admin.from("customers").select("id, data").eq("id", sub.customer_id).maybeSingle()
    : { data: null };

  const to = String(customer?.data?.email ?? "").trim();
  if (!to.includes("@")) {
    return fail(event, 400, "That customer has no email address on file. Add one on the customer record first.");
  }

  const { data: settingsRow } = await admin
    .from("settings").select("data").eq("company_id", sub.company_id).maybeSingle();
  const settings = settingsRow?.data ?? {};

  let mail;
  try {
    mail = renderRenewalEmail({
      sub: { ...(sub.data ?? {}), id: sub.id, ownerId: sub.owner_id, customerId: sub.customer_id },
      step, customer, settings, override,
    });
  } catch (err) {
    return fail(event, 400, String(err?.message ?? "That reminder could not be written."));
  }

  /* WHAT IT WILL SAY, BEFORE IT SAYS IT. Returned from the same render as
     the send, so the text somebody edits is the text that goes out — a
     preview built another way is a preview of something else. */
  if (previewOnly) {
    return json(event, 200, {
      ok: true, preview: true, to,
      cc: ccEmailsFor(customer, to),
      subject: mail.subject,
      body: mail.text,
    });
  }

  /* The customer's own people, plus anybody named for this one send. The
     stored list is the rule; the extras are this send only and are held to
     the same cap, so the button cannot be used to mail a list. */
  /* A TYPO HERE IS SENT BACK, NOT DROPPED. The stored list on the customer
     is parsed and anything unusable is skipped, because that runs at two in
     the morning with nobody watching and a stray word must not stop the
     reminder. This list was typed a moment ago by somebody looking at the
     screen: naming what is wrong is strictly better than quietly copying
     one fewer person than they asked for. */
  const { list: extra, invalid } = emailList(body.cc);
  if (invalid) return fail(event, 400, `"${invalid}" is not an email address.`);
  const seen = new Set([to.toLowerCase()]);
  const cc = [];
  for (const address of [...ccEmailsFor(customer, to), ...extra]) {
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cc.push(address);
    if (cc.length >= MAX_CC) break;
  }

  /* The owner's own address, for the reply when the company sends these
     from no-reply. Read whatever the setting says, because a missing one
     is what makes renewalSender refuse the no-reply path rather than send
     a reminder nobody can answer. */
  const { data: owner } = sub.owner_id
    ? await admin.from("profiles").select("email").eq("id", sub.owner_id).maybeSingle()
    : { data: null };

  const result = await sendMail({
    admin,
    /* THE SAME DECISION THE NIGHTLY JOB MAKES, from the same function: the
       owner's mailbox, one shared mailbox, or no-reply with the reply
       pointed at the agent. Pressing Send must not quietly send from
       somewhere the automatic reminder would not have. */
    ...renewalSender({ settings, ownerId: sub.owner_id, ownerEmail: owner?.email }),
    to,
    cc,
    subject: mail.subject,
    message: mail.text,
    html: mail.html,
  });

  const sentOn = todayInIndia();
  try {
    await admin.from("renewal_reminders").insert({
      company_id: sub.company_id,
      kind: "manual",
      subject_id: sub.id,
      step,
      channel: "email",
      sent_on: sentOn,
      status: result?.ok ? "sent" : "failed",
      address: to,
      error: result?.ok ? "" : String(result?.error ?? "the email was not sent"),
    });
  } catch (err) {
    /* The mail is already gone. A history row that could not be written is
       worth a log line and not an error to the person, who would otherwise
       be invited to send it a second time. */
    console.error("renewal-email-send: could not record the send —", err?.message ?? err);
  }

  if (!result?.ok) {
    return fail(event, 502, String(result?.error ?? "That reminder could not be sent."));
  }
  return json(event, 200, { ok: true, to, cc, step });
}
