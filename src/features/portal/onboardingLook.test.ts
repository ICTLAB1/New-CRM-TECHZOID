import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * The onboarding form's Microsoft styling, and the rules it must keep.
 *
 * This page is the one screen where a customer hands over their
 * registered company name, their GST number and the mailbox that will
 * receive a global administrator credential. It is styled to look like
 * the product it is about, because that is what makes a stranger willing
 * to type those things in. Two things have to stay true while it does.
 */
const CSS = readFileSync(new URL("../../styles/components.css", import.meta.url), "utf8");
const TSX = readFileSync(new URL("./TenantOnboarding.tsx", import.meta.url), "utf8");

const BLOCK = CSS.slice(
  CSS.indexOf("/* ── the customer-facing onboarding form"),
  CSS.indexOf("/* ── the Microsoft tenant panel"),
);

describe("the onboarding form's look", () => {
  it("has a block of its own in the stylesheet", () => {
    expect(BLOCK.length).toBeGreaterThan(500);
  });

  /* The CRM's accent is a rust orange. On a page dressed as Microsoft, an
     orange rule down the side of an explanation reads as a warning about
     the thing being explained, which is the opposite of the intent. */
  it("does not reach for the CRM's own accent colour", () => {
    expect(BLOCK).not.toContain("var(--accent)");
    expect(BLOCK).not.toContain("var(--accent-weak)");
  });

  it("explains why it does not look like the rest of the CRM", () => {
    expect(BLOCK).toContain("WHY THIS PAGE LOOKS LIKE MICROSOFT");
  });

  /* Scoping. Every rule added for this page must sit under
     .onboarding-page or .onboarding-card, or restyling one customer form
     quietly restyles every input in the CRM. */
  it("scopes its field and button rules to this page", () => {
    /* PARSE EVERY SELECTOR, not one line per rule. These groups wrap:

         .onboarding-page input[type="text"],
         .onboarding-page input[type="email"],
         .onboarding-page textarea { ... }

       An earlier version of this test only looked at lines containing a
       brace, so it checked the LAST line of a group and nothing else --
       and passed happily against a version where the first selector had
       lost its scope and was restyling every text input in the CRM. */
    const preludes = [...BLOCK.matchAll(/([^{}]+)\{/g)]
      .map((m) => m[1]!.replace(/\/\*[\s\S]*?\*\//g, "").trim())
      .filter((p) => p && !p.startsWith("@"));

    const selectors = preludes.flatMap((p) => p.split(",").map((x) => x.trim())).filter(Boolean);
    expect(selectors.length, "no selectors found — the parse is wrong").toBeGreaterThan(15);

    for (const sel of selectors) {
      expect(sel.includes(".onboarding"), `"${sel}" is not scoped to the page`).toBe(true);
    }
  });
  /* THE ARTWORK IS THE BUSINESS'S OWN FILE. Never generated, redrawn or
     approximated — public/brand/README.md says so for every other
     company's mark and this one is no different. A test cannot tell a
     redrawn logo from a supplied one, but it can tell that the page
     points at a file rather than at inline SVG somebody "rebuilt". */
  it("shows the supplied logo file, not artwork built in the page", () => {
    expect(TSX).toContain('src="/brand/microsoft-365-lockup.png"');
    const header = TSX.slice(TSX.indexOf("onboarding-head"), TSX.indexOf("{children}"));
    expect(header).not.toMatch(/<svg|<path|viewBox/);
  });

  it("gives the logo a text alternative", () => {
    expect(TSX).toMatch(/alt="Microsoft 365"/);
  });

  /* WHO IS ASKING MUST STAY ON THE PAGE. The lockup alone would read as
     Microsoft writing to the customer. TechZoid is the sender and the
     header says so, beside the product mark, not instead of it. */
  it("keeps the sender's own name beside the product mark", () => {
    const header = TSX.slice(TSX.indexOf("onboarding-head"), TSX.indexOf("{children}"));
    expect(header).toContain("company.name");
    expect(header).toContain("onboarding-product");
  });
});
