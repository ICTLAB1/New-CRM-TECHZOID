import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { checkAttachment, emailList, isEmail, str } from "../lib/validate.mjs";
import { companyProfileAttachment } from "../lib/companyProfileAttachment.mjs";
import { profileRidesWith } from "../lib/profileRidesWith.mjs";
import { documentAttachments } from "../lib/documentAttachments.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { sendMail } from "../lib/mailer.mjs";
import { maySendFrom } from "../lib/maySendFrom.mjs";
import { randomUUID } from "node:crypto";

/**
 * Send a quotation, proforma or reminder, on behalf of a signed-in person.
 *
 * This function is the DOOR: it decides whether the caller may send at all —
 * signed in, within their rate limit, with a recipient and a body that pass
 * validation — and then hands the message to ../lib/mailer.mjs, which is the
 * only place that knows how to actually send one.
 *
 * The split is not tidiness. Automatic follow-ups go out from a scheduler
 * with no signed-in user and no HTTP request to answer, and they must render
 * through the same transports as the quotation they chase. One mailer, two
 * doors.
 */

export async function handler(event) {
  const stop = guard(event);
  if (stop) return stop;

  const user = await signedInUser(event);
  if (!user) return fail(event, 403, "Sign in required.");

  const body = readJson(event);
  if (!body) return fail(event, 400, "That request wasn't valid JSON.");

  const to = str(body.to, 320);
  const subject = str(body.subject, 300);
  const message = String(body.message ?? "");
  /* The designed version, when the client built one. Larger cap than the
     text: the markup and an inlined logo are most of its weight. */
  const html = String(body.html ?? "").slice(0, 400_000) || null;

  if (!to || !subject || !message) {
    return fail(event, 400, "A recipient, a subject and a message are all required.");
  }
  if (!isEmail(to)) {
    return fail(event, 400, `"${to}" doesn't look like an email address.`);
  }
  if (message.length > 100_000) {
    return fail(event, 400, "That message is too long to send.");
  }

  const { list: cc, invalid } = emailList(body.cc);
  if (invalid) return fail(event, 400, `"${invalid}" in the CC list isn't a valid email address.`);

  /* CHECKED FOR SHAPE HERE, CHECKED FOR OWNERSHIP BELOW. This said it was
     "validated rather than passed through" because an unchecked Reply-To is
     a way to have the company's own mailbox invite replies elsewhere — and
     then only checked that the address was well formed, which every address
     an attacker would choose also is. The real check needs the database and
     so happens after the client is made. */
  const replyTo = str(body.replyTo, 320);
  if (replyTo && !isEmail(replyTo)) {
    return fail(event, 400, `"${replyTo}" isn't a valid reply-to address.`);
  }

  /* An ID, never an address. The browser offers only mailboxes this person
     may use; a picker is not a permission check. */
  const fromAccountId = str(body.fromAccountId, 64);
  if (fromAccountId && !/^[0-9a-f-]{36}$/i.test(fromAccountId)) {
    return fail(event, 400, "That is not a mailbox this CRM knows about.");
  }

  const att = checkAttachment(body.attachmentBase64, body.attachmentName);
  if (!att.ok) return fail(event, 400, att.error);

  let admin;
  try {
    admin = adminClient();
  } catch (err) {
    return fail(event, 500, "Email isn't configured on the server yet.", err?.message);
  }

  const rl = await consume(admin, "email-send", user.id);
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));

  /* ── MAY THIS PERSON SEND FROM THAT MAILBOX ───────────────────────
     may_send_from (supabase/073) is the same rule the picker's own list
     is built from, so the two cannot drift apart. */
  if (fromAccountId) {
    let allowed = false;
    try {
      allowed = await maySendFrom(admin, fromAccountId, user.id);
    } catch (err) {
      /* FAILS CLOSED. A question that could not be asked is not a yes, and
         the fallback — the sender's own mailbox — always works. */
      console.error("email-send: could not check the mailbox —", err?.message ?? err);
      return fail(event, 500, "Could not check that you may send from that mailbox. Try again.");
    }
    if (!allowed) {
      return fail(event, 403, "You cannot send from that mailbox. Ask an admin to grant it to you.");
    }
  }

  /* ── AND MAY THEY INVITE REPLIES THERE ────────────────────────────
     Two addresses are legitimate: the sender's own, and the mailbox the
     message is going out from. Anything else is this company's mailbox
     asking a customer to reply somewhere unrelated, which is the shape of
     a phishing message carrying our return address — so it is refused
     rather than quietly dropped, because a silent change of reply-to is
     how somebody discovers the answer went missing a week later. */
  if (replyTo) {
    const permitted = new Set();
    try {
      const { data: me } = await admin.from("profiles").select("email").eq("id", user.id).maybeSingle();
      const own = str(me?.email, 320).toLowerCase();
      if (own) permitted.add(own);
    } catch (err) {
      console.warn("email-send: could not read the sender's address —", err?.message ?? err);
    }
    if (user.email) permitted.add(String(user.email).toLowerCase());
    if (fromAccountId) {
      try {
        const { data } = await admin.from("email_accounts").select("email").eq("id", fromAccountId).maybeSingle();
        const box = str(data?.email, 320).toLowerCase();
        if (box) permitted.add(box);
      } catch (err) {
        console.warn("email-send: could not read the mailbox address —", err?.message ?? err);
      }
    }
    if (!permitted.has(replyTo.toLowerCase())) {
      return fail(
        event, 403,
        "Replies can only go to your own address or to the mailbox this is being sent from.",
      );
    }
  }

  /* ── THE COMPANY PROFILE RIDES WITH THE DOCUMENT ──────────────────
     Only when there is a document to ride with: this endpoint also sends
     plain messages and chasers, and a marketing PDF bolted onto a one-line
     note is not what was asked for. Never fatal — see the module. */
  const extras = [];
  const companyId = str(body.companyId, 64);
  const customerId = str(body.customerId, 64);

  /* ── WHAT SOMEBODY CLIPPED TO THE DOCUMENT GOES FIRST ─────────────
     Before the profile, and that order is the decision. These were
     attached by hand because the customer is meant to have them; the
     profile is marketing that rides along when there is room. When the
     two cannot both fit, the profile is what yields.

     Whatever cannot be sent comes back by name — see the module. A
     purchase order quietly dropped from the email it was meant to be
     clipped to is worse than a quotation that says so. */
  const docType = str(body.docType, 32);
  const docId = str(body.docId, 64);
  let skipped = [];
  if (docType && docId) {
    const filed = await documentAttachments(admin, {
      recordType: docType, recordId: docId,
      usedBytes: att.attachment ? att.attachment.bytes : 0,
    });
    extras.push(...filed.files);
    skipped = filed.skipped;
  }

  const usedSoFar = (att.attachment ? att.attachment.bytes : 0)
    + extras.reduce((sum, f) => sum + (Number(f.bytes) || 0), 0);

  /* Tracked here rather than sniffed out of `extras` afterwards: the
     list now holds the filed attachments too, and "was the profile in
     there" is not a question a list of look-alike attachments can answer.
     Getting it wrong either re-sends the profile on every revision or
     never sends it again. */
  let sentProfile = false;
  /* THE KIND OF DOCUMENT DECIDES, NOT WHETHER THERE IS ONE.
     This read `if (att.attachment)` — "did this message carry any
     attachment" — so a receipt voucher, a tax invoice and a purchase
     order each went out with the company introduction clipped to the
     back. Reported as "when we are sending payment receipts etc to
     customers, still company profile is going along with". See
     lib/profileRidesWith.mjs for what counts as an introduction. */
  if (att.attachment && profileRidesWith(docType)) {
    /* WHICH COMPANY'S INTRODUCTION. The browser works the arm out from
       the customer's country with the same rule that chose the
       letterhead — see src/domain/company/arms.ts — so the profile and
       the document it rides with always name the same company. The name
       is checked here rather than trusted, because it goes into a
       query. */
    const arm = /^[a-z][a-z0-9_-]{0,23}$/.test(String(body.arm ?? ""))
      ? String(body.arm) : "default";

    const profile = await companyProfileAttachment(admin, {
      companyId, userId: user.id, customerId,
      usedBytes: usedSoFar, arm,
    });
    if (profile) {
      extras.push(profile);
      sentProfile = true;
    } else if (arm !== "default") {
      /* SAID OUT LOUD, because the alternative is what caused this. A
         UAE quotation that silently arrives without an introduction is
         a small gap somebody can close; one that silently arrives with
         the Indian company's introduction is the bug being fixed. */
      skipped.push({
        name: "Company profile",
        reason: "no profile has been uploaded for this company yet",
      });
    }
  }

  const result = await sendMail({
    admin, userId: user.id, accountId: fromAccountId || null,
    to, cc, subject, message, html, replyTo, attachment: att.attachment, extras,
  });

  /* ── THE PROFILE IS WRITTEN DOWN ONLY ONCE IT HAS ACTUALLY GONE ───
     After the transport has answered, never before: a row written on the
     attempt would silence the profile for a customer who never received
     it. And never allowed to fail the send — the customer has their
     quotation; a log line that could not be stored is worth a warning,
     not an error on a message that left. The cost of a lost row is one
     duplicate profile, which is the right way round. */
  if (result.ok && sentProfile && customerId && companyId) {
    try {
      const { error } = await admin.from("profile_sends").insert({
        company_id: companyId,
        batch_id: randomUUID(),
        customer_id: customerId,
        email: to,
        subject,
        status: "sent",
        via: result.via ?? "",
        sent_by: user.id,
      });
      if (error) throw new Error(error.message);
    } catch (err) {
      console.warn("email-send: the profile went but was not recorded —", err?.message ?? err);
    }
  }

  /* `skippedAttachments` rides back on a SUCCESSFUL send, which is the
     awkward case and the reason it exists: the email went, so this is not
     an error, but something the sender meant to include did not go with
     it and only they can decide what to do about that. */
  if (result.ok) {
    return json(event, 200, {
      success: true, via: result.via, from: result.from,
      skippedAttachments: skipped,
    });
  }
  /* A transport that never handed the message over is a 502 — the caller may
     try again. Anything else is a refusal, and retrying sends it twice. */
  return fail(event, result.retryable ? 502 : 400, result.error);
}

