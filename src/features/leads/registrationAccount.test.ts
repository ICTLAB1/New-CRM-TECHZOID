import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * What the registration form says about the account it opens, and about
 * why it will not send.
 *
 * A SOURCE-READING TEST, not a render. PublicLeadForm reaches the network
 * on mount for its branding and is never mounted in this suite; this file
 * is a .test.ts rather than a .test.tsx for the same reason the others
 * are — under jsdom, readFileSync(new URL(..., import.meta.url)) throws
 * "The URL must be of scheme file".
 */

const bare = (path: string): string =>
  readFileSync(new URL(path, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "");

const form = bare("./PublicLeadForm.tsx");

describe("the account handed over when the form is sent", () => {
  it("reads the link out of the server's reply", () => {
    expect(form).toContain("data.accountUrl");
    expect(form).toContain("data.accountDays");
  });

  it("shows the link, and a way to open it", () => {
    expect(form).toContain("Your account is open");
    expect(form).toContain("Open my account");
    expect(form).toContain("Copy");
  });

  it("shows nothing at all when no account was opened", () => {
    /* The server answers with an empty accountUrl when the token could
       not be issued. An empty box with a Copy button beside it is worse
       than the plain thank-you the form gave before. */
    expect(form).toContain("account.url ?");
  });

  it("says how long the link lasts", () => {
    expect(form).toContain("Good for");
    expect(form).toContain("account.days");
  });

  it("does not promise an email it never sends", () => {
    /* submit-lead sends no mail. The quotation arrives by email later;
       the account link is on that screen and nowhere else. */
    expect(form).not.toContain("also emailed");
    expect(form).not.toContain("emailed you this link");
  });

  it("no longer promises there is no account", () => {
    /* The intro card used to read "No account, nothing to sign in to".
       Sending the form opens one, so the promise had to go with the
       behaviour. */
    expect(form).not.toContain("No account, nothing to sign in to");
    expect(form).toContain("no password to remember");
  });
});

describe("why the send button will not go", () => {
  it("names what is still missing instead of dying silently", () => {
    expect(form).toContain("Still needed:");
    expect(form).toContain("your billing address");
    expect(form).toContain("your PIN code");
  });

  it("asks for a post code, not a PIN code, outside India", () => {
    expect(form).toContain('isIndia ? "your PIN code" : "your post code"');
  });

  it("holds the send for a tax number that is wrong, not only a GSTIN", () => {
    /* taxIdBad was computed and shown under the field but left out of
       the send guard, so a customer abroad could send a malformed TRN
       and meet a server refusal instead of the message already on
       screen. Both numbers block the send now. */
    expect(form).toContain("if (gstinBad)");
    expect(form).toContain("if (taxIdBad)");
  });

  it("works the reason out in one place and reads it in the other", () => {
    /* The button's disabled= used to restate the same seven conditions.
       Two copies of one rule drift. */
    expect(form).toContain("disabled={sending || !!blocking}");
  });

  it("recomputes the reason when the tax number or the country changes", () => {
    expect(form).toContain("[form, shipElsewhere, gstinBad, taxIdBad, taxLabel, isIndia]");
  });
});
