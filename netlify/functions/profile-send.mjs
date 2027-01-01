import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { checkAttachment, isEmail, str } from "../lib/validate.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { maySendFrom } from "../lib/maySendFrom.mjs";
import { PAUSE_REASON, bulkEmailPaused } from "../lib/bulkEmailPause.mjs";

/**
 * Send the company profile to several people — one message each.
 *
 * THE WHOLE FEATURE IS THE WORD "EACH". A customer must receive a mail that
 * is, in its headers as well as its wording, addressed to them alone: their
 * address in To, nobody else's anywhere, their name in the greeting. So this
 * loops and calls the transport once per recipient. There is no code path
 * here that puts two addresses on one message, and there is deliberately no
 * cc or bcc parameter to pass one in — the shape of the function is the
 * guarantee.
 *
 * THE FILE IS READ HERE, NOT UPLOADED BY THE BROWSER. A three-megabyte PDF
 * times thirty recipients is ninety megabytes up somebody's office
 * connection to send one mailshot, and the failure would land halfway
 * through with no way to tell which messages had gone. The profile is
 * stored once (supabase/059_company_profile.sql) and read once per request.
 *
 * THE WORDS ARE RENDERED BY THE BROWSER, which is the same choice
 * outreach-launch.mjs made: this sends what it was given and templates
 * nothing. What was sent to a given customer is then a fact on a row in
 * profile_sends, not a re-derivation that could come out differently next
 * month because somebody edited the wording in between. It also means the
 * preview the sender approved is the message, not an impression of it.
 *
 * A LIST ARRIVES IN PIECES. The browser sends six at a time (CHUNK in
 * src/domain/outreach/profileMail.ts) because each send is a round trip to
 * Microsoft and a function host will cut off a request that runs too long —
 * mid-list, with nothing to say which of the last few went. Six fits inside
 * every budget involved, and the count on screen moves after each piece.
 */

/** Per request. Must stay at or above the browser's CHUNK, or a full piece
 *  would be refused; above it, so a slightly larger client is not broken by
 *  a server deployed first. */
const MAX_PER_REQUEST = 10;

/** Graph refuses a message over about 4 MB when the attachment rides along
 *  inside it, and a bounced 30-message batch is worse than a refusal here. */
