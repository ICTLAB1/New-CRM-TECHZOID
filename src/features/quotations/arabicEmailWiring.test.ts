import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The covering email follows the document into Arabic.
 *
 * DocumentEditor and DocumentActions are never mounted in tests — see the
 * note in discountWiring — so this reads the source, which is enough: all
 * that is in question is whether the editor's per-document Arabic switch
 * is handed to the email builder at all.
 */
const src = readFileSync(
  new URL("./DocumentActions.tsx", import.meta.url), "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

describe("the email is told whether the document is Arabic", () => {
  /* A two-language email carrying a one-language PDF, or the reverse,
     reads as a mistake in whichever language the customer trusted. One
     decision, taken once, on the document. */
  it("passes the document's own switch, not a guess at the country", () => {
    expect(src).toContain("arabic: doc.arabic === true,");
  });

  it("does not decide it from the customer's country", () => {
    expect(src).not.toMatch(/arabic:\s*[^,]*(?:country|branchCountry|billCountry)/i);
  });
});
