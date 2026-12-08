import { adminClient } from "../lib/auth.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { sendMessage } from "../lib/whatsappSender.mjs";
import { todayInIndia } from "../lib/whatsappSchedule.mjs";
import { dueToday } from "../lib/renewalSchedule.mjs";
import { renderOwnerDigest, renderRenewalEmail } from "../lib/renewalMessages.mjs";
import { claimRenewal, markFailed, recordBlocked } from "../lib/renewalLog.mjs";
import { ccEmailsFor } from "../lib/renewalCc.mjs";
import { renewalSender } from "../lib/renewalSender.mjs";

/**
 * Renewal reminders — the morning run. 10:00 in India, every day.
 *
 * Sixty, thirty and seven days before a subscription's term ends, the
 * customer is told, by email and by WhatsApp, and the account owner gets one
 * note saying what their customers heard. See renewalSchedule.mjs for the
 * steps and renewalMessages.mjs for the words.
 *
 * ── WHY RENEWALS ARE ONE JOB AND NOT TWO ─────────────────────────────
 *
 * The WhatsApp reminder used to live in whatsapp-reminders-run.mjs, at a
 * single thirty-day step, and email had no renewal reminder at all. Adding
 * email beside it would have meant two jobs deciding independently which
 * renewals were due — and on the morning those two disagreed, a customer
 * would get an email about a licence the WhatsApp message said nothing
 * about, or the owner's digest would name a reminder that never went. One
 * job, one answer to "what is due today", three places it can be sent.
 *
 * ── WHAT IT WILL NOT DO ──────────────────────────────────────────────
 *
 * NOT SEND ANYTHING WITH A SWITCH OFF. Both channels start off. A CRM that
 * begins emailing a customer's whole licence estate the moment it is
 * deployed is not a feature.
 *
 * NOT NAME A PRICE. See renewalMessages.mjs — the row's sellPrice is what
 * they paid last time, and an automatic email carrying a figure is a
 * quotation nobody wrote.
 *
 * NOT SEND TWICE. Every send is claimed in renewal_reminders first, and the
 * database refuses the second claim. Two runs on one morning send one
 * reminder.
 *
 * NOT LET ONE BAD ROW STOP THE REST. A subscription with rubbish in its
 * expiry date, a customer who has been deleted, a mailbox that has come
 * disconnected: each is skipped, recorded, and the loop goes on.
 *
 * MOST RUNS CORRECTLY SEND NOTHING, because the steps are "exactly on the
 * day". Silence here is the feature working.
 */

/** A ceiling, so one bad morning cannot become a thousand emails. */
const MAX_PER_RUN = 300;

/** Where the renewal switches live in the company's settings row. */
const KEY = "renewals";

/** That block, however empty. */
const renewalsBlock = (settings) => settings?.[KEY] ?? {};

export async function handler() {
  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    console.error("renewal reminders: no service credentials —", err?.message ?? err);
    return { statusCode: 500, body: "not configured" };
  }

  const today = todayInIndia();
  const tally = { date: today, due: 0, email: 0, whatsapp: 0, blocked: 0, already: 0, failed: 0, digests: 0 };

  let companies = [];
  try {
    const { data } = await admin.from("companies").select("id");
    companies = data ?? [];
  } catch (err) {
    console.error("renewal reminders: could not list companies —", err?.message ?? err);
    return { statusCode: 500, body: "companies unreadable" };
  }

  let sends = 0;
  for (const company of companies) {
    if (sends >= MAX_PER_RUN) break;
    try {
      sends += await runCompany(admin, company.id, today, tally, MAX_PER_RUN - sends);
    } catch (err) {
      tally.failed += 1;
      console.error("renewal reminders: company", company.id, "—", err?.stack ?? err);
    }
  }

  console.log("renewal reminders:", JSON.stringify(tally));
  return { statusCode: 200, body: JSON.stringify(tally) };
}

