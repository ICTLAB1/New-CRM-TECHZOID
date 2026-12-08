import { officeToday } from "../lib/today.mjs";
import { automatedNotice } from "../lib/automatedNotice.mjs";
import { adminClient } from "../lib/auth.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { sendWhatsAppTemplate } from "../lib/whatsapp.mjs";
import { stopReason, TABLE_FOR } from "../lib/followupRules.mjs";
import { followupCc, followupSender } from "../lib/followupSender.mjs";

/**
 * Send the follow-ups that are due this morning.
 *
 * Runs on a schedule with nobody watching, which shapes every decision here:
 *
 *   IT RE-CHECKS THE DOCUMENT, ALWAYS. Weeks can pass between arming a
 *   sequence and sending step three. In that time the quotation may have
 *   been accepted, turned down or left to lapse. Chasing a customer for a
 *   decision they already gave is the single worst thing this feature could
 *   do, so the queue is never trusted on its own.
 *
 *   IT SENDS WHAT WAS WRITTEN. The subject, the body and the HTML were
 *   rendered when a person armed the sequence and previewed them. Nothing is
 *   re-templated here. This function has no opinion about what an email
 *   looks like.
 *
 *   IT NEVER SENDS TWICE. A row is marked before the next one is tried, and
 *   a transport failure that never handed the message over is recorded as
 *   failed rather than retried in the same run — the next morning is soon
 *   enough, and a retry loop against a mail API at 4am is how an account
 *   gets suspended.
 *
 *   IT IS BOUNDED. At most BATCH rows a run. A backlog drains over
 *   consecutive mornings instead of one run timing out half way and leaving
 *   nobody able to tell which half went.
 */

/* THE SCHEDULE IS DECLARED IN netlify.toml, NOT HERE, and that is not a
   preference. `export const config` is Netlify's v2 function format, which
   also requires a default export; every function in this repo is v1
   (`export async function handler`). A file carrying the v2 marker with no
   default export can be classified as a broken v2 function and take the
   whole deploy down with it — every unrelated change included.

   netlify.toml says 0 4 * * *, which is 09:30 in India: a chaser should
   land at the start of a working day rather than overnight. */

/** Enough for any real day's backlog; small enough to finish inside a
 *  function's time budget with room to spare. */
const BATCH = 100;

/**
 * The line that says a machine sent this, guaranteed.
 *
 * The words of a chaser are rendered when the sequence is ARMED and stored
 * — see src/features/quotations/armedSteps.ts, which puts the line in. This
 * is the backstop, and it earns its place twice over: sequences armed
 * before the line existed are still sitting in the queue with weeks to
 * run, and the sender is the one place that knows for certain that nobody
 * is typing this. Added only when it is not already there, so a message
 * rendered properly does not say it twice.
 */
const NOTICE_MARK = "sent automatically by";

export function withNotice(body, isHtml = false) {
  const text = String(body ?? "");
  if (!text.trim() || text.toLowerCase().includes(NOTICE_MARK)) return text;
  const line = automatedNotice("follow-up");
  return isHtml
    ? text.replace(
        /<\/body>/i,
        `<div style="margin:18px auto 0;max-width:600px;padding:0 18px;font-size:11px;line-height:1.6;color:#8a8577;">${escapeHtml(line)}</div></body>`,
      )
    : `${text}\n\n${line}`;
}