const MAX_ATTACHMENT = 3.5 * 1024 * 1024;

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  /* STOPPED BEFORE ANYTHING IS READ OR SENT. A person pressing Send gets
     the reason in words rather than a wall of refusals one recipient at a
     time — see lib/bulkEmailPause.mjs. */
  if (bulkEmailPaused()) return fail(event, 503, PAUSE_REASON);

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.");

  const companyId = str(body.companyId, 64);
  const batchId = str(body.batchId, 64);
  if (!companyId) return fail(event, 400, "Which company is this being sent from?");
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) return fail(event, 400, "That send has no valid batch id.");

  const messages = Array.isArray(body.messages) ? body.messages : null;
  if (!messages || messages.length === 0) return fail(event, 400, "There is nobody to send to.");
  if (messages.length > MAX_PER_REQUEST) {
    return fail(event, 400, `Send at most ${MAX_PER_REQUEST} at a time — the list is sent in pieces.`);
  }

  /* ── ONE BAD ADDRESS SKIPS ONE PERSON, NOT THE REST ───────────────
     This used to `return fail(...)` on the first unusable recipient, on
     the reasoning that a half-sent list is worse than an unsent one.
     That reasoning was wrong, because the list is NOT sent in one
     request: the browser sends it six at a time. So a run of 279 put 84
     messages in inboxes and then stopped dead on
     "nischaldatta2012@gmail" — exactly the half-sent list the rule was
     meant to prevent, with no way to finish it and nothing saying who
     had already had one.

     Each of the checks below is about ONE recipient and nobody else, so
     it now marks that one and the loop carries on. The reason travels
     with them into `results`, so the screen can name who was skipped and
     why, and they can be fixed and sent to afterwards.

     THE CHECKS THEMSELVES HAVE NOT BEEN LOOSENED. Nothing malformed is
     sent; it is skipped rather than sent badly. */
  const planned = [];
  for (const raw of messages) {
    const to = str(raw?.email, 320).toLowerCase();
    const subject = str(raw?.subject, 300);
    const text = String(raw?.message ?? "");
    const html = String(raw?.html ?? "").slice(0, 400_000) || null;
    const entry = {
      to,
      subject,
      text,
      html,
      customerId: str(raw?.customerId, 64) || null,
      label: str(raw?.label, 200),
      skip: "",
    };

    if (!to || !isEmail(to)) {
      entry.skip = `"${to || "(blank)"}" doesn't look like an email address.`;
      planned.push(entry);
      continue;
    }
    if (!subject) { entry.skip = "There is no subject for this one."; planned.push(entry); continue; }
    if (!text.trim()) { entry.skip = "There is no message for this one."; planned.push(entry); continue; }
    if (text.length > 100_000) { entry.skip = "The message is too long to send."; planned.push(entry); continue; }

    /* A VARIABLE NOBODY COULD FILL MUST NOT REACH AN INBOX. The browser
       renders these and leaves an unfilled {{token}} visible on purpose, so
       that the preview shows the hole rather than hiding it — see
       domain/outreach/personalise.ts. That is right for a preview and
       unacceptable in a customer's subject line, and the screen blocks it.
       This is the second wall: it was a real send that went out reading
       "{{sender_company}} — company profile" to nine people, because the
       company name had never been filled in on the settings row.

       THIS ONE STILL STOPS EVERYTHING, and that is the difference from
       the checks above. A bad address is about one customer; an unfilled
       {{sender_company}} is about the settings row, so it is in EVERY
       message in the run. Skipping those one by one would skip all 279
       and call it a send. Stopping says what to fix, once. */
    const hole = /\{\{\s*[a-z_][a-z0-9_]*\s*\}\}/i;
    if (hole.test(subject) || hole.test(text) || (html && hole.test(html))) {
      return fail(
        event, 400,
        `The message for ${to} still has a ${(subject.match(hole) ?? text.match(hole))?.[0]} in it that nothing filled in. `
        + "Fill in the missing detail — the company name in Settings, usually — or take the variable out.",
      );
    }

    planned.push(entry);
  }

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Email isn't configured on the server yet.", err?.message);
  }

  /* THE COMPANY IS CHECKED, NOT TAKEN ON TRUST. The browser names it, and a
     browser can name any company. Without this, somebody signed in to one
     business could send another business's profile out under their own
     mailbox. */
  const { data: membership, error: memberErr } = await admin
    .from("company_members")
    .select("user_id")
    .eq("company_id", companyId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberErr) return fail(event, 500, "Could not check your access to that company.", memberErr.message);
  if (!membership) return fail(event, 403, "You are not a member of that company.");

  /* One request's worth of sending, one token. The bucket is its own rather
     than email-send's, so a mailshot cannot eat the allowance a salesperson
     needs to send the quotation they are working on. */
  const rl = await consume(admin, "profile-send", user.id);
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));

  /* ── WHICH MAILBOX IT GOES OUT FROM ───────────────────────────────
     An ID, NEVER AN ADDRESS, and checked here rather than trusted. The
     browser's picker only OFFERS mailboxes the person may use, and a
     picker is not a permission check: before this, any id that arrived
     was handed to the mailer, which uses any row that has a refresh
     token. may_send_from (supabase/073) is the same rule the picker's
     own list is built from, so the two cannot drift apart. */
  const fromAccountId = str(body.fromAccountId, 64);
  if (fromAccountId) {
    if (!/^[0-9a-f-]{36}$/i.test(fromAccountId)) {
      return fail(event, 400, "That is not a mailbox this CRM knows about.");
    }
    let allowed = false;
    try {
      allowed = await maySendFrom(admin, fromAccountId, user.id);
    } catch (err) {
      /* FAILS CLOSED. A question that could not be asked is not a yes, and
         the fallback — the sender's own mailbox — always works. */
      console.error("profile-send: could not check the mailbox —", err?.message ?? err);
      return fail(event, 500, "Could not check that you may send from that mailbox. Try again.");
    }
    if (!allowed) {
      return fail(event, 403, "You cannot send from that mailbox. Ask an admin to grant it to you.");
    }
  }

  /* ── WHERE REPLIES GO ──────────────────────────────────────────────
     A profile email that cannot be answered is a leaflet.

     A CHOICE, NEVER AN ADDRESS. The client says WHICH of three it wants
     and the server resolves each one from data it already holds. This
     used to be settled entirely here with no choice at all, for a good
     reason that still stands: a reply-to the client could name is a way
     to have the company's own mailbox invite replies to somewhere else,
     which is a phishing primitive with our return address on it. Letting
     the sender choose between three known addresses gives them what they
     asked for and keeps that shut.

       "me"      the person sending — the old behaviour, still the default
       "mailbox" the shared mailbox it is going out from
       "company" the company's own address, from the settings row
  */
  const replyToChoice = ["me", "mailbox", "company"].includes(str(body.replyTo, 16))
    ? str(body.replyTo, 16)
    : "me";

  let senderAddress = user.email && isEmail(user.email) ? user.email : "";
  if (!senderAddress) {
    try {
      const { data: me } = await admin.from("profiles").select("email").eq("id", user.id).maybeSingle();
      const own = str(me?.email, 320);
      if (own && isEmail(own)) senderAddress = own;
    } catch (err) {
      console.warn("profile-send: could not read the sender's address —", err?.message ?? err);
    }
  }

  let replyTo = senderAddress;
  if (replyToChoice === "mailbox" && fromAccountId) {
    try {
      const { data } = await admin.from("email_accounts").select("email").eq("id", fromAccountId).maybeSingle();
      const box = str(data?.email, 320);
      if (box && isEmail(box)) replyTo = box;
    } catch (err) {
      console.warn("profile-send: could not read the mailbox address —", err?.message ?? err);
    }
  } else if (replyToChoice === "company") {
    try {
      const { data } = await admin.from("settings").select("data").eq("company_id", companyId).maybeSingle();
      const own = str(data?.data?.email ?? data?.data?.companyEmail, 320);
      if (own && isEmail(own)) replyTo = own;
    } catch (err) {
      console.warn("profile-send: could not read the company address —", err?.message ?? err);
    }
  }
  /* NO FINAL FALLBACK LINE HERE, and it is worth saying why not. There was
     one — `if (!replyTo || !isEmail(replyTo)) replyTo = senderAddress` —
     which could never do anything: replyTo STARTS as senderAddress and the
     two branches above overwrite it only with an address that has already
     passed isEmail. The line could only fire when senderAddress was itself
     empty, and then it assigned that same empty value back. A safety net
     that catches nothing reads as though the fallback is handled, which is
     worse than its absence. The real fallback is the initialiser. */

  /* ── IS THERE AN ATTACHMENT AT ALL ─────────────────────────────────
     This endpoint sends the company profile, and did so unconditionally.
     It now also carries the New Year greeting, which attaches nothing: a
     greeting arriving with a 1.2 MB brochure bolted to it is a brochure.

     DEFAULTS TO TRUE, so every existing caller — and an older browser tab
     left open across the deploy — keeps the behaviour it had. Only a
     caller that explicitly says `attach: false` gets a bare message. */
  const wantsAttachment = body.attach !== false;

  let att = { ok: true, attachment: null };
  let profile = null;
  if (wantsAttachment) {
    const { data, error: profileErr } = await admin
      .from("company_profiles")
      .select("file_name, mime, bytes, content")
      .eq("company_id", companyId)
      .maybeSingle();
    if (profileErr) return fail(event, 500, "Could not read the company profile.", profileErr.message);
    profile = data;
    if (!profile?.content) {
      return fail(event, 400, "There is no company profile on file yet. Upload the PDF first.");
    }

    /* Re-checked here even though the upload checked it. This is the copy
       that is about to be handed to a mail transport thirty times; a row that
       has been edited by some other route since, or that predates a tightened
       limit, must not become thirty bounced messages. */
    att = checkAttachment(profile.content, profile.file_name, MAX_ATTACHMENT);
    if (!att.ok) return fail(event, 400, `The stored company profile cannot be sent: ${att.error}`);
  }

  const results = [];
  /* Set the moment Microsoft says the mailbox has uploaded too much for
     now. Everybody after that point is reported as not sent, with the
     reason and the wait — see the note in lib/mailer.mjs. */
  let throttled = null;
  /* How long Microsoft says to wait, so the browser can wait exactly that
     and carry on by itself rather than making somebody guess. */
  let throttledFor = 0;

  for (const one of planned) {
    /* SKIPPED, AND SAID SO. Something about this one recipient makes the
       message unsendable — a malformed address, usually. Everybody else
       in the list is unaffected, so it is recorded and the run goes on.
       `retryable` is false: nothing will change until somebody corrects
       the address, so an automatic retry would only fail again. */
    if (one.skip) {
      results.push({
        email: one.to,
        customerId: one.customerId,
        ok: false,
        skipped: true,
        via: "",
        from: null,
        error: one.skip,
        retryable: false,
      });
      /* WRITTEN DOWN LIKE ANY OTHER FAILURE. The run reports it, but the
         run is gone as soon as the page is closed; the log is what is
         left to answer "why did this customer never get it?" a week
         later. Every other failure here is recorded, and a skip that was
         not would be the one kind nobody could account for. */
      try {
        await admin.from("profile_sends").insert({
          company_id: companyId,
          batch_id: batchId,
          customer_id: one.customerId,
          email: one.to,
          recipient_name: one.label,
          subject: one.subject,
          status: "failed",
          via: "",
          error: String(one.skip).slice(0, 500),
          sent_by: user.id,
        });
      } catch (err) {
        console.error("profile-send: could not log the skipped", one.to, "—", err?.message ?? err);
      }
      continue;
    }

    /* STOP, DO NOT KEEP TRYING. Once the byte budget for this mailbox is
       spent, every remaining message comes back with the same error. The
       old behaviour spent the whole list collecting it and put the word
       "failed" against thirty real customers who were never written to. */
    if (throttled) {
      results.push({
        email: one.to,
        customerId: one.customerId,
        ok: false,
        via: "",
        from: null,
        error: throttled,
        retryable: true,
      });
      continue;
    }

    /* ONE RECIPIENT. `to` is a single address and there is no cc — see the
       note at the top of this file. */
    let result;
    try {
      result = await sendMail({
        admin,
        userId: user.id,
        /* Checked above. Absent means the sender's own mailbox, which is
           what this has always done. */
        accountId: fromAccountId || null,
        to: one.to,
        subject: one.subject,
        message: one.text,
        html: one.html,
        /* Replies go to the person who sent it, which is what makes the
           mail answerable rather than a broadcast. */
        replyTo,
        attachment: att.attachment,
      });
    } catch (err) {
      result = { ok: false, error: err?.message ?? "The message was not sent.", retryable: true };
    }

    if (!result.ok && result.throttled) {
      throttled = result.error;
      throttledFor = Number(result.retryAfterSeconds) || 300;
    }

    results.push({
      email: one.to,
      customerId: one.customerId,
      ok: !!result.ok,
      via: result.ok ? result.via ?? "" : "",
      from: result.ok ? result.from ?? null : null,
      error: result.ok ? null : result.error ?? "The message was not sent.",
      retryable: result.ok ? false : result.retryable !== false,
    });

    /* LOGGED ONE AT A TIME, straight after the send rather than in a batch
       at the end. A function cut off mid-loop must not lose the record of
       mail that has already left — an unrecorded send is one somebody sends
       again. */
    try {
      await admin.from("profile_sends").insert({
        company_id: companyId,
        batch_id: batchId,
        customer_id: one.customerId,
        email: one.to,
        recipient_name: one.label,
        subject: one.subject,
        status: result.ok ? "sent" : "failed",
        via: result.ok ? String(result.via ?? "") : "",
        error: result.ok ? "" : String(result.error ?? "").slice(0, 500),
        sent_by: user.id,
      });
    } catch (err) {
      /* The mail has gone. A log that could not be written is worth a line
         in the server log, and is not worth failing the send over. */
      console.error("profile-send: could not log", one.to, "—", err?.message ?? err);
    }
  }

  const sent = results.filter((r) => r.ok).length;
  /* 200 WITH THE DETAIL, even when some failed. A 500 for a partial batch
     would tell the browser nothing about which messages are now in an
     inbox, and it would invite a retry that sends those again. */
  return json(event, 200, {
    sent,
    failed: results.length - sent,
    /* The STORED byte count, which is the file's real size. The one
       checkAttachment derives from the base64 length is an upper bound — it
       does not subtract the padding — and a screen that says "2.4 MB" should
       say what the file is, not what its encoding rounds up to. */
    attachment: att.attachment
      ? { name: att.attachment.name, bytes: profile?.bytes || att.attachment.bytes }
      : null,
    /* Present only when the mailbox ran out of upload budget partway
       through. The browser waits this long and sends the rest; nothing
       here is a limit the CRM imposes, it is Microsoft's window being
       waited out instead of guessed at. */
    throttledFor,
    results,
  });
}
