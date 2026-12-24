import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { TEMPLATES, FOOTER_NOTICE, FOOTER_REPLY, SEND_LANGUAGE } from "./whatsappTemplates.mjs";

/**
 * The submission document and the code must agree.
 *
 * WHY THIS TEST EXISTS. docs/whatsapp-templates.md is pasted into Meta's
 * WhatsApp Manager by a person, and what they paste becomes the approved
 * wording. If the document says a template takes four blanks and the code
 * fills five, nobody finds out at review time -- they find out when a
 * customer does not get their invoice, and the log says the blank count
 * disagrees. That has happened once already, to customer_review_request.
 *
 * So the document's blank tables are checked against TEMPLATES here. It
 * cannot check what is actually live in Meta; it can make sure we never
 * hand somebody instructions that were already wrong on paper.
 */
const DOC = readFileSync(new URL("../../docs/whatsapp-templates.md", import.meta.url), "utf8");

describe("the template document and the code", () => {
  const detailed = ["invoice_sent", "receipt_voucher_sent", "order_delivered", "licence_delivered"];

  /* ANCHOR ON THE HEADING, NOT THE FIRST MENTION. Several of these names
     appear in prose above their own section ("order_delivered and
     licence_delivered have been defined..."), and splitting on the bare
     name lands on that sentence instead of the template's body. */
  const sectionOf = (name) => {
    /* Match the numbered heading itself ("## 3. `order_delivered`"), so a
       mention of the name in the prose above cannot be mistaken for the
       start of its section. */
    const head = DOC.search(new RegExp(`^## \\d+\\. \\\`${name}\\\``, "m"));
    expect(head, `${name} has no section of its own`).toBeGreaterThan(-1);
    const next = DOC.indexOf("\n## ", head + 1);
    return DOC.slice(head, next === -1 ? undefined : next);
  };


  it("writes out every template that has a full body", () => {
    for (const name of detailed) expect(DOC, name).toContain(`\`${name}\``);
  });

  it("promises the blank count the code actually fills", () => {
    for (const name of detailed) {
      const section = sectionOf(name);
      const stated = section.match(/\*\*Blanks:\*\* (\d+)/)?.[1];
      expect(Number(stated), `${name} blank count`).toBe(TEMPLATES[name].params.length);
    }
  });

  /* The body a person pastes must use every blank the CRM fills, and no
     others: {{5}} in the wording with four params is a rejected send. */
  it("uses exactly the blanks the body is given", () => {
    for (const name of detailed) {
      const body = sectionOf(name).split("```")[1] ?? "";
      const used = [...new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort();
      const expected = TEMPLATES[name].params.map((_, i) => i + 1);
      expect(used, `${name} body blanks`).toEqual(expected);
    }
  });

  it("quotes the footers word for word", () => {
    expect(DOC).toContain(FOOTER_NOTICE);
    expect(DOC).toContain(FOOTER_REPLY);
  });

  it("names the language Meta must be given", () => {
    expect(DOC).toContain(`\`${SEND_LANGUAGE}\``);
  });

  /* The key never rides on WhatsApp. The document is where somebody
     creating the template would get the idea to add a blank for one. */
  it("tells whoever creates licence_delivered not to add a key blank", () => {
    /* Collapse the wrapping first: the sentence is split across two lines
       in the file, and a contains() on the raw text would miss it. */
    const prose = sectionOf("licence_delivered").replace(/\s+/g, " ").toLowerCase();
    expect(prose).toContain("never be added to it");
  });

  it("lists every template somewhere, so none is forgotten at submission", () => {
    for (const name of Object.keys(TEMPLATES)) expect(DOC, name).toContain(name);
  });
});