/** The three characters that turn a sentence into markup. */
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function handler(opts = {}) {
  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    console.error("follow-ups: no service credentials —", err?.message ?? err);
    return { statusCode: 500, body: "not configured" };
  }

  const today = officeToday();

  /* ── WHICH ROWS ARE DUE ───────────────────────────────────────────
     `scheduled` and nothing else, on the schedule. A row that failed is
     NOT picked up again, and that is right for the ordinary case: a
     refused address or an oversized attachment fails the same way every
     morning, and a chaser that retries itself daily into a dead mailbox
     is worse than one that stops.

     IT IS WRONG AFTER AN OUTAGE. When the transport itself was down —
     a dead provider key, a mailbox disconnected for a day — those rows
     are not bad, they were unlucky, and nothing in this job would ever
     send them. Fourteen were lost that way on 8 December.

     So retrying is a decision a person makes, once, after the cause is
     fixed: the admin endpoint passes retryFailed and those rows are
     swept back in with the genuinely due ones. It is not a loop, and
     nothing automatic sets it. */
  const states = opts.retryFailed ? ["scheduled", "failed"] : ["scheduled"];

  const { data, error } = await admin
    .from("follow_ups")
    .select("*")
    .in("state", states)
    .lte("due_on", today)
    .order("due_on", { ascending: true })
    .limit(BATCH);

  if (error) {
    console.error("follow-ups: could not read the queue —", error.message);
    return { statusCode: 500, body: "queue unreadable" };
  }

  const rows = data ?? [];
  const tally = { due: rows.length, sent: 0, stopped: 0, failed: 0, skipped: 0, whatsapp: 0 };

  /* One document is read once per run however many of its steps are due, and
     one stopped document takes its whole sequence with it. */
  const docs = new Map();
  const stopped = new Set();
  /* One profile read per salesperson and one settings read per company,
     however many of their documents are due this morning. */
  const owners = new Map();
  const companySettings = new Map();

  for (const row of rows) {
    if (stopped.has(row.doc_id)) { tally.stopped += 1; continue; }

    const verdict = await checkDocument(admin, docs, row, today);

    if (verdict.action === "skip") { tally.skipped += 1; continue; }

    if (verdict.action === "stop") {
      stopped.add(row.doc_id);
      tally.stopped += 1;
      await cancelSequence(admin, row.doc_id, verdict.why);
      continue;
    }

    /* THE FROM AND THE CC ARE DECIDED HERE, NOT WHEN THE SEQUENCE WAS
       ARMED. A follow-up can sit in the queue for weeks; the company's
       choice about no-reply and who is copied is whatever it is on the
       morning the message actually goes, which is also the only place the
       server can be sure of it. */
    const agent = await ownerEmail(admin, owners, row.owner_id);
    const settings = await settingsOf(admin, companySettings, row.company_id);
    const sender = followupSender({
      settings, ownerId: row.owner_id, ownerEmail: agent,
    });

    /* Whichever channel this row was queued on. A WhatsApp row carries a
       template name and its placeholder values rather than words: outside
       Meta's 24-hour window only an approved template may be sent, and the
       words live in Meta's library. See ../lib/whatsapp.mjs. */
    const result = row.channel === "whatsapp"
      ? await sendWhatsAppTemplate({
          to: row.send_to_phone,
          templateName: row.template_name,
          bodyValues: Array.isArray(row.template_values) ? row.template_values : [],
          /* THE ROW'S OWN ID. Interakt echoes callbackData back on every
             status webhook, and it is the only thing that ties a delivery
             report to one follow-up with no ambiguity — a document number
             would match every step in the sequence. */
          callbackData: row.id,
        })
      : await sendMail({
          admin,
          accountId: sender.accountId,
          userId: sender.userId,
          from: sender.from,
          /* A follow-up that cannot leave is worse than one from the
             wrong address — see sendMail. Scheduled senders only. */
          fallbackToMailbox: true,
          fallbackUserId: row.owner_id,
          to: row.send_to,
          cc: followupCc({
            settings, ownerEmail: agent, existing: row.cc, to: row.send_to,
          }),
          subject: row.subject,
          message: withNotice(row.message),
          html: row.html ? withNotice(row.html, true) : null,
          /* ON THE NO-REPLY PATH THE OWNER'S ADDRESS IS NOT NEGOTIABLE —
             it is the only way an answer reaches anybody. Otherwise the
             choice made on the document when the sequence was armed wins,
             because somebody picked it for this deal; the company-wide
             Reply-To is the last resort. */
          replyTo: sender.from ? sender.replyTo : (row.reply_to || sender.replyTo || ""),
        });

    if (result.ok) {
      tally.sent += 1;
      if (result.fellBack) {
        tally.fellBack = (tally.fellBack ?? 0) + 1;
        console.warn("follow-ups:", row.doc_number, "—", result.fellBack);
      }
      if (row.channel === "whatsapp") tally.whatsapp += 1;
      await mark(admin, row.id, {
        state: "sent",
        sent_at: new Date().toISOString(),
        error: null,
        /* ACCEPTED, not delivered. Whether WhatsApp got it to the phone
           arrives later on the status webhook — see whatsapp-status.mjs. */
        ...(result.id ? { provider_message_id: String(result.id) } : {}),
      });
    } else {
      tally.failed += 1;
      /* Recorded on the row, so it shows on the document the salesperson is
         looking at rather than only in a log they cannot reach. */
      await mark(admin, row.id, { state: "failed", error: String(result.error ?? "").slice(0, 500) });
    }
  }

  console.log("follow-ups:", JSON.stringify(tally));
  return { statusCode: 200, body: JSON.stringify(tally) };
}

