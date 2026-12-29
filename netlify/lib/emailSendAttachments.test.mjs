import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * WHO GETS THE ROOM WHEN THE MESSAGE IS FULL.
 *
 * Microsoft refuses a message whose parts total more than about 4 MB, and
 * three things now want to ride on a quotation: the quotation PDF, the
 * files somebody clipped to it, and the company profile.
 *
 * The order is a decision, not an accident. The PDF is the message. The
 * attached files were put there by hand because the customer is meant to
 * have them. The profile is marketing. So the profile is what yields, and
 * it is offered only what is left after the others have taken theirs.
 *
 * Read from the source rather than by running the handler: this endpoint
 * needs a service-role client, a mailbox and a transport to run at all,
 * and the ORDER of three calls is the whole property worth pinning.
 */

/* In netlify/lib, not beside the handler: anything in netlify/functions
   is deployed as a function, and a test file there fails the whole site's
   build rather than just itself. */
const fn = readFileSync(new URL("../functions/email-send.mjs", import.meta.url), "utf8");
const code = fn.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the files clipped to the document", () => {
  it("are fetched for this document and no other", () => {
    expect(code).toMatch(/documentAttachments\(admin,\s*\{[\s\S]{0,200}recordType: docType/);
    expect(code).toMatch(/recordId: docId/);
  });

  /* A path or a URL taken from the request would be a way to ask for a
     file belonging to a record the sender cannot open. Only the ids
     travel. */
  it("are asked for by id, never by path", () => {
    expect(code).not.toMatch(/body\.(path|url|bucket|blob)/);
  });

  it("go into the same list the transport sends", () => {
    expect(code).toMatch(/extras\.push\(\.\.\.filed\.files\)/);
  });
});

describe("the company profile yields to them", () => {
  it("is offered only what is left after the PDF and the files", () => {
    expect(code).toMatch(/usedSoFar[\s\S]{0,400}companyProfileAttachment/);
    expect(code).toMatch(/companyProfileAttachment\(admin,\s*\{[\s\S]{0,160}usedBytes: usedSoFar/);
  });

  it("counts what is already in the list, not just the PDF", () => {
    expect(code).toMatch(/extras\.reduce\(/);
  });

  /* The order in the source IS the budget rule: ask for the profile
     before the files are counted and it takes room that was theirs. */
  it("is fetched after them, not before", () => {
    expect(code.indexOf("documentAttachments(")).toBeLessThan(
      code.indexOf("companyProfileAttachment("),
    );
  });
});

describe("the profile's own bookkeeping survives the change", () => {
  /* It is recorded once per customer so it does not ride on every
     revision. `extras` now holds look-alike attachments too, so asking
     the list afterwards cannot answer "did the profile go" — get this
     wrong and the profile either repeats forever or never sends again. */
  it("tracks whether the profile went, rather than inspecting the list", () => {
    expect(code).toMatch(/let sentProfile = false/);
    expect(code).toMatch(/sentProfile = true/);
    expect(code).not.toMatch(/sentProfile = extras\./);
  });
});

describe("what could not be sent reaches the sender", () => {
  it("rides back on a successful send", () => {
    expect(code).toMatch(/success: true[\s\S]{0,160}skippedAttachments: skipped/);
  });

  it("is not treated as a failure", () => {
    expect(code).toMatch(/if \(result\.ok\) \{/);
  });
});

/* ────────────────────────────────────────────────────────────────────
   THE RIGHT COMPANY'S INTRODUCTION, OR NONE.

   The quotation to Elmar Marine Engineering LLC carried
   TechZoid_Company_Profile.pdf — the Indian company's. The two arms are
   different legal persons, so that profile names a registration and an
   address which contradict the letterhead of the document it was
   clipped to.

   company_profiles was keyed on company_id alone, so there could only
   ever be one. There are two now, and NOTHING FALLS BACK between them:
   reaching for the Indian profile when the UAE one is missing would
   reinstate the exact bug under a different name.
   ──────────────────────────────────────────────────────────────────── */
describe("the company profile follows the arm", () => {
  const lib = readFileSync(
    new URL("./companyProfileAttachment.mjs", import.meta.url), "utf8",
  );
  const fn = readFileSync(
    new URL("../functions/email-send.mjs", import.meta.url), "utf8",
  );

  it("asks for the arm's own profile", () => {
    expect(lib).toMatch(/\.eq\("arm", wanted\)/);
  });

  /* The guard that keeps the fix a fix. A query filtered by arm with a
     second unfiltered query behind it is not filtered at all. */
  it("never reaches for another arm's profile when one is missing", () => {
    const stripped = lib.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped.match(/from\("company_profiles"\)/g) ?? []).toHaveLength(1);
  });

  it("takes the arm from the request rather than guessing", () => {
    expect(fn).toMatch(/usedBytes: usedSoFar, arm/);
  });

  /* An arm name goes into a query. It comes from the browser, so its
     shape is checked rather than trusted — the worst a bad one could do
     is fetch the sender's own company's other profile, which is still
     not a thing to leave open. */
  it("checks the shape of the arm name", () => {
    expect(fn).toMatch(/\^\[a-z\]\[a-z0-9_-\]\{0,23\}\$/);
  });

  /* SILENCE IS WHAT CAUSED THIS. A UAE quotation arriving with no
     introduction is a gap somebody can close; one arriving with the
     wrong company's introduction is the bug. */
  it("tells the sender when the arm has no profile yet", () => {
    const i = fn.indexOf('arm !== "default"');
    expect(i).toBeGreaterThan(0);
    expect(fn.slice(i, i + 400)).toMatch(/skipped\.push/);
  });

  it("stays quiet when the default arm simply has none", () => {
    /* Unchanged behaviour: a company that has never uploaded a profile
       has always sent without one and does not need telling each time. */
    expect(fn).toMatch(/\} else if \(arm !== "default"\) \{/);
  });
});
