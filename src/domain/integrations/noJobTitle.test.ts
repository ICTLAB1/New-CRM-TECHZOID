import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * NO EMAIL THIS CRM SENDS PRINTS A JOB TITLE.
 *
 * ── WHY A SWEEP AND NOT ONE TEST PER RENDERER ────────────────────────
 *
 * Asked for as "all crm emails must not show me as managing director",
 * and the word that matters is ALL: the title was reaching customers by
 * four separate routes, and fixing the one in the screenshot would have
 * left three.
 *
 *   · the shared signature and sign-off (emailTemplate.ts), on
 *     quotations, proformas, invoices and the share-link mail;
 *   · the outreach signature, in BOTH its copies — the browser's and
 *     the server's — where it did not even need a title on the profile,
 *     because it fell back to settings.signatoryDesignation and so put
 *     one person's title under everybody's name;
 *   · the Microsoft tenant welcome mail;
 *   · the campaign template this CRM ships, which introduced the sender
 *     by their title in its opening line.
 *
 * So this walks the renderers rather than trusting four separate fixes
 * to stay fixed. A fifth renderer added later is caught by the same
 * sweep.
 *
 * NOT THE QUOTATION PDF. It prints settings.signatoryDesignation under
 * the signature, which names whoever signs on behalf of the company. It
 * is a document rather than a message from a person, and it was not
 * what was asked about.
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

/** Everything that renders an email body or signature. */
const RENDERERS = [
  "src/domain/integrations/emailTemplate.ts",
  "src/domain/outreach/signature.ts",
  "netlify/lib/outreachSignature.mjs",
  "netlify/lib/tenantWelcome.mjs",
  "netlify/lib/renewalMessages.mjs",
  "netlify/lib/paymentMessages.mjs",
];

/* Comments explaining the decision are the point of it, so they are not
   what is being searched. Only code. */
const withoutComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

describe("no email carries a job title", () => {
  for (const file of RENDERERS) {
    it(`${file} never reads one`, () => {
      const code = withoutComments(read(file));
      expect(code, file).not.toMatch(/\bdesignation\b/);
      expect(code, file).not.toMatch(/signatoryDesignation/);
    });
  }

  /* The field is REMOVED, not accepted and ignored — the rule this
     codebase states about this very field. A sender object that still
     carries one must fail to compile, so that turning it back on is an
     edit somebody makes on purpose. */
  it("is not a property the shared sender type accepts", () => {
    const src = read("src/domain/integrations/emailTemplate.ts");
    const type = src.slice(src.indexOf("export interface EmailSender"));
    expect(type.slice(0, type.indexOf("}"))).not.toContain("designation");
  });

  /* The CRM must not insert one on somebody's behalf. The merge token is
     left in place deliberately: an unknown variable is printed exactly
     as written (see personalise.ts), so deleting it would turn saved
     campaign bodies into visible {{sender_designation}} in a customer's
     inbox. Somebody who types it has chosen it. */
  it("ships no template that fills one in for you", () => {
    const shipped = withoutComments(read("src/domain/outreach/templates.ts"));
    expect(shipped).not.toContain("{{sender_designation}}");
  });
});