async function runCompany(admin, companyId, today, tally, budget) {
  const settings = await settingsOf(admin, companyId);
  const block = renewalsBlock(settings);
  /* TWO SWITCHES, ONE PER CHANNEL, both off until somebody turns them on.
     WhatsApp has a second gate inside sendMessage — the per-template switch
     and the customer's own consent — and both must pass. This one is the
     company saying "use WhatsApp for renewals at all". */
  const emailOn = block.emailOn === true;
  const whatsappOn = block.whatsappOn === true;
  if (!emailOn && !whatsappOn) return 0;

  const { data: rows, error } = await admin
    .from("subscriptions")
    .select("id, owner_id, customer_id, data")
    .eq("company_id", companyId);
  if (error) {
    console.error("renewal reminders: subscriptions unreadable —", error.message);
    return 0;
  }

  /* The rule reads one object, so the row's own columns are folded onto its
     data. customer_id is the column the CRM joins on; data.customerId is
     what the browser wrote. They are normally the same and the column wins. */
  const subs = (rows ?? []).map((r) => ({
    ...(r.data ?? {}),
    id: r.id,
    ownerId: r.owner_id,
    customerId: String(r.customer_id ?? r.data?.customerId ?? ""),
  }));

  const due = dueToday(subs, today);
  if (!due.length) return 0;
  tally.due += due.length;

  /* One note per owner at the end of it, not one per renewal. */
  const forOwner = new Map();
  let sends = 0;

  for (const { sub, step } of due) {
    if (sends >= budget) break;
    const customer = await customerOf(admin, sub.customerId);
    const channels = [];
    const blocked = [];

    if (emailOn) {
      const outcome = await emailOne(admin, { companyId, sub, step, customer, settings, today, tally });
      if (outcome.sent) { channels.push("email"); sends += 1; }
      else if (outcome.why) blocked.push(outcome.why);
    }

    if (whatsappOn && sends < budget) {
      const outcome = await whatsappOne(admin, { companyId, sub, step, today, tally });
      if (outcome.sent) { channels.push("WhatsApp"); sends += 1; }
      else if (outcome.why) blocked.push(outcome.why);
    }

    const owner = String(sub.ownerId ?? "");
    if (!forOwner.has(owner)) forOwner.set(owner, []);
    forOwner.get(owner).push({
      sub, step, channels, blocked,
      customerName: nameOf(customer) || sub.customerName || "",
    });
  }

  await sendDigests(admin, { companyId, forOwner, today, settings, tally });
  return sends;
}

/* ── the customer's email ────────────────────────────────────────────── */

