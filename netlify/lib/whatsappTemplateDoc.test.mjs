import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { TEMPLATES, FOOTER_NOTICE, FOOTER_REPLY, SEND_LANGUAGE } from "./whatsappTemplates.mjs";

/**
 * The submission document and the code must agree, FOR EVERY TEMPLATE.
 *
 * WHY THIS TEST EXISTS. docs/whatsapp-templates.md is pasted into Meta's
 * WhatsApp Manager by a person, and what they paste becomes the approved
 * wording. If the document says a template takes four blanks and the code
 * fills five, nobody finds out at review time -- they find out when a
 * customer does not get their invoice, and the log says the blank count
 * disagrees. That has happened once already, to customer_review_request.
 *
 * It used to spot-check four templates, because only four had their wording
 * written out. Every template has a body now, so every template is checked:
 * a spot check is a test of which sections somebody had written the day it
 * was put there, which is not the thing worth holding still.
 *
 * It cannot check what is live at Meta. It can make sure we never hand
 * somebody instructions that were already wrong on paper.
 */
const DOC = readFileSync(new URL("../../docs/whatsapp-templates.md", import.meta.url), "utf8");

/**
 * The section for one template, found by its NUMBERED HEADING.
 *
 * Anchored on "### 7. `receipt_voucher_sent`" rather than on the bare name,
 * because several names also appear in the prose and in the "which of these
 * actually send" lists, and splitting on the name lands on whichever came
 * first. A stage heading ("## Stage 4") can fall before the next template,
 * so the section ends at whichever comes sooner.
 */
function sectionOf(metaName) {
  const head = DOC.search(new RegExp(`^### \\d+\\. \`${metaName}\``, "m"));
  if (head < 0) return null;
  const next = DOC.indexOf("\n### ", head + 1);
  const end = next === -1 ? DOC.length : next;
  const stage = DOC.indexOf("\n## ", head + 1);
  return DOC.slice(head, stage !== -1 && stage < end ? stage : end);
}

/* The body a person pastes, taken out of the first fenced block. */
const bodyOf = (metaName) => (sectionOf(metaName)?.split("```")[1] ?? "").trim();

const named = Object.values(TEMPLATES).map((t) => [t.metaName, t]);

describe("the template document and the code", () => {
  it("writes out a section for every template the CRM can send", () => {
    for (const [metaName] of named) {
      expect(sectionOf(metaName), `${metaName} has no section`).toBeTruthy();
    }
  });

  it("gives every template a body to paste", () => {
    for (const [metaName] of named) {
      expect(bodyOf(metaName), `${metaName} has no body`).not.toBe("");
    }
  });

  it("promises the blank count the code actually fills", () => {
    for (const [metaName, spec] of named) {
      const stated = sectionOf(metaName)?.match(/(\d+) blanks?/)?.[1];
      expect(Number(stated), `${metaName} blank count`).toBe(spec.params.length);
    }
  });

  /* The body must use every blank the CRM fills and no others: a {{5}} in
     wording the CRM fills with four values is a refused send. */
  it("uses exactly the blanks each template is given", () => {
    for (const [metaName, spec] of named) {
      const used = [...new Set([...bodyOf(metaName).matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))]
        .sort((a, b) => a - b);
      expect(used, `${metaName} body blanks`).toEqual(spec.params.map((_, i) => i + 1));
    }
  });

  /* Meta rejects a body that opens or closes on a blank. */
  it("never opens or closes a body on a blank", () => {
    for (const [metaName] of named) {
      const body = bodyOf(metaName);
      expect(body.startsWith("{{"), `${metaName} opens on a blank`).toBe(false);
      expect(body.endsWith("}}"), `${metaName} closes on a blank`).toBe(false);
    }
  });

  /* Two adjacent blanks are also refused. */
  it("puts words between neighbouring blanks", () => {
    for (const [metaName] of named) {
      expect(bodyOf(metaName), `${metaName} has two blanks running together`)
        .not.toMatch(/\}\}[ \t]*\{\{/);
    }
  });

  it("names the right footer for each template", () => {
    for (const [metaName, spec] of named) {
      const notice = spec.footer === FOOTER_NOTICE;
      const saysNotice = /\*\*Notice\*\* footer/.test(sectionOf(metaName) ?? "");
      expect(saysNotice, `${metaName} should be the ${notice ? "notice" : "reply"} footer`)
        .toBe(notice);
    }
  });

  it("quotes both footers word for word", () => {
    expect(DOC).toContain(FOOTER_NOTICE);
    expect(DOC).toContain(FOOTER_REPLY);
  });

  it("names the language Meta must be given", () => {
    expect(DOC).toContain(`\`${SEND_LANGUAGE}\``);
  });

  /* THE KEY NEVER RIDES ON WHATSAPP. The document is exactly where somebody
     creating the template would get the idea to add a blank for one. */
  it("tells whoever creates licence_delivered not to add a key blank", () => {
    const prose = (sectionOf("licence_delivered_v2") ?? "").replace(/\s+/g, " ").toLowerCase();
    expect(prose).toContain("never add a blank for the key");
  });

  /* The CRM stores no auto-renew flag, so the renewal wording must not claim
     a subscription renews by itself: for one the customer has already
     stopped, "there is nothing to do" would be badly wrong. */
  it("does not promise an automatic renewal the CRM cannot know about", () => {
    expect(bodyOf("renewal_reminder_v2").toLowerCase())
      .not.toMatch(/renews automatically|automatic(ally)? renew/);
    expect((sectionOf("renewal_reminder_v2") ?? "").replace(/\s+/g, " ").toLowerCase())
      .toContain("no auto-renew flag");
  });

  /* A currency symbol in front of a blank that already carries its own
     currency renders as "₹INR 1,18,000". */
  it("puts no currency symbol before the blanks that carry their own", () => {
    for (const metaName of ["invoice_sent", "receipt_voucher_sent"]) {
      expect(bodyOf(metaName), `${metaName} double-prints the currency`)
        .not.toMatch(/[₹$€£]\s*\{\{/);
    }
  });

  /* EVERY money blank now carries its own currency, so NONE of them may
     have a symbol in front: the old split between "bare number" and
     "currency included" is what made five of these rupee-only. */
  it("puts no currency symbol before any amount blank", () => {
    for (const [metaName, spec] of named) {
      if (!spec.params.some((p) => p.kind === "amount")) continue;
      expect(bodyOf(metaName), `${metaName} double-prints the currency`)
        .not.toMatch(/[₹$€£]\s*\{\{/);
    }
  });

  /* And every one of them is declared as such in the code, so a new money
     template cannot quietly go out as a bare number. */
  it("marks every amount blank as carrying its currency", () => {
    for (const [metaName, spec] of named) {
      const amount = spec.params.find((p) => p.key === "amount");
      if (!amount) continue;
      expect(amount.kind, `${metaName} amount blank`).toBe("amount");
    }
  });
});
