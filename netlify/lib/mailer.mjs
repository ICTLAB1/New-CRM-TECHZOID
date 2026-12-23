/**
 * Sending one email, without caring who asked.
 *
 * Lifted out of email-send.mjs when automatic follow-ups arrived, because
 * the two callers are genuinely different: one is a person pressing Send and
 * wants an HTTP status back, the other is a scheduler at four in the morning
 * that wants to know whether to mark a row sent or failed. Both must use the
 * same transports — a follow-up that goes out through a second, slightly
 * different code path is a follow-up that renders differently from the
 * quotation it chases.
 *
 * Returns a plain result. Nothing here knows what an HTTP response is.
 */

/**
 * WHAT A REFRESH MAY ASK FOR — a subset of what was consented, never more.
 *
 * This nearly took the company's quotation email offline. When Mail.Read was
 * added to the consent request, this string was changed to match it "so they
 * could not drift". That is backwards: refresh tokens already in the database
 * were issued when only Mail.Send had been consented, and OAuth permits a
 * refresh to request a SUBSET of the granted scopes and rejects a SUPERSET
 * (AADSTS65001). Every existing mailbox would have started failing to refresh,
 * and sendMail returns "your connection has expired" WITHOUT falling back to
 * Resend — so quotations from three connected mailboxes would simply have
 * stopped, blamed on Microsoft.
 *
 * Sending needs Mail.Send. It does not need Mail.Read, so it does not ask for
 * it, and this works for a token granted before Mail.Read existed and one
 * granted after. Reply detection asks for Mail.Read separately, where a
 * refusal means "this mailbox predates that permission" — which is
 * actionable, and only affects reading.
 */
import { refreshFailure } from "./aadsts.mjs";
import { buildMimeMessage } from "./mimeMessage.mjs";

const SEND_SCOPES = "openid profile offline_access User.Read Mail.Send";

/** THE MAILBOX GRANT'S SCOPES — what a refresh of the inbox token may ask
 *  for, and never what the SENDING token asks for. A refresh may request a
 *  subset of what was consented and never a superset, so these must stay
 *  equal to or narrower than what ms-oauth-start requested as INBOX_SCOPES.
 *  Widening one without the other is how a connected mailbox stops
 *  refreshing — which costs the inbox, and only the inbox. */
export const READ_SCOPES = "openid profile offline_access User.Read Mail.ReadWrite Mail.Send";

/**
 * @param {object} args
 * @param {string} [args.accountId] A row in `email_accounts` to send from,
 *   for a campaign sending on behalf of a shared mailbox somebody was granted
 *   (see supabase/024_shared_mailboxes.sql). When absent — every existing
 *   caller — the sender's own `ms_mail_accounts` row is used exactly as
 *   before. This parameter is additive on purpose: the quotation path is what
 *   this company runs on, and it must not change shape to let campaigns exist.
 * @param {boolean} [args.fallbackToMailbox] For SCHEDULED senders only.
 *   With a named `from` that Resend cannot carry because no key is set,
 *   send from the connected mailbox rather than not at all, and say so in
 *   `fellBack`. An interactive caller must leave this off: the person
 *   chose the From and can be told it did not work.
 * @returns {{ok: true, via: "microsoft"|"resend", from?: string, fellBack?: string} | {ok: false, error: string, retryable?: boolean}}
 */
