import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * What the customer panel is allowed to look like.
 *
 * These are the decisions that are easy to undo by accident, because
 * undoing them looks tidier in a diff than keeping them: six tiles made
 * the same colour again, a second filled button added beside the first,
 * a figure quietly printed as nought when nothing was behind it.
 *
 * THE PANEL IS DRAWN BY CustomerAccountPanel AND FILLED BY CustomerSheet.
 * The chrome has no state and no opinions; the sheet supplies the
 * figures and the handlers. So what a tile says lives in the sheet, and
 * how a tile looks lives in the panel, and these assertions are split
 * the same way.
 */
const css = readFileSync(new URL("../../styles/components.css", import.meta.url), "utf8");
const panelCss = readFileSync(new URL("./accountPanel.css", import.meta.url), "utf8");
const panel = readFileSync(new URL("./CustomerAccountPanel.tsx", import.meta.url), "utf8");
const sheet = readFileSync(new URL("./CustomerSheet.tsx", import.meta.url), "utf8");
const tenant = readFileSync(new URL("./TenantPanel.tsx", import.meta.url), "utf8");

/** Comments are not markup. Stripped so a sentence about a button in a
 *  comment cannot satisfy an assertion about the button itself. */
const bare = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "");

const sheetCode = bare(sheet);

describe("the six account tiles", () => {
  /* The slice is the tile list only. */
  const tiles = sheetCode.slice(
    sheetCode.indexOf("const accountTiles"),
    sheetCode.indexOf("}, [summary, profile, ticketCounts]);"),
  );

  it("draws all six the design asks for", () => {
    for (const label of [
      "Quotes", "Invoices", "Subscriptions", "Renewals due",
      "Open tickets", "Outstanding",
    ]) {
      expect(tiles, `no tile is labelled ${label}`).toContain(`label: "${label}"`);
    }
  });

  it("gives each figure its own colour, none repeated", () => {
    /* The colour is a finding aid across six boxes of numbers. Two tiles
       the same tint is two tiles somebody has to read to tell apart. */
    const tints = [...tiles.matchAll(/tint: "(#[0-9a-f]{6})"/gi)].map((m) => m[1]);
    expect(tints).toHaveLength(6);
    expect(new Set(tints).size).toBe(6);
  });

  it("never leaves a tile to its colour alone", () => {
    /* Somebody who cannot tell six tints apart still has the label,
       which is the actual fact. */
    const labels = [...tiles.matchAll(/label: "/g)];
    expect(labels).toHaveLength(6);
  });

  it("says an em dash, never a nought, when nothing was loaded", () => {
    /* "They owe us nothing" and "we did not look" are different answers
       and only one of them should stop somebody checking. */
    expect(tiles).toContain('ticketCounts ? ticketCounts.open : "—"');
    expect(tiles).toContain('"not loaded"');
  });

  it("does NOT print a Total Business figure", () => {
    /* The design's sixth tile says Total Business and there is no
       definition of it anywhere in this CRM: lifetime invoiced is
       already the second tile, and anything wider would be a figure
       invented to fill a box. */
    expect(tiles).not.toMatch(/Total Business/i);
  });
});

describe("the row of things you can do to a customer", () => {
  const actions = sheetCode.slice(sheetCode.indexOf("<AccountActions>"),
                                  sheetCode.indexOf("</AccountActions>"));

  it("fills exactly one button, the one most people came to press", () => {
    /* A row of six identical buttons makes somebody read all six to
       find the one they wanted. */
    expect((actions.match(/\bprimary\b/g) ?? []).length).toBe(1);
    expect(actions).toContain("New quotation");
  });

  it("offers every action the design shows", () => {
    for (const label of [
      "New quotation", "Upload invoice", "Record payment",
      "Order update", "Create ticket", "More",
    ]) {
      expect(actions, `no action reads ${label}`).toContain(label);
    }
  });

  it("says WHY an action is disabled, never just greys it out", () => {
    /* A button that looks broken and a button waiting for something
       look identical without it. */
    expect(actions).toContain("disabled={unsaved}");
    expect(actions).toMatch(/title=\{unsaved/);
  });

  it("outlines the rest rather than leaving them as bare text", () => {
    /* Five borderless buttons beside a filled one read as links. */
    expect(panelCss).toContain(".ca-act");
    expect(panelCss).toMatch(/\.ca-act\s*\{[^}]*border:/);
  });
});

describe("adding a subscription from the account", () => {
  it("HIDES the action rather than disabling it when nothing can save", () => {
    /* A button that does nothing teaches people the screen is broken, and
       they stop trying the ones that work. */
    expect(sheetCode).toContain("{onSaveSubscription ? (");
    const action = sheetCode.slice(sheetCode.indexOf("{onSaveSubscription ? ("),
                                   sheetCode.indexOf("Add subscription"));
    expect(action).not.toContain("disabled");
  });

  it("does NOT build the record inline", () => {
    /* blankSubscription is where the owner requirement is stated. A
       record assembled here by hand is exactly how `ownerId: ""` reached
       the table and broke every new subscription once already. */
    expect(sheetCode).toContain("blankSubscription(currentUser?.id");
    expect(sheetCode).not.toMatch(/setNewSub\(\{\s*id:/);
  });

  it("opens the renewals screen's own editor, with the customer locked", () => {
    /* A second form would be a second set of field rules to keep in step
       with the vendor, type and billing lists. */
    expect(sheetCode).toMatch(/<SubscriptionModal[\s\S]{0,200}lockCustomer/);
  });
});

describe("the panel's chrome", () => {
  it("holds no state and fetches nothing", () => {
    /* The moment it decides something, there are two answers to the
       same question: its own and the sheet's. */
    expect(panel).not.toMatch(/\buseState\b|\buseEffect\b|\bfetch\(/);
  });

  it("prints a genuine nought on a tab rather than hiding it", () => {
    /* "Invoices 0" is an answer. A tab that hides it leaves somebody
       opening it to find out. */
    expect(panel).toContain("t.count != null");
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
