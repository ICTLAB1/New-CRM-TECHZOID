import { adminClient } from "../lib/auth.mjs";
import { sendMessage } from "../lib/whatsappSender.mjs";
import { todayInIndia } from "../lib/whatsappSchedule.mjs";
import { dueToday } from "../lib/whatsappDue.mjs";

/**
 * The WhatsApp messages that go out on a date rather than on an action.
 *
 * RENEWALS ARE NOT HERE ANY MORE. They moved to renewal-reminders-run.mjs,
 * which owns both channels at 60, 30 and 7 days: the customer's email, the
 * customer's WhatsApp and the account owner's note now come from one
 * decision about what is due, so the three cannot disagree. This job keeps
 * the quotation, proforma and payment chases.
 *
 * Runs once a day at 10:00 in India — see SCHEDULED in
 * api/src/functions/netlifyBridge.mjs, where the time is set in UTC. Ten in
 * the morning is deliberate: a reminder about money that arrives at 03:12
 * reads as a machine, and one that arrives at six in the evening is read
 * tomorrow anyway.
 *
 * MOST RUNS CORRECTLY SEND NOTHING. The rules are "exactly on the day"
 * (whatsappSchedule.mjs), every one of the eight switches starts off, and
 * most customers have not ticked the consent box. Silence here is the
 * feature working, not a fault.
 *
 * WHAT IS DUE IS NO LONGER DECIDED HERE EITHER. It moved to
 * whatsappDue.mjs, so that the follow-ups screen can ask the same question
 * without a second copy of the rules — the day two copies disagreed, the
 * screen would have offered a chase this job had already sent. This file
 * now walks that list and sends.
 *
 * NOTHING IN THIS FILE DECIDES WHETHER IT MAY SEND. Whether what is due
 * whether that may be sent to that customer is settled in one place for the
 * whole product (whatsappSender.mjs → whatsappConsent.mjs), and the
 * database's own unique index is what stops a second run of this job
 * sending anything twice.
 */

/** A ceiling, so one bad day cannot turn into a thousand messages. */
const MAX_PER_RUN = 200;

export async function handler() {
  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    console.error("whatsapp reminders: no service credentials —", err?.message ?? err);
    return { statusCode: 500, body: "not configured" };
  }

  const today = todayInIndia();
  const tally = { date: today, sent: 0, skipped: 0, failed: 0, considered: 0 };

  let companies = [];
  try {
    const { data } = await admin.from("companies").select("id");
    companies = data ?? [];
  } catch (err) {
    console.error("whatsapp reminders: could not list companies —", err?.message ?? err);
    return { statusCode: 500, body: "companies unreadable" };
  }

  for (const company of companies) {
    const { items, problems } = await dueToday(admin, company.id, today);
    for (const problem of problems) console.error("whatsapp reminders:", problem);
    for (const item of items) {
      if (tally.sent >= MAX_PER_RUN) break;
      /* `about` is for the screen that lists these; the sender reads its
         own facts from the record. */
      const { about, ...send } = item;
      await attempt(admin, tally, { companyId: company.id, ...send });
    }
  }

  console.log("whatsapp reminders:", JSON.stringify(tally));
  return { statusCode: 200, body: JSON.stringify(tally) };
}

/* ── one attempt, counted ────────────────────────────────────────────── */

async function attempt(admin, tally, args) {
  tally.considered += 1;
  try {
    const out = await sendMessage(admin, { ...args, manual: false });
    if (out.ok) tally.sent += 1;
    /* Switched off, no consent, no number, or already sent today: all
       ordinary, all silent. Only a real failure is worth a log line. */
    else if (out.alreadySent || out.switchedOff) tally.skipped += 1;
    else {
      tally.skipped += 1;
      if (!/has not agreed|no WhatsApp number|switched off/i.test(out.reason ?? "")) {
        tally.failed += 1;
        tally.skipped -= 1;
        console.error("whatsapp reminders:", args.template, args.recordId, "—", out.reason);
      }
    }
  } catch (err) {
    tally.failed += 1;
    console.error("whatsapp reminders: threw on", args.template, args.recordId, "—", err?.message ?? err);
  }
}