export async function sendMail({
  admin, userId, accountId = null, to, cc = [], subject, message, html = null, replyTo = "", attachment = null,
  extras = [],
  from = "",
  fallbackToMailbox = false,
  fallbackUserId = null,
}) {
  /* A named mailbox wins when one was asked for. `email_accounts` and
     `ms_mail_accounts` hold the same shape of secret but are different rows,
     so each carries its own way of writing a rotated token back — get that
     wrong and the token is stored against the wrong mailbox, which fails on
     the NEXT send and looks like an expired connection. */
  let mailbox = null;
  let persistToken = null;

  if (accountId) {
    try {
      const { data } = await admin
        .from("email_accounts")
        .select("id, email, refresh_token")
        .eq("id", accountId)
        .maybeSingle();
      if (data?.refresh_token) {
        mailbox = { refresh_token: data.refresh_token, ms_email: data.email, shared: true };
        persistToken = (token) =>
          admin.from("email_accounts")
            .update({ refresh_token: token, updated_at: new Date().toISOString() })
            .eq("id", accountId);
      }
    } catch (err) {
      console.warn("named mailbox lookup failed:", err?.message ?? err);
    }

    /* NAMING A MAILBOX IS A CONSTRAINT, NOT A PREFERENCE. This used to fall
       through to the sender's own mailbox when the named one was missing,
       disabled or never finished connecting — so a campaign booked to go out
       from marketing@, or a payment reminder the company set to come from
       accounts@, would quietly go out from whoever happened to trigger it.
       That is a wrong From address on mail already in the customer's inbox:
       unsendable, and invisible until somebody reads the headers. Refusing is
       recoverable; sending as the wrong person is not. */
    if (!mailbox) {
      return { ok: false, error: "That mailbox is not connected any more. Reconnect it in Settings → Integrations, or choose another one.", retryable: false };
    }
  }

  /* The sender's OWN mailbox otherwise, exactly as the interactive path
     chooses it: the customer sees the salesperson they have been dealing
     with, and a copy lands in that person's Sent Items — which is the only
     way a scheduled email is ever visible to the human it was sent on behalf
     of. */
  /* `userId` is null on a named-From send BY DESIGN — see followupSender:
     leaving it set would let the mailbox win and the company's choice of
     From be silently ignored. So the fallback needs its own way to name
     whose mailbox to borrow, and it is only read when the fallback is
     actually armed. Looking the row up does not choose it; the decision
     is below, after both transports are known. */
  const lookFor = userId || (fallbackToMailbox ? fallbackUserId : null);
  if (!mailbox && lookFor) {
    try {
      const { data } = await admin.from("ms_mail_accounts").select("*").eq("user_id", lookFor).maybeSingle();
      mailbox = data ?? null;
      if (mailbox) {
        persistToken = (token) =>
          admin.from("ms_mail_accounts")
            .update({ refresh_token: token, updated_at: new Date().toISOString() })
            .eq("user_id", lookFor);
      }
    } catch (err) {
      console.warn("mailbox lookup failed, falling back:", err?.message ?? err);
    }
  }

  /* ASKING FOR A PARTICULAR FROM ADDRESS RULES OUT THE MAILBOX PATH.
     Graph sends as the mailbox it authenticated with and cannot be told to
     say anything else, so honouring `from` there is not possible — and
     quietly sending from the mailbox instead would put a salesperson's own
     name on mail the company decided should come from no-reply, which is
     the opposite of what was asked for and unsendable once it has gone.
     Same rule as a named mailbox above: a constraint, not a preference. */
  /* ── WHEN THE NAMED FROM HAS NOWHERE TO GO ────────────────────────
     Asking for a From commits the send to Resend, and if Resend is not
     configured there is no transport left: the message fails.

     For a message a PERSON is watching, failing is right — they chose the
     From and can be told why it did not go. For a SCHEDULED one it is not.
     Follow-ups run at half past nine with nobody looking, and "the From
     address the company picked is not deliverable" is not a reason to
     stop chasing a live deal. The quotation is worth more than the
     letterhead on the chaser.

     So a scheduled caller may pass fallbackToMailbox, and only then: with
     no Resend key and a connected mailbox to hand, the message goes from
     the agent instead of not going. It is reported, not swallowed — the
     caller gets `fellBack` and the reason, and logs it. */
  const canResend = !!process.env.RESEND_API_KEY;
  const canMailbox = !!(mailbox?.refresh_token && process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET);

  if (!from && canMailbox) {
    return sendViaMicrosoft({ mailbox, persistToken, to, cc, subject, message, html, replyTo, attachment, extras });
  }
  const borrow = async (why) => {
    const sent = await sendViaMicrosoft({ mailbox, persistToken, to, cc, subject, message, html, replyTo, attachment, extras });
    return sent.ok ? { ...sent, fellBack: `sent from the agent's own mailbox instead: ${why}` } : sent;
  };

  /* No key at all — nothing to try, so borrow straight away. */
  if (from && !canResend && fallbackToMailbox && canMailbox) {
    return borrow(`${from} needs RESEND_API_KEY, which is not set`);
  }

  const sent = await sendViaResend({ to, cc, subject, message, html, replyTo, attachment, extras, from });

  /* A KEY THAT IS SET IS NOT A KEY THAT WORKS. The first cut of this
     fallback only covered a MISSING key, and the outage it was written
     for was a key that was present and dead: Resend answered 401 to all
     fourteen follow-ups that morning and the fallback never fired,
     because `process.env.RESEND_API_KEY` was perfectly well set.
     401 and 403 mean the transport will not carry anything from us at
     all, whoever it is addressed to, so retrying later cannot help and
     the agent's mailbox is the only way the chaser leaves. Any other
     refusal is about THIS message and must not be re-sent from somewhere
     else. */
  if (!sent.ok && fallbackToMailbox && canMailbox && (sent.status === 401 || sent.status === 403)) {
    return borrow(`the email provider refused our credentials (${sent.status})`);
  }

  /* ── SAY THE NEXT STEP, NOT THE DIAGNOSIS ─────────────────────────
     A salesperson who presses Send and reads "the email provider refused
     that message. API key is invalid" has been told something true and
     nothing they can act on — and the thing they can act on is sitting
     right there: with their own mailbox connected, this send would never
     have reached the shared provider at all (see the first branch of
     this function). Both halves are named, because an admin reading it
     over their shoulder needs the other one.

     Only when there is no mailbox to use. With one connected and a
     refusal anyway, the message really is about this message. */
  if (!sent.ok && !canMailbox && (sent.status === 401 || sent.status === 403)) {
    return {
      ...sent,
      error:
        "This could not be sent. Your own mailbox is not connected, so it went to the company's "
        + "email provider, which refused our credentials. Connect your mailbox in "
        + "Settings → Integrations and it will send from your own address — or ask an admin to "
        + "renew the provider's API key.",
    };
  }
  return sent;
}

