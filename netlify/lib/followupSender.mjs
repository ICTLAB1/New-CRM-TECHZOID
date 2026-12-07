/**
 * Which address an armed follow-up goes out from, and who is copied.
 *
 * ── WHY A FOLLOW-UP IS NOT A QUOTATION ───────────────────────────────
 *
 * The quotation was written and sent by a person. The follow-ups behind it
 * are sent by a scheduler at four in the morning, days later, to a customer
 * who has not replied. The company would rather those looked like what they
 * are — so the From can be the no-reply address, exactly as the renewal
 * reminders already can.
 *
 * ── REPLY-TO IS THE WHOLE POINT, AGAIN ───────────────────────────────
 *
 * A follow-up's only job is to get an answer. A no-reply From with nothing
 * in Reply-To is a message that asks a question and then hangs up: the
 * customer answers, it bounces, and the one deal that was still alive is
 * lost silently.
 *
 * So, as in renewalSender.mjs, the no-reply path is used ONLY when the
 * account owner has an address to send the reply to. With no owner address
 * it falls back to the ordinary mailbox send rather than going out
 * unanswerable. Worse branding is recoverable; an unanswerable follow-up
 * is not.
 *
 * ── WHO IS COPIED, AND WHY VISIBLY ───────────────────────────────────
 *
 * The agent and the admin, on Cc. Note what that means and that it was
 * asked for deliberately: Cc is visible, so the customer sees both
 * addresses and a Reply-all reaches them. That is the right shape when the
 * point is to show the customer their salesperson and a manager are both
 * across it, and the wrong shape for a quiet internal copy — which would be
 * Bcc. renewalCc.mjs says the same thing from the other side: the customer
 * contact list there is no place for an internal mailbox.
 */

import { EMAIL_RE } from "./validate.mjs";
import { DEFAULT_NO_REPLY } from "./renewalSender.mjs";
import { MAX_CC } from "./renewalCc.mjs";

const clean = (v) => String(v ?? "").trim();
const SEPARATORS = /[,;\s]+/;

/** Where the follow-up switches live in the company's settings row. */
export const KEY = "followups";

/**
 * How to address one follow-up.
 *
 * @param settings   the company settings row's data
 * @param ownerId    whose document this is
 * @param ownerEmail that person's address, or "" if they have none
 * @returns the fields to hand to sendMail: `userId`, `from`, `replyTo`
 */
export function followupSender({ settings = {}, ownerId = null, ownerEmail = "" } = {}) {
  const block = settings?.[KEY] ?? {};
  const owner = clean(ownerEmail);

  if (block.fromNoReply === true && owner) {
    return {
      /* Dropped on purpose. Microsoft Graph sends as the mailbox it
         authenticated with and cannot be told to say anything else, so a
         no-reply From has to go through the company transport. Leaving
         `userId` set would have the mailbox win and the company's choice be
         silently ignored — the same trap renewalSender.mjs documents. */
      userId: null,
      /* One address to configure. A company that set a no-reply for its
         renewal reminders does not have to set it again here, but can. */
      from: clean(block.noReplyAddress)
        || clean(settings?.renewals?.noReplyAddress)
        || DEFAULT_NO_REPLY,
      replyTo: owner,
    };
  }

  return { userId: ownerId || null, from: "", replyTo: clean(settings.replyTo) };
}

/**
 * The Cc list for one follow-up: whoever the salesperson put on the
 * document, plus the agent and the admin.
 *
 * @param settings   the company settings row's data
 * @param ownerEmail the agent's address
 * @param existing   the Cc already queued on the follow-up row
 * @param to         the recipient, so nobody is both To and Cc
 */
export function followupCc({ settings = {}, ownerEmail = "", existing = [], to = "" } = {}) {
  const block = settings?.[KEY] ?? {};

  /* THE ADMIN DEFAULTS TO THE COMPANY'S OWN ADDRESS, which is already in
     Settings and is not a guess. A company that wants somebody specific
     puts them in `ccAdmin`; one that wants nobody sets it to "". Inventing
     an address here was the other option and it is not an option: a made-up
     recipient on customer mail is worse than none. */
  const admin = block.ccAdmin === undefined
    ? clean(settings?.company?.email)
    : clean(block.ccAdmin);

  const agent = block.ccAgent === false ? "" : clean(ownerEmail);

  const seen = new Set();
  const skip = clean(to).toLowerCase();
  if (skip) seen.add(skip);

  const out = [];
  /* The document's own Cc first: those are people somebody chose for this
     specific deal, and they are the ones the MAX_CC cap must not cut off in
     favour of two addresses that are on every message anyway. */
  for (const candidate of [...toList(existing), agent, admin]) {
    const address = clean(candidate).replace(/^<|>$/g, "");
    if (!EMAIL_RE.test(address)) continue;
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(address);
    if (out.length >= MAX_CC) break;
  }
  return out;
}

/** However the Cc arrived — an array from the row, or text somebody typed. */
function toList(value) {
  if (Array.isArray(value)) return value;
  return String(value ?? "").split(SEPARATORS);
}