async function emailOne(admin, { companyId, sub, step, customer, settings, today, tally }) {
  const to = emailOf(customer);
  if (!to) {
    /* WRITTEN DOWN, NOT SHRUGGED OFF. A renewal nobody was told about is
       invisible otherwise, and the missing address is a thing only the
       account owner can fix. */
    tally.blocked += 1;
    const why = "no email address on the customer";
    await recordBlocked(admin, { companyId, subjectId: sub.id, step, channel: "email", sentOn: today, reason: why });
    return { sent: false, why };
  }

  const claim = await claimRenewal(admin, {
    companyId, subjectId: sub.id, step, channel: "email", sentOn: today, address: to,
  });
  if (!claim.claimed) {
    if (claim.reason === "already") { tally.already += 1; return { sent: false, why: "" }; }
    tally.failed += 1;
    console.error("renewal reminders: could not claim", sub.id, step, "—", claim.reason);
    return { sent: false, why: `could not be claimed (${claim.reason})` };
  }

  let mail;
  try {
    mail = renderRenewalEmail({ sub, step, customer, settings });
  } catch (err) {
    /* A step with no wording, or a record the renderer cannot read. The
       claim is released so a fixed deploy can send it, rather than the day
       being silently used up. */
    tally.failed += 1;
    await markFailed(admin, claim.id, String(err?.message ?? err));
    return { sent: false, why: "the reminder could not be written" };
  }

  try {
    const result = await sendMail({
      admin,
      /* FROM THE ACCOUNT OWNER'S OWN MAILBOX, like every other reminder this
         CRM sends on somebody's behalf (see paymentSender.mjs, which uses
         `settings.sendFromUserId || row.owner_id`).

         THIS READ THE WRONG SETTINGS ROW AT FIRST. `sendFromUserId` lives in
         payment_tracker_settings, not in the company `settings` table this
         job reads, so it was always undefined — which made sendMail skip
         both mailbox paths and fall through to Resend. Every renewal
         reminder would have gone from a generic address with no copy in the
         salesperson's Sent Items, and on a company with no Resend key,
         every one would simply have failed. Neither is visible from here:
         the first would look like it worked.

         A company that wants all renewals from one mailbox sets
         renewals.sendFromUserId; otherwise the customer hears from the
         person whose account it is. */
      /* WHICH ADDRESS IT LEAVES FROM: the owner's mailbox, one shared
         mailbox, or no-reply with the reply pointed at the agent. One
         decision, in lib/renewalSender.mjs, so the nightly job and the
         Send button on the screen cannot drift apart. */
      ...renewalSender({ settings, ownerId: sub.ownerId, ownerEmail: await ownerEmail(admin, sub.ownerId) }),
      /* The no-reply path names a From, which commits the send to Resend
         — and with no key configured there is then no transport at all.
         A renewal nobody is told about is worse than one from the
         salesperson's own address, so it borrows theirs rather than
         failing. Reported, never silent. Same rule as the follow-ups;
         see sendMail. */
      fallbackToMailbox: true,
      fallbackUserId: sub.ownerId,
      to,
      /* THE CUSTOMER'S OWN PEOPLE, copied visibly — their purchase
         manager, whoever signs off the spend. Per customer, because that
         is a different list for every one of them, and parsed on the way
         out rather than trusted: the field is free text and `data` is a
         jsonb column older builds have written. See lib/renewalCc.mjs. */
      cc: ccEmailsFor(customer, to),
      subject: mail.subject,
      message: mail.text,
      html: mail.html,
    });
    if (result?.ok) {
      tally.email += 1;
      /* Visible rather than silent: the reminder went, but not from the
         address the company chose, and somebody has to be able to find
         out why without reading the code. */
      if (result.fellBack) {
        tally.fellBack = (tally.fellBack ?? 0) + 1;
        console.warn("renewals:", sub.id ?? "", "—", result.fellBack);
      }
      return { sent: true, why: "" };
    }
    tally.failed += 1;
    await markFailed(admin, claim.id, result?.error ?? "the email was not sent");
    return { sent: false, why: String(result?.error ?? "the email was not sent") };
  } catch (err) {
    tally.failed += 1;
    await markFailed(admin, claim.id, String(err?.message ?? err));
    return { sent: false, why: String(err?.message ?? err) };
  }
}

/* ── the customer's WhatsApp ─────────────────────────────────────────── */

/**
 * The approved `renewal_reminder` template, at whichever step is due.
 *
 * THE DATE IS A PARAMETER, which is what makes one approved template
 * serviceable at all three steps: the message names the day the term ends
 * rather than counting down to it. If Meta's approved body turns out to
 * spell "30 days" into the wording — the template's CRM label used to say
 * "Renewal in 30 days" — then this needs a second approved template rather
 * than a change here, because Meta's copy cannot be edited from this side.
 * That is the one thing to check in the WhatsApp Manager before turning the
 * switch on.
 *
 * CONSENT, THE NUMBER AND THE PER-TEMPLATE SWITCH are all settled inside
 * sendMessage, in one place for the whole product. Nothing is re-decided
 * here, and nothing here can overrule it.
 */
async function whatsappOne(admin, { companyId, sub, step, today, tally }) {
  try {
    const out = await sendMessage(admin, {
      companyId,
      template: "renewal_reminder",
      recordType: "subscription",
      recordId: sub.id,
      customerId: sub.customerId,
      trigger: `daily:renewal:${step}`,
      manual: false,
      extra: { today },
    });
    if (out?.ok) {
      /* Recorded on our side as well, so the owner's digest and the
         Subscriptions screen read one table rather than two. A duplicate
         here is not a problem: whatsapp_messages already refused the
         second send, so this claim simply says "already". */
      await claimRenewal(admin, {
        companyId, subjectId: sub.id, step, channel: "whatsapp", sentOn: today, address: out.to ?? "",
      });
      tally.whatsapp += 1;
      return { sent: true, why: "" };
    }

    if (out?.alreadySent) { tally.already += 1; return { sent: false, why: "" }; }

    /* Switched off, no consent, no number: ordinary, and the owner is the
       only person who can do anything about the last two. */
    const why = String(out?.reason ?? "WhatsApp did not send");
    if (out?.switchedOff || /has not agreed|no WhatsApp number|switched off/i.test(why)) {
      tally.blocked += 1;
      await recordBlocked(admin, { companyId, subjectId: sub.id, step, channel: "whatsapp", sentOn: today, reason: why });
      return { sent: false, why };
    }
    tally.failed += 1;
    console.error("renewal reminders: whatsapp", sub.id, step, "—", why);
    await recordBlocked(admin, { companyId, subjectId: sub.id, step, channel: "whatsapp", sentOn: today, reason: why });
    return { sent: false, why };
  } catch (err) {
    tally.failed += 1;
    console.error("renewal reminders: whatsapp threw on", sub.id, "—", err?.message ?? err);
    return { sent: false, why: String(err?.message ?? err) };
  }
}