/**
 * What Graph's refusal means, for either way of posting a message.
 *
 * Shared because the JSON route and the MIME route fail identically and
 * the throttling rule below is the part that must not be duplicated: a
 * copy of it would be the copy that quietly stopped being updated.
 */
function graphFailure(resp, errBody) {
  const code = String(errBody?.error?.code ?? "");
  const detail = String(errBody?.error?.message ?? "");
  console.error("graph sendMail refused:", resp.status, code);

  /* ── THROTTLED IS NOT REFUSED, AND THE DIFFERENCE IS THE WHOLE POINT.
     Microsoft limits how many BYTES an app may upload for one mailbox in
     a short window — "IncomingBytes", reported as about 150 MB per five
     minutes. A mailshot carrying a two-megabyte profile reaches that in
     roughly fifty messages, and every message after it comes back with
     the same error.

     Read as a refusal, that produced a screen of identical failures, the
     word "failed" against thirty real customers, and no hint that the
     answer was to wait. Nothing was wrong with those addresses and
     nothing was rejected by anybody: the message was never handed over,
     so it is retryable in the strict sense — trying again cannot deliver
     it twice.

     `throttled` tells a caller sending a list to STOP rather than spend
     the rest of the batch collecting the same error. */
  const throttled = resp.status === 429
    || code === "ApplicationThrottled"
    || /over its .*limit|too many requests/i.test(detail);

  if (throttled) {
    const header = Number(resp.headers?.get?.("Retry-After"));
    const retryAfterSeconds = Number.isFinite(header) && header > 0 ? header : 300;
    return {
      ok: false,
      retryable: true,
      throttled: true,
      retryAfterSeconds,
      error: "Microsoft is limiting how much this mailbox can send at once — "
        + `not a problem with the address. Nothing was sent to them. Try again in about ${Math.ceil(retryAfterSeconds / 60)} minute`
        + `${Math.ceil(retryAfterSeconds / 60) === 1 ? "" : "s"}.`,
    };
  }

  return {
    ok: false,
    error: "Microsoft 365 refused to send that message. " +
      (detail ? "It said: " + detail.slice(0, 300) : "Check the mailbox is still active."),
  };
}

