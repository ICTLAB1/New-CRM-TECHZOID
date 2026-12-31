import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* The house convention for these: read the component's source and assert
   on what it says, because this screen is never mounted in a test. The
   comments come out first — a rule explained in a comment is not a rule
   the code follows, and matching on prose makes every one of these pass
   for the wrong reason. */
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const screen = strip(readFileSync("src/features/profile/ProfileMailerScreen.tsx", "utf8"));
const server = strip(readFileSync("netlify/functions/profile-send.mjs", "utf8"));
const api = strip(readFileSync("src/integrations/api.ts", "utf8"));

describe("choosing the mailshot", () => {
  it("offers the choice on the screen", () => {
    expect(screen).toMatch(/MAILSHOTS\.map/);
    expect(screen).toMatch(/pickMailshot/);
  });

  it("replaces both the subject and the body, not just one", () => {
    /* Half a switch leaves the New Year subject over the profile letter. */
    const fn = screen.slice(screen.indexOf("const pickMailshot"));
    const body = fn.slice(0, fn.indexOf("};") + 2);
    expect(body).toMatch(/setSubject\(/);
    expect(body).toMatch(/setBody\(/);
    expect(body).toMatch(/NEW_YEAR_SUBJECT/);
    expect(body).toMatch(/NEW_YEAR_BODY/);
  });

  it("starts on the profile, which is the one sent all year", () => {
    expect(screen).toMatch(/useState<MailshotId>\("profile"\)/);
  });

  it("recomputes the preview when the mailshot changes", () => {
    /* The preview is memoised. Left out of the deps, switching to the
       greeting would show the customer's real message as the profile. */
    expect(screen).toMatch(/\[mailshot, subject, body, recipients/);
  });
});

describe("a greeting attaches nothing", () => {
  it("leaves the attachment name off, so none is promised", () => {
    expect(screen).toMatch(/attachmentName: greetingMail \? null :/);
  });

  it("tells the server not to attach", () => {
    expect(screen).toMatch(/attach: !greetingMail/);
  });

  it("carries the flag through the API client", () => {
    expect(api).toMatch(/attach: request\.attach !== false/);
  });

  it("drops the sales blocks the profile carries", () => {
    /* The product list and the "why work with us" hero belong on an
       introduction. On a greeting they turn a thank-you into a pitch. */
    expect(screen).toMatch(/products: greetingMail \? null :/);
    expect(screen).toMatch(/hero: greetingMail \? null :/);
    expect(screen).toMatch(/callToAction: greetingMail \? null :/);
  });

  it("sends without a company profile on file", () => {
    expect(screen).toMatch(/if \(!info && !greetingMail\) blockers\.push/);
  });
});

describe("the server's side of it", () => {
  it("defaults to attaching, so an older tab keeps working", () => {
    /* A browser left open across the deploy still posts no `attach`, and
       must go on sending the profile with its PDF. */
    expect(server).toMatch(/body\.attach !== false/);
  });

  it("only reads the stored profile when one is wanted", () => {
    const at = server.indexOf("if (wantsAttachment)");
    expect(at).toBeGreaterThan(0);
    const block = server.slice(at, server.indexOf("const results = []"));
    expect(block).toMatch(/company_profiles/);
    expect(block).toMatch(/There is no company profile on file yet/);
  });

  it("does not refuse a greeting for want of a profile", () => {
    /* The refusal must sit inside the branch. Outside it, a company that
       has never uploaded a brochure could not send a new-year wish. */
    const refusal = server.indexOf("There is no company profile on file yet");
    const branch = server.indexOf("if (wantsAttachment)");
    const results = server.indexOf("const results = []");
    expect(refusal).toBeGreaterThan(branch);
    expect(refusal).toBeLessThan(results);
  });

  it("reports no attachment rather than reading one that is not there", () => {
    expect(server).toMatch(/att\.attachment\s*\n?\s*\? \{ name: att\.attachment\.name/);
  });
});
