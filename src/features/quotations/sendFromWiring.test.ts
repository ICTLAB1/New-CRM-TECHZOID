import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The quotation's From picker is wired to the fields the send actually
 * reads.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * `EmailDialog` lives in a file that needs an API, a catalog, a price book
 * and a document before it will mount, and the thing worth protecting is
 * four lines of wiring. Reading the source costs nothing and fails for the
 * right reason.
 *
 * ── THE FAILURES IT IS FOR ───────────────────────────────────────────
 *
 * Each of these compiles, renders a working-looking picker, and is wrong in
 * a way nobody sees until a customer replies to the wrong place:
 *
 *   · the select changes state that the send never reads, so every
 *     quotation goes from the sender's own mailbox whatever was picked;
 *   · the send passes the sender's address as Reply-To regardless, so
 *     "replies go to accounts@" silently means "replies go to me";
 *   · the armed follow-ups keep the old Reply-To, so the chaser invites
 *     replies somewhere else than the message it is chasing.
 *
 * What the picker is ALLOWED to do is not decided here. The server asks
 * may_send_from (supabase/073) and refuses anything else — see
 * netlify/lib/emailSendEndpoint.test.mjs.
 */

const SOURCE = readFileSync(join(import.meta.dirname, "DocumentActions.tsx"), "utf8");

describe("the Send-from picker", () => {
  it("SENDS THE CHOSEN MAILBOX, not nothing", () => {
    expect(SOURCE, "the send does not pass fromAccountId")
      .toMatch(/fromAccountId:\s*fromAccountId \|\| null/);
  });

  it("SENDS THE CHOSEN REPLY ADDRESS, not the sender's regardless", () => {
    /* `replyTo: sender.email` was what this did before there was a choice.
       Left in place it makes the second select decorative. */
    expect(SOURCE).toMatch(/replyTo:\s*effectiveReply \|\| undefined,\s*\n\s*fromAccountId/);
  });

  it("ARMS FOLLOW-UPS WITH THE SAME REPLY ADDRESS the quotation went with", () => {
    /* Otherwise one conversation lands in two inboxes. */
    expect(SOURCE).toMatch(/to, cc, replyTo: effectiveReply \|\| undefined,/);
  });

  it("NEVER SENDS AN ADDRESS AS THE MAILBOX", () => {
    /* The server takes an id and refuses anything else. A dialog that
       posted an address would fail every send with a 400, which is safe
       but useless. */
    expect(SOURCE).not.toMatch(/fromAccountId:\s*\w*\.?email/);
  });
});

describe("what the picker shows", () => {
  it("DOES NOT ASK A QUESTION WITH ONE ANSWER", () => {
    /* Most people have one mailbox. The block is hidden when the list is
       empty rather than rendering a select with a single option. */
    expect(SOURCE).toMatch(/mailboxes\.length > 0 \?/);
  });

  it("DEFAULTS TO THE SENDER'S OWN MAILBOX", () => {
    /* What every quotation did before this existed. Changing where a
       customer sees a quotation come from should be a decision, not what
       happens when nobody looks at the dialog. */
    expect(SOURCE).toMatch(/useState\(""\);[\s\S]{0,400}?replyChoice/);
    expect(SOURCE).toMatch(/<option value="">My own mailbox<\/option>/);
  });

  it("ONLY OFFERS THE MAILBOX AS A REPLY ADDRESS once one is chosen", () => {
    /* Until then it has no referent, and an option that silently does
       nothing is worse than one that is absent. */
    expect(SOURCE).toMatch(/chosenMailbox \? <option value="mailbox">/);
  });

  it("FALLS BACK WHEN THE MAILBOX IS DESELECTED", () => {
    /* Pick a mailbox, choose it for replies, then go back to your own:
       "reply to the mailbox" no longer refers to anything, and the send
       must not keep claiming it. */
    expect(SOURCE).toMatch(/replyChoice === "mailbox" && chosenMailbox \? chosenMailbox\.email : \(sender\.email \|\| ""\)/);
  });

  it("LETS A QUOTATION STILL BE SENT when the mailbox list cannot be read", () => {
    /* A picker that cannot be filled is not an error on a quotation
       somebody is trying to send: the list goes empty and nothing is
       thrown. */
    expect(SOURCE).toMatch(/\.catch\(\(\) => \{ if \(live\) \{ setMailboxes\(\[\]\);/);
  });

  it("FORGETS THE BRANCH ONCE SOMEBODY PICKS A MAILBOX THEMSELVES", () => {
    /* A refused send explains a From the RULE chose, because the person
       never picked it. Once they have picked one, repeating that
       explanation reads as the CRM second-guessing a choice they made. */
    expect(SOURCE).toMatch(/setFromAccountId\(e\.target\.value\); setBranchChose\(false\);/);
  });

  it("AND SAYS THE ANSWER CAME BACK EVEN WHEN IT FAILED", () => {
    /* The branch rule waits for the mailbox list before deciding which
       arm of the company a document leaves from. A failure that never
       marked itself settled would leave it waiting forever, so the
       catch has to report it as answered too. */
    expect(SOURCE).toMatch(/\.catch\(\(\) => \{ if \(live\) \{ setMailboxes\(\[\]\); setMailboxesLoaded\(true\); \} \}\)/);
  });
});