/**
 * What to do with one queued row, given the document behind it.
 *
 * Three answers, and the third is the one that matters: "skip" means leave
 * the row exactly as it is and look again tomorrow. A database that would
 * not answer this morning is NOT evidence that a quotation was accepted, and
 * cancelling on a transient error would throw away a sequence nobody asked
 * to cancel — silently, at four in the morning.
 *
 * @returns {{action: "send"} | {action: "stop", why: string} | {action: "skip"}}
 */
async function checkDocument(admin, cache, row, today) {
  const table = TABLE_FOR[row.doc_type];
  if (!table) return { action: "stop", why: `it is a ${row.doc_type}, which is not followed up` };

  if (!cache.has(row.doc_id)) {
    const { data, error } = await admin.from(table).select("data").eq("id", row.doc_id).maybeSingle();
    if (error) {
      console.error("follow-ups: could not read", table, row.doc_id, "—", error.message);
      cache.set(row.doc_id, { unreadable: true });
    } else {
      cache.set(row.doc_id, { doc: data?.data ?? null });
    }
  }

  const entry = cache.get(row.doc_id);
  if (entry.unreadable) return { action: "skip" };
  /* Deleted, on the other hand, is permanent and knowable: there is nothing
     left to chase and nothing to look at tomorrow. */
  if (!entry.doc) return { action: "stop", why: "it no longer exists" };

  const why = stopReason(entry.doc, today);
  return why ? { action: "stop", why } : { action: "send" };
}

async function cancelSequence(admin, docId, why) {
  const { error } = await admin
    .from("follow_ups")
    .update({
      state: "cancelled",
      error: `Not sent — ${why}.`,
      updated_at: new Date().toISOString(),
    })
    .eq("doc_id", docId)
    .eq("state", "scheduled");
  if (error) console.error("follow-ups: could not stop the sequence for", docId, "—", error.message);
}

async function mark(admin, id, patch) {
  const { error } = await admin
    .from("follow_ups")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.error("follow-ups: could not record the outcome of", id, "—", error.message);
}

/**
 * The agent's own address, for Reply-To and for the Cc.
 *
 * NOT FOR THE COMPANY. `follow_ups` carries its own `company_id` — migration
 * 033 put one on every record table — and that is the company this document
 * belongs to. The owner's profile is the wrong place to ask: membership is
 * `company_members`, a person can belong to more than one company, and
 * picking one of their memberships could land a document's mail on another
 * company's settings.
 *
 * MEMOISED PER RUN, because a batch is mostly a handful of salespeople with
 * several documents each: without this, one morning's queue is a hundred
 * identical profile reads.
 */
async function ownerEmail(admin, cache, ownerId) {
  if (!ownerId) return "";
  if (cache.has(ownerId)) return cache.get(ownerId);

  let email = "";
  try {
    const { data } = await admin
      .from("profiles").select("email").eq("id", ownerId).maybeSingle();
    email = String(data?.email ?? "").trim();
  } catch (err) {
    /* Swallowed on purpose: a profile that cannot be read means the
       follow-up falls back to the ordinary mailbox send, which is what it
       did before any of this existed. It must not stop the queue. */
    console.error("follow-ups: could not read the owner", ownerId, "—", err?.message ?? err);
  }
  cache.set(ownerId, email);
  return email;
}

async function settingsOf(admin, cache, companyId) {
  if (!companyId) return {};
  if (cache.has(companyId)) return cache.get(companyId);

  let settings = {};
  try {
    const { data } = await admin
      .from("settings").select("data").eq("company_id", companyId).maybeSingle();
    settings = data?.data ?? {};
  } catch (err) {
    console.error("follow-ups: could not read settings for", companyId, "—", err?.message ?? err);
  }
  cache.set(companyId, settings);
  return settings;
}
