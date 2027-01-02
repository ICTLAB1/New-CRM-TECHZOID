import { fail, guard, json, readJson } from "../lib/http.mjs";
import { adminClient, signedInUser } from "../lib/auth.mjs";
import { consume, tooManyMessage } from "../lib/ratelimit.mjs";
import { str } from "../lib/validate.mjs";
import { openAccount } from "../lib/openAccount.mjs";

/**
 * A link to a customer's account, for the email that is about to go out.
 *
 * ── WHY THE EMAIL NEEDS ONE ──────────────────────────────────────────
 *
 * Asked for: "Send the quotation from a monitored corporate mailbox and
 * include a secure link instead of only an attachment."
 *
 * A message whose only way in is a two-megabyte PDF is a message that
 * gateways are suspicious of and that a customer on a phone will not
 * open. A link to a page on the company's own domain, where the same
 * document can be read, is both friendlier and a better signal — and it
 * is the difference between "we emailed you a file" and "your account has
 * the document in it".
 *
 * The attachment is NOT removed. Plenty of people want the file, their
 * accounts department certainly does, and a link that expires is no
 * substitute for a copy they hold. Both, and the customer chooses.
 *
 * ── WHY IT IS AN ENDPOINT AND NOT PART OF THE SEND ───────────────────
 *
 * The email's HTML is built in the browser, from the same template the
 * preview uses. For the link to be IN that HTML, the browser has to know
 * it before it composes — and minting a portal token needs the
 * service-role client, which the browser does not have and must never
 * have. So it asks, here.
 *
 * Reaching into the finished HTML on the way out and splicing a link in
 * was the alternative. A server that edits the body of a message it did
 * not compose is a server that will one day corrupt one.
 *
 * ── WHAT THIS DOES NOT DO ────────────────────────────────────────────
 *
 * It does not check that the caller may see the customer. It does not
 * have to: the token it issues opens only that customer's own documents,
 * and anybody signed in to this CRM can already read them on screen. What
 * it does check is that the caller is signed in at all, and how often
 * they may ask — an unthrottled token mint is a way to fill a table.
 */

export async function handler(event) {
  const bad = guard(event, "POST");
  if (bad) return bad;

  const user = await signedInUser(event);
  if (!user) return fail(event, 401, "Sign in required.");

  const body = readJson(event);
  if (!body) return fail(event, 400, "Expected a JSON body.");

  const customerId = str(body.customerId, 64);
  if (!customerId) return fail(event, 400, "Which customer is this link for?");

  const admin = adminClient();

  /* A link is a credential. Minting them in a loop is not a thing anybody
     doing their job does. */
  const rl = await consume(admin, "account-link", user.id, { limit: 60, windowSeconds: 3600 });
  if (!rl.allowed) return fail(event, 429, tooManyMessage(rl.retryAfterSeconds));

  const account = await openAccount(admin, {
    customerId,
    createdBy: user.id,
    label: str(body.label, 120) || "Sent with a document by email",
  });

  /* An empty url is not an error. openAccount answers that way when the
     public address is not configured or the insert failed, and the email
     goes out as it always did — with the attachment and no link. Failing
     here would stop a quotation over a convenience. */
  return json(event, 200, { url: account.url, days: account.days });
}