/* ── the account owner's digest ──────────────────────────────────────── */

async function sendDigests(admin, { companyId, forOwner, today, settings, tally }) {
  /* ON UNLESS TURNED OFF, unlike the two customer-facing switches. This one
     goes to our own people about their own accounts, and the reason the
     business asked for renewal reminders at all is that renewals were being
     missed — telling the salesperson is half the feature. */
  if (renewalsBlock(settings).ownerDigestOn === false) return;

  for (const [ownerId, items] of forOwner) {
    if (!items.length) continue;
    const to = await ownerEmail(admin, ownerId);
    if (!to) {
      console.warn("renewal reminders: owner", ownerId || "(none)", "has no email, digest not sent");
      continue;
    }

    /* ONCE PER OWNER PER MORNING, claimed like any other send: a rerun of
       the job must not put a second copy of the same list in their inbox. */
    const claim = await claimRenewal(admin, {
      companyId, kind: "owner-digest", subjectId: ownerId, step: 0,
      channel: "email", sentOn: today, address: to,
    });
    if (!claim.claimed) continue;

    const digest = renderOwnerDigest(items, today, settings);
    if (!digest) continue;

    try {
      const result = await sendMail({
        admin,
        /* The owner's own mailbox for their own digest: it is the one
           address certain to accept it, and it puts the note in the same
           mail account they read. */
        userId: renewalsBlock(settings).sendFromUserId || ownerId || null,
        to,
        subject: digest.subject, message: digest.text, html: digest.html,
      });
      if (result?.ok) tally.digests += 1;
      else {
        await markFailed(admin, claim.id, result?.error ?? "the digest was not sent");
        console.error("renewal reminders: digest for", ownerId, "—", result?.error);
      }
    } catch (err) {
      await markFailed(admin, claim.id, String(err?.message ?? err));
      console.error("renewal reminders: digest for", ownerId, "—", err?.message ?? err);
    }
  }
}

/* ── small lookups ───────────────────────────────────────────────────── */

async function settingsOf(admin, companyId) {
  if (!companyId) return {};
  try {
    const { data } = await admin.from("settings").select("data").eq("company_id", companyId).maybeSingle();
    return data?.data ?? {};
  } catch {
    /* Settings that cannot be read means no switch can be confirmed on,
       which stops every automatic send — the safe direction. */
    return {};
  }
}

async function customerOf(admin, customerId) {
  if (!customerId) return null;
  try {
    const { data } = await admin.from("customers").select("id, data").eq("id", customerId).maybeSingle();
    return data ?? null;
  } catch {
    return null;
  }
}

async function ownerEmail(admin, ownerId) {
  if (!ownerId) return "";
  try {
    const { data } = await admin.from("profiles").select("email").eq("id", ownerId).maybeSingle();
    return String(data?.email ?? "").trim();
  } catch {
    return "";
  }
}

const nameOf = (customer) => {
  const d = customer?.data ?? {};
  return String(d.company ?? "").trim() || String(d.contact ?? "").trim();
};

const emailOf = (customer) => {
  const d = customer?.data ?? {};
  const to = String(d.email ?? "").trim();
  /* A field somebody typed a phone number into is not an address, and
     sending to it bounces in a way nobody sees. */
  return to.includes("@") ? to : "";
};
