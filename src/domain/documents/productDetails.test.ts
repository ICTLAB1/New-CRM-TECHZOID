import { describe, expect, it } from "vitest";
import {
  INLINE_SPEC_CHARS, inlineSpec, isShortened, productDetailLines,
} from "./productDetails";
import type { ComputedRow } from "../tax/types";

/**
 * SEEN IN A RENDERED PDF: a 700-character product description printing
 * inside the 37mm items column came out four words to a line, twenty-four
 * lines for one product — a whole page for a single item and five pages
 * for two.
 */

const row = (desc: string, subDesc: string): ComputedRow =>
  ({ id: desc, desc, subDesc, qty: 1, rate: 1 } as unknown as ComputedRow);

const PARAGRAPH =
  "Microsoft 365 Business Standard includes everything in Business Basic plus the installed desktop "
  + "applications on Windows and macOS. It carries a 50 GB mailbox with custom domain support, 1 TB of "
  + "OneDrive storage per user, SharePoint team sites and Teams for meetings. Supports up to 300 users.";

describe("what prints inside the table", () => {
  it("LEAVES A SHORT SPECIFICATION EXACTLY AS IT IS", () => {
    /* "Annual Subscription", "For 25 users", the three lines somebody
       typed — these were never the problem and must not be touched. */
    expect(inlineSpec("Annual Subscription")).toBe("Annual Subscription");
    expect(inlineSpec("Annual Subscription\nFor 25 Users")).toBe("Annual Subscription\nFor 25 Users");
    expect(inlineSpec("")).toBe("");
    expect(inlineSpec(undefined)).toBe("");
  });

  it("cuts a paragraph at its first sentence, which is the one saying what it is", () => {
    expect(inlineSpec(PARAGRAPH))
      .toBe("Microsoft 365 Business Standard includes everything in Business Basic plus the installed desktop applications on Windows and macOS.");
  });

  it("cuts at a word where the first sentence is itself a paragraph", () => {
    const runOn = "This product includes " + "a feature and ".repeat(40) + "more.";
    const short = inlineSpec(runOn);
    expect(short.length).toBeLessThan(INLINE_SPEC_CHARS + 10);
    expect(short.endsWith("...")).toBe(true);
    /* Never mid-word. */
    expect(runOn.startsWith(short.slice(0, -3))).toBe(true);
  });

  it("uses three full stops, not a character jsPDF cannot encode", () => {
    const runOn = "Word ".repeat(80);
    expect(inlineSpec(runOn)).not.toMatch(/[…–—]/);
  });
});

describe("what prints below the table", () => {
  it("REPEATS NOT ONE ROW THAT FITTED, which would just be noise", () => {
    expect(productDetailLines([
      row("Microsoft 365 Business Basic", "Annual Subscription"),
      row("HP EliteBook", "14\" display"),
    ])).toEqual([]);
  });

  it("carries the whole paragraph, numbered to the row it belongs to", () => {
    const lines = productDetailLines([
      row("HP EliteBook", "14\" display"),
      row("Microsoft 365 Business Standard", PARAGRAPH),
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("2. ")).toBe(true);
    /* NOTHING IS DROPPED: the short form in the table points at this. */
    expect(lines[0]).toContain("Supports up to 300 users.");
  });

  it("does not say the product's name twice when the paragraph opens with it", () => {
    const lines = productDetailLines([row("Microsoft 365 Business Standard", PARAGRAPH)]);
    expect(lines[0]).toBe("1. " + PARAGRAPH);
  });

  it("nor when the line is named at more length than the paragraph is", () => {
    /* "Adobe Acrobat Pro DC for Teams" against a paragraph opening
       "Adobe Acrobat Pro includes…" — an exact match would have printed
       both in full, one after the other. */
    const acrobat = "Adobe Acrobat Pro includes everything in Standard and adds the review and production "
      + "tools. It turns scanned paper into editable, searchable text, permanently redacts sensitive "
      + "content, and compares two versions of a document. The desktop application runs on both Windows "
      + "and macOS, with the web and mobile applications included.";
    expect(productDetailLines([row("Adobe Acrobat Pro DC for Teams", acrobat)])[0])
      .toBe("1. " + acrobat);
  });

  it("names the product where the paragraph does not", () => {
    const lines = productDetailLines([row("Veeam Backup", "A ".repeat(100) + "paragraph about backups.")]);
    expect(lines[0]!.startsWith("1. Veeam Backup - ")).toBe(true);
  });

  it("uses a hyphen, not an em dash jsPDF would substitute for", () => {
    const lines = productDetailLines([row("Veeam Backup", "A ".repeat(160) + "paragraph.")]);
    expect(lines[0]).not.toMatch(/[–—]/);
  });

  it("flattens the line breaks of a typed specification into one paragraph", () => {
    const multi = "First line.\n" + "Second line with plenty of words in it. ".repeat(6);
    expect(productDetailLines([row("Thing", multi)])[0]).not.toContain("\n");
  });

  it("agrees with itself about which rows were shortened", () => {
    expect(isShortened(PARAGRAPH)).toBe(true);
    expect(isShortened("Annual Subscription")).toBe(false);
  });
});
