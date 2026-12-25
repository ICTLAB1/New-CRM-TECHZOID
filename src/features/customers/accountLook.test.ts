import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * What the customer panel is allowed to look like.
 *
 * These are the decisions that are easy to undo by accident, because
 * undoing them looks tidier in a diff than keeping them: four tiles made
 * the same colour again, a semantic token borrowed because its hue was
 * the one wanted, a second filled button added beside the first.
 */
const css = readFileSync(new URL("../../styles/components.css", import.meta.url), "utf8");
const tokens = readFileSync(new URL("../../styles/tokens.css", import.meta.url), "utf8");
const header = readFileSync(new URL("./AccountHeader.tsx", import.meta.url), "utf8");
const sheet = readFileSync(new URL("./CustomerSheet.tsx", import.meta.url), "utf8");
const tenant = readFileSync(new URL("./TenantPanel.tsx", import.meta.url), "utf8");

const TONES = ["quote", "bill", "hold", "term"] as const;

describe("the four account tiles", () => {
  it("gives each figure its own tone", () => {
    for (const tone of TONES) {
      expect(header, `no tile is toned ${tone}`).toContain(`tone="${tone}"`);
      expect(css, `nothing styles the ${tone} tile`).toContain(`.acct-tile[data-tone="${tone}"]`);
    }
  });

  it("paints them from the categorical tokens, never the semantic ones", () => {
    /* THE POINT OF THE WHOLE --cat-* FAMILY. --good means paid and
       --warn means needs attention; an invoice RAISED is not paid, and a
       renewal eleven months out needs nothing. Borrowing those here
       would read as a judgement the CRM is not making, and would spend
       the vocabulary that a genuinely overdue figure needs. */
    const block = css.slice(css.indexOf('.acct-tile[data-tone="quote"]'),
                            css.indexOf(".acct-tile-top"));
    expect(block).not.toMatch(/var\(--(good|warn|bad)[\w-]*\)/);
    for (const tone of TONES) expect(block).toContain(`var(--cat-${tone}`);
  });

  it("defines every categorical token it paints with", () => {
    for (const tone of TONES) {
      for (const suffix of ["", "-weak", "-rule"]) {
        expect(tokens, `--cat-${tone}${suffix} is used but not defined`)
          .toContain(`--cat-${tone}${suffix}:`);
      }
    }
  });

  /* The colour is a finding aid. Somebody who cannot tell the four tints
     apart still has the label, which is the actual fact. */
  it("never leaves a tile to its colour alone", () => {
    for (const label of ["Quoted", "Invoiced", "Products held", "Next renewal"]) {
      expect(header).toContain(`label="${label}"`);
    }
  });
});

describe("the row of things you can do to a customer", () => {
  /* The slice is the actions prop only: the rest of the sheet is full of
     primary buttons belonging to dialogs, which are not this row. */
  const actions = sheet.slice(sheet.indexOf("actions={currentUser"),
                              sheet.indexOf("</AccountHeader>") > -1
                                ? sheet.indexOf("</AccountHeader>")
                                : sheet.indexOf("{/* TABS ACROSS THE ACCOUNT"));

  it("fills exactly one button, the one most people came to press", () => {
    expect((actions.match(/tone="primary"/g) ?? []).length).toBe(1);
    expect(actions).toContain("New quotation");
  });

  it("outlines the rest rather than leaving them as bare text", () => {
    /* Three borderless buttons beside a filled one read as links. */
    expect((actions.match(/tone="default"/g) ?? []).length).toBe(3);
    expect(actions).not.toContain('tone="quiet"');
  });
});

describe("a section's mark", () => {
  it("is drawn beside a heading in words, never instead of one", () => {
    expect(css).toContain(".sec-mark");
    expect(css).toContain(".sec-head");
    /* aria-hidden on every one of them: the heading next to it is what a
       screen reader should read, and "image" twice is noise. */
    const marks = [...(tenant + readFileSync(new URL("./PortalPanel.tsx", import.meta.url), "utf8"))
      .matchAll(/<span className="sec-mark"[^>]*>/g)].map((m) => m[0]);
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) expect(m, `${m} is not hidden from a reader`).toContain("aria-hidden");
  });

  /* NEVER A REDRAWN TRADEMARK. The Microsoft mark is the supplied file,
     not four coloured squares drawn in JSX that happen to look like it. */
  it("uses the supplied Microsoft lockup rather than approximating it", () => {
    expect(tenant).toContain('src="/brand/microsoft-365-lockup.png"');
    const head = tenant.slice(tenant.indexOf('className="sec-mark"'),
                              tenant.indexOf("Microsoft tenant"));
    expect(head).not.toMatch(/<svg|<rect|fill="#/);
  });
});
