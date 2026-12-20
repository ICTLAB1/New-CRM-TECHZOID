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
 * ── A SHARED MAILBOX, NOT A NO-REPLY ─────────────────────────────────
 *
 * This was first built around renewalSender.mjs's no-reply rule, which
 * refuses to send unless the agent has an address for Reply-To: a no-reply
 * From with nothing to answer asks a question and then hangs up, and the
 * one deal that was still alive is lost silently.
 *
 * `sales@` is not that. It is a mailbox somebody reads, so a reply that
 * lands there reaches a person whatever is in Reply-To, and the guard that
 * made sense for a no-reply would here mean refusing to use the company's
 * own address because one salesperson has no email on file.
 *
 * Reply-To still carries the agent when there is one, because they own the
 * quotation — and they are on the Cc either way, so a Reply-all finds both.
 *
 * ── TWO WAYS TO SEND FROM ONE ADDRESS, AND ONE OF THEM IS BETTER ─────
 *
 * CONNECTED SHARED MAILBOX (`sendFromAccountId`). sales@ is connected to
 * the CRM in Settings → Integrations, and the send goes through Microsoft
 * as that mailbox. The From really is sales@, a copy lands in the shared
 * mailbox's own Sent Items, a reply goes where a reply should, and no
 * third-party service is involved at all. This is what a company already
 * running Microsoft 365 should use, and it is what the Payment Tracker
 * has done all along via the same `email_accounts` row.
 *
 * A TYPED ADDRESS (`fromAddress`). Naming a From as a plain string rules
 * out Microsoft entirely — Graph sends as the mailbox it authenticated
 * with and cannot be told to say anything else — so the message has to go
 * through the fallback provider instead. It works, but it needs that
 * provider configured and working, and nothing lands in anyone's Sent
 * Items. Kept for a company with no Microsoft mailbox to connect.
 *
 * The mailbox wins when both are set.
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
import { MAX_CC } from "./renewalCc.mjs";
import { isSaas } from "../../api/lib/saas/context.mjs";

const clean = (v) => String(v ?? "").trim();
const SEPARATORS = /[,;\s]+/;

/** Where the follow-up switches live in the company's settings row. */
export const KEY = "followups";

/**
 * Where follow-ups go out from unless the company says otherwise.
 *
 * The same address sendViaResend already falls back to, so it is the house
 * From this transport is set up for rather than a new one to verify.
 * Setting `fromAddress` to "" sends from each agent's own mailbox instead,
 * which is what happened before any of this existed.
 */
export const DEFAULT_FROM = "sales@techzoidtechnologies.com";

/**
 * How to address one follow-up.
 *
 * @param settings   the company settings row's data
 * @param ownerId    whose document this is
 * @param ownerEmail that person's address, or "" if they have none
 * @returns the fields to hand to sendMail: `accountId`, `userId`, `from`, `replyTo`
 */
export function followupSender({ settings = {}, ownerId = null, ownerEmail = "" } = {}) {
  const block = settings?.[KEY] ?? {};
  const owner = clean(ownerEmail);

  /* THE CONNECTED MAILBOX FIRST. It gives the same single From address
     without leaving Microsoft, so it is preferred over the typed one
     whenever both are configured. `from` stays empty: sendMail reads the
     address off the mailbox itself, and setting both would commit the
     send to the provider path this is here to avoid. */
  const accountId = clean(block.sendFromAccountId);
  if (accountId) {
    return {
      accountId,
      userId: null,
      from: "",
      replyTo: owner || clean(settings.replyTo),
    };
  }

  /* Unset means the default; "" means each agent's own mailbox. The two
     have to be distinguishable, which is why this is not `|| DEFAULT_FROM`:
     a company that deliberately cleared the field would have had it handed
     straight back. */
  const configured = block.fromAddress === undefined ? (isSaas() ? "" : DEFAULT_FROM) : clean(block.fromAddress);

  /* ANYTHING THAT IS NOT AN ADDRESS FALLS BACK rather than being sent.
     The field is free text. A typo here would otherwise be a From header
     the transport refuses, which is not a worse-looking follow-up, it is
     no follow-up at all — and nothing on the row would say why. */
  if (EMAIL_RE.test(configured)) {
    return {
      accountId: null,
      /* Dropped on purpose. Graph sends as the mailbox it authenticated
         with and cannot be told to say anything else, so a named From has
         to go through the company transport. Leaving `userId` set would
         have the mailbox win and the company's choice be silently ignored
         — the same trap renewalSender.mjs documents. */
      userId: null,
      from: configured,
      /* The agent owns the quotation, so a plain Reply should reach them.
         With no address on file the reply goes to the From, which is a
         mailbox somebody reads — see the note above. */
      replyTo: owner || clean(settings.replyTo),
    };
  }

  return { accountId: null, userId: ownerId || null, from: "", replyTo: clean(settings.replyTo) };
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
