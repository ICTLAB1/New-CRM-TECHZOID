import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Pressing Send twice must not write to the same person twice.
 *
 * ── WHAT WENT WRONG ──────────────────────────────────────────────────
 *
 * A New Year greeting to 279 customers stopped at 84, on a malformed
 * address in the fifteenth piece of six. Pressing "Send to 279 people"
 * again started from one: the 84 who already had it were written to a
 * second time, and there was nothing on the screen to say they would be.
 *
 * Two separate faults, fixed in two places:
 *
 *   the server  refused the whole request on one bad address, which is
 *               what stopped the run — see profileSendEndpoint.test.mjs
 *   the screen  had no memory of who had already had this message
 *
 * This file is the second. ProfileMailerScreen is never mounted in tests
 * (see the note in newYearWiring.test.ts), so these read the source and
 * assert on what it says — and comments are stripped first, or a test
 * passes on a sentence in a comment that describes the very bug.
 */

const SCREEN = "src/features/profile/ProfileMailerScreen.tsx";
const DATA = "src/data/companyProfile.ts";

const sourceOf = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const screen = sourceOf(SCREEN);
const data = sourceOf(DATA);

describe("remembering who already had this one", () => {
  it("reads the subject out of the log, not just the address", () => {
    /* WITHOUT THE SUBJECT THE SKIP IS WRONG IN THE OTHER DIRECTION:
       somebody sent a company profile in November would never get the
       New Year greeting in January, because both land in this table. */
    expect(data).toMatch(/select\(\s*["']email, customer_id, created_at, status, subject["']/);
  });

  it("matches a recipient on address AND subject together", () => {
    expect(screen).toMatch(/alreadyHadThis/);
    expect(screen).toMatch(/\$\{r\.email\}\|\$\{r\.subject\}/);
    expect(screen).toMatch(/\$\{m\.email\}\|\$\{m\.subject\}/);
  });

  it("counts only the sends that actually went", () => {
    /* A failed attempt is not a reason to skip somebody. */
    expect(screen).toMatch(/recent\s*\.filter\(\(r\) => r\.status === "sent"\)/);
    /* And the date comes with it, or the chip has nothing to show. */
    expect(screen).toMatch(/at: r\.at/);
  });
});

describe("what Send actually writes to", () => {
  it("sends `toSend`, not every chosen recipient", () => {
    expect(screen).toMatch(/messages:\s*toSend/);
    /* The old call passed the whole list. If this ever comes back, the
       279 are written to again. */
    expect(screen).not.toMatch(/runPacedSend\(\{\s*messages,/);
  });

  it("builds toSend by dropping the ones who already had it", () => {
    expect(screen).toMatch(/toSend[\s\S]{0,200}messages\.filter\(\(m\) => !alreadyHadThis\.has\(m\.email\)\)/);
  });

  it("counts progress against what is being sent", () => {
    expect(screen).toMatch(/setProgress\(\{ done: 0, total: toSend\.length \}\)/);
  });

  it("does nothing at all when everybody has had it", () => {
    expect(screen).toMatch(/if \(!toSend\.length\) return;/);
  });
});

describe("saying so, rather than skipping quietly", () => {
  it("puts the real number on the button", () => {
    /* `recipients.length` there was a promise the send did not keep. */
    expect(screen).toMatch(/Send to \$\{toSend\.length\}/);
    expect(screen).not.toMatch(/Send to \$\{recipients\.length\}/);
  });

  it("names how many are being skipped, and why", () => {
    expect(screen).toMatch(/alreadyHadThis\.size \? \(/);
    expect(screen).toMatch(/already had this one/);
    expect(screen).toMatch(/will be skipped/);
  });

  it("disables Send when there is nobody left to send to", () => {
    expect(screen).toMatch(/!!recipients\.length && !toSend\.length/);
    expect(screen).toMatch(/Everybody chosen has had this one/);
  });
});

describe("the second press, without a page reload", () => {
  it("remembers this run's successes straight away", () => {
    /* The server has written them to profile_sends, but this screen only
       reads that table when it opens. Pressing Send again right after a
       run that stopped is exactly the case being fixed. */
    expect(screen).toMatch(/setSentLog\(\(prev\) => \[\.\.\.prev, \.\.\.went\]\)/);
  });

  it("remembers only the ones that went", () => {
    expect(screen).toMatch(/collected\.filter\(\(r\) => r\.ok\)/);
  });
});

describe("picking out the ones still waiting", () => {
  /* The count notice says how many already had it. That is not enough to
     finish a run that stopped: you also have to be able to select them.
     Still waiting + Choose all shown is those two clicks. */

  it("offers the three choices, by what they mean and not by a status word", () => {
    expect(screen).toMatch(/<option value="all">Everyone<\/option>/);
    expect(screen).toMatch(/<option value="waiting">Still waiting for this one<\/option>/);
    expect(screen).toMatch(/<option value="had">Already had this one<\/option>/);
  });

  it("filters the table by it", () => {
    expect(screen).toMatch(/shows === "had" \? hadThisOne\.has\(email\) : !hadThisOne\.has\(email\)/);
  });

  it("re-runs the list when the filter changes", () => {
    /* Left out of the dependencies, the table keeps the previous answer
       and the filter appears to do nothing. */
    expect(screen).toMatch(/\[customers, query, chosen, shows, hadThisOne\]/);
  });

  it("leaves out a customer with no address, under either heading", () => {
    /* They have not had it and cannot be sent it. Listing them under
       "Still waiting" puts rows in front of Choose all shown that it
       then skips, and the button's count stops matching the table. */
    expect(screen).toMatch(/if \(!email\) return false;/);
  });

  it("asks the question per row, about THIS message", () => {
    expect(screen).toMatch(/hadThisOne/);
    expect(screen).toMatch(/byKey\.get\(`\$\{r\.email\}\|\$\{fill\(subject, r\.values\)\.text\}`\)/);
  });

  it("does no work at all before anything has been sent", () => {
    expect(screen).toMatch(/if \(!sentLog\.length \|\| !customers\.length\) return had;/);
  });

  it("fills only the subject per row, never the body", () => {
    /* messagesFor builds the HTML too. Running it for every row in the
       table on each keystroke is a different feature with the same
       answer. */
    expect(screen).not.toMatch(/messagesFor\(draft, recipientsFromCustomers\(customers/);
  });
});

describe("what the row's chip claims", () => {
  it("says sent only when they had THIS one", () => {
    /* On the address alone every row still read "sent" after a New Year
       run, even with the subject switched back to the company profile. */
    expect(screen).toMatch(/const had = email \? hadThisOne\.get\(email\) \?\? null : null;/);
  });

  it("still says so when they had a different message from here", () => {
    expect(screen).toMatch(/hadOther/);
    expect(screen).toMatch(/had another \{when\(hadOther\)\}/);
  });

  it("does not show both chips for one row", () => {
    expect(screen).toMatch(/const hadOther = !had && email \? alreadySent\.get\(email\) : null;/);
  });
});
