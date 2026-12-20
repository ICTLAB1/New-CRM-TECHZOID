import { isSaas } from "../../api/lib/saas/context.mjs";
/**
 * Which address a renewal reminder goes out from, and where a reply lands.
 *
 * ── THE THREE WAYS A COMPANY CAN SEND THESE ──────────────────────────
 *
 * 1. FROM THE ACCOUNT OWNER'S OWN MAILBOX. The default, and what a
 *    customer expects: the reminder arrives from the person they already
 *    deal with, and it sits in that person's Sent Items.
 *
 * 2. FROM ONE SHARED MAILBOX, when `sendFromUserId` names somebody. Every
 *    renewal comes from the same place however many salespeople there are.
 *
 * 3. FROM A NO-REPLY ADDRESS, WITH REPLIES GOING TO THE AGENT. What this
 *    file adds. The reminder is automatic — nobody typed it, and at 60 and
 *    30 days nobody is waiting by the mailbox — so the company would rather
 *    it looked like what it is. The reply still has to reach a person, so
 *    Reply-To carries the account owner's address.
 *
 * ── WHY REPLY-TO IS NOT OPTIONAL HERE ────────────────────────────────
 *
 * The email asks the customer, in as many words, to reply: "reply to this
 * email and we will send a quotation for your approval." A no-reply From
 * with no Reply-To turns that sentence into a lie and the reminder into a
 * dead end — the customer answers, it bounces or vanishes, and the renewal
 * is lost in the one case where they said yes.
 *
 * So when this is on and the owner has no address on file, the no-reply is
 * NOT used: the send falls back to the ordinary mailbox path rather than
 * going out with nowhere to answer. Worse branding is recoverable; an
 * unanswerable reminder is not.
 *
 * ── A NO-REPLY ADDRESS CANNOT COME FROM A MAILBOX ────────────────────
 *
 * Microsoft Graph sends as the mailbox it authenticated with and cannot be
 * told to say anything else, so this path goes through the company
 * transport. That is also why `userId` is dropped rather than kept "just in
 * case": leaving it set would have the mailbox win and the company's
 * decision silently ignored.
 */

const clean = (v) => String(v ?? "").trim();

/** The address a reminder goes out from when nothing else is configured. */
export const DEFAULT_NO_REPLY = "no-reply@techzoidtechnologies.com";

/**
 * How to address one renewal reminder.
 *
 * @param settings   the company settings row's data
 * @param ownerId    whose account the subscription is
 * @param ownerEmail that person's address, or "" if they have none
 * @returns the fields to hand to sendMail: `userId`, `from`, `replyTo`
 */
export function renewalSender({ settings = {}, ownerId = null, ownerEmail = "" } = {}) {
  const renewals = settings.renewals ?? {};
  const owner = clean(ownerEmail);

  /* The company's own fallback, for the ordinary paths. Not used on the
     no-reply path, where a reply must reach a person rather than a
     mailbox nobody is asked to watch. */
  const companyReplyTo = clean(settings.replyTo);

  if (renewals.fromNoReply === true && owner) {
    return {
      /* Dropped on purpose — see the note above. */
      userId: null,
      from: clean(renewals.noReplyAddress) || (isSaas() ? clean(process.env.EMAIL_FROM) : DEFAULT_NO_REPLY),
      replyTo: owner,
    };
  }

  return {
    userId: clean(renewals.sendFromUserId) || ownerId || null,
    from: "",
    replyTo: companyReplyTo,
  };
}
