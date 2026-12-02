import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Copying text out of the CRM, on every platform.
 *
 * Half of what this CRM holds exists to be copied out of it: a GSTIN into a
 * government portal, a part number into a distributor's search, the figure
 * a customer is querying on the phone. Nothing ever blocked that on
 * purpose, but the Android WebView suppresses selection and the long-press
 * callout by default, so the app had to be told explicitly.
 *
 * Asserted against the stylesheet rather than a rendered page because that
 * is where the rule lives and a browser would only re-report what the file
 * already says.
 */
const css = readFileSync("src/styles/base.css", "utf8");

describe("text selection", () => {
  it("IS TURNED ON FOR EVERYTHING, with the WebKit prefix the WebView needs", () => {
    expect(css).toMatch(/\*, \*::before, \*::after \{[^}]*-webkit-user-select: text/s);
    expect(css).toMatch(/\*, \*::before, \*::after \{[^}]*[^-]user-select: text/s);
  });

  it("LETS A LONG PRESS REACH THE COPY MENU on a phone", () => {
    /* Without this an Android long press does nothing at all, so there is
       no route to Copy however selectable the text is. */
    expect(css).toContain("-webkit-touch-callout: default");
  });

  it("still keeps control labels unselectable, which is the only exception", () => {
    expect(css).toMatch(/button, \.btn[^{]*\{[^}]*user-select: none/s);
  });

  it("KEEPS A ROW'S NAME COPYABLE even though it is a button", () => {
    /* The company name in a table is a value somebody wants to copy; it
       just happens to be rendered as a button so the row can be opened. */
    expect(css).toMatch(/\.row-open[^{]*\{[^}]*user-select: text/s);
  });

  it("has no blanket `user-select: none` left anywhere", () => {
    const blanket = /(^|\n)\s*(\*|html|body|#root)[^{]*\{[^}]*user-select: none/s;
    expect(css).not.toMatch(blanket);
  });
});