async function sendViaMicrosoft({ mailbox, persistToken, to, cc, subject, message, html, replyTo, attachment, extras = [] }) {
  const tenant = process.env.MS_TENANT_ID || "common";
  try {
    const tokenResp = await fetch("https://login.microsoftonline.com/" + encodeURIComponent(tenant) + "/oauth2/v2.0/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.MS_CLIENT_ID,
        client_secret: process.env.MS_CLIENT_SECRET,
        refresh_token: mailbox.refresh_token,
        grant_type: "refresh_token",
        scope: SEND_SCOPES,
      }).toString(),
    });
    const tok = await tokenResp.json().catch(() => ({}));

    if (!tokenResp.ok || !tok.access_token) {
      /* Microsoft's own reason, not a guess at it. "Reconnect it" is right
         for a stale grant and a dead end for an expired client secret, and
         this path cannot tell which without reading what came back. */
      const why = refreshFailure(tok, { email: mailbox.ms_email, shared: !!mailbox.shared });
      console.error("ms refresh failed:", tokenResp.status, why.code ?? tok?.error);
      return { ok: false, error: why.error, reconnect: why.reconnect, code: why.code };
    }

    /* Microsoft ROTATES refresh tokens. Store the new one or the next send
       fails with an expired-token error that looks like a broken setup.
       Which row it belongs to was decided by the caller — see sendMail. */
    if (tok.refresh_token && tok.refresh_token !== mailbox.refresh_token && persistToken) {
      const { error } = await persistToken(tok.refresh_token);
      if (error) console.error("could not store rotated refresh token:", error.message);
    }

    const files = [attachment, ...extras].filter((a) => a?.base64 && a?.name);

    /* ── BOTH VERSIONS, WHICH MEANS MIME ─────────────────────────────
       Graph's JSON message carries ONE body with ONE contentType, so
       there is nowhere in that shape for a plain-text alternative to
       go. Microsoft's reference gives MIME as the other way to post a
       message, and that is how a message offers both.

       The plain text is not a fallback nobody reads: a client set to
       plain text shows it, a screen reader reads it, and a filter
       scores a message carrying only HTML worse. We already build it
       and already send it to this server; before this it was dropped
       on the floor whenever there was a designed version.

       Only when there IS both. A plain note still goes as JSON, which
       is simpler and avoids encoding its attachments twice. */
    if (html && String(message ?? "").trim()) {
      const mime = buildMimeMessage({
        to, cc, subject, text: message, html,
        replyTo: replyTo && replyTo !== mailbox.ms_email ? replyTo : "",
        files,
      });
      const sendMime = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
        method: "POST",
        headers: { "Content-Type": "text/plain", Authorization: "Bearer " + tok.access_token },
        body: Buffer.from(mime, "utf8").toString("base64"),
      });
      if (sendMime.status === 202 || sendMime.ok) {
        return { ok: true, via: "microsoft", from: mailbox.ms_email };
      }
      const mimeErr = await sendMime.json().catch(() => ({}));
      return graphFailure(sendMime, mimeErr);
    }

    const graphMessage = {
      subject,
      body: html ? { contentType: "HTML", content: html } : { contentType: "Text", content: message },
      toRecipients: [{ emailAddress: { address: to } }],
    };
    if (cc.length) graphMessage.ccRecipients = cc.map((a) => ({ emailAddress: { address: a } }));
    /* Sending from their own mailbox already puts their address on it, so a
       Reply-To only earns its place when it points somewhere else. */
    if (replyTo && replyTo !== mailbox.ms_email) {
      graphMessage.replyTo = [{ emailAddress: { address: replyTo } }];
    }
    if (files.length) {
      graphMessage.attachments = files.map((a) => ({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: a.name,
        contentType: a.mime || "application/pdf",
        contentBytes: a.base64,
      }));
    }

    const sendResp = await fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok.access_token },
      body: JSON.stringify({ message: graphMessage, saveToSentItems: true }),
    });

    if (sendResp.status === 202 || sendResp.ok) {
      return { ok: true, via: "microsoft", from: mailbox.ms_email };
    }

    const errBody = await sendResp.json().catch(() => ({}));
    return graphFailure(sendResp, errBody);
  } catch (err) {
    /* Retryable: the message was never handed over, so trying again later
       cannot deliver it twice. */
    return { ok: false, retryable: true, error: "Could not reach Microsoft 365. " + (err?.message ?? "") };
  }
}

async function sendViaResend({ to, cc, subject, message, html, replyTo, attachment, extras = [], from = "" }) {
  const apiKey = process.env.RESEND_API_KEY;
  /* The caller's address when it asked for one — a renewal reminder the
     company wants sent from no-reply — otherwise the company's own. Both
     have to be on a domain Resend has verified; an unverified one is
     refused by Resend rather than delivered from somewhere unexpected. */
  const fromAddress = String(from).trim() || process.env.EMAIL_FROM || "sales@techzoidtechnologies.com";

  if (!apiKey) {
    return {
      ok: false,
      error: "Email isn't connected yet. Either connect your own Microsoft 365 mailbox in Settings → Integrations, or ask an admin to add RESEND_API_KEY in Azure.",
    };
  }

  try {
    const payload = {
      from: "TechZoid Technologies <" + fromAddress + ">",
      to: [to],
      subject,
      /* Both versions, so the recipient's client picks. Sending HTML alone
         scores worse with spam filters and leaves nothing for a client that
         refuses to render it. */
      text: message,
    };
    if (html) payload.html = html;
    if (cc.length) payload.cc = cc;
    /* This one matters most on this path: the message goes out from the
       shared company address, so without it a customer's reply never reaches
       the salesperson who actually quoted them. */
    if (replyTo) payload.reply_to = replyTo;
    const files = [attachment, ...extras].filter((a) => a?.base64 && a?.name);
    if (files.length) payload.attachments = files.map((a) => ({ filename: a.name, content: a.base64 }));

    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
      body: JSON.stringify(payload),
    });
    const result = await resp.json().catch(() => ({}));

    if (!resp.ok) {
      console.error("resend refused:", resp.status, result?.name);
      return {
        ok: false,
        /* THE STATUS, not just a sentence. 401 and 403 mean the transport
           itself will not carry anything from us — a dead key, a domain
           that was never verified — which is a different thing from this
           particular message being wrong, and the scheduled senders fall
           back on one and not the other. */
        status: resp.status,
        error: "The email provider refused that message. " + String(result?.message ?? "").slice(0, 300),
      };
    }
    return { ok: true, via: "resend" };
  } catch (err) {
    return { ok: false, retryable: true, error: "Could not reach the email provider. " + (err?.message ?? "") };
  }
}
