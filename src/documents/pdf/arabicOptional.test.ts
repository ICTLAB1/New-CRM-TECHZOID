import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderSignature } from "./PdfPane";
import { CARRIED_FIELDS } from "../../domain/documents/create";

/**
 * Arabic is a choice somebody makes, not something the CRM decides.
 *
 * The first version printed Arabic on anything billed to the UAE. That is
 * wrong twice: plenty of UAE customers correspond entirely in English, and
 * a document that picks its own language from an address is not something
 * a salesperson can promise a customer. These tests hold the switch off
 * until a person turns it on, and hold the wiring that makes the switch
 * mean anything.
 */

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");

const render = code(read("./render.ts"));
const editor = code(read("../../features/quotations/DocumentEditor.tsx"));
const actions = code(read("../../features/quotations/DocumentActions.tsx"));
const list = code(read("../../features/quotations/QuotationsScreen.tsx"));
const portal = code(read("../../features/portal/CustomerPortal.tsx"));
const strip = read("../../features/quotations/ArabicStrip.tsx");

describe("off unless somebody says otherwise", () => {
  /* THE RULE THE WHOLE FEATURE RESTS ON. The renderer prints Arabic if and
     only if it was handed a font, and it is handed one only when the
     document carries the flag. Nothing anywhere derives it from a country,
     a currency or an address. */
  it("the renderer decides on the font it was given, nothing else", () => {
    expect(render).toContain("const arabic = !!opts.arabicFont;");
  });

  /* Kept to one line: a gap that may cross newlines runs from the JSX
     prop `arabicFont={arabicFont}` all the way to the next semicolon and
     matches a `currency` that has nothing to do with it. */
  it("nothing turns Arabic on from a country or a currency", () => {
    for (const src of [render, editor, actions, list, portal]) {
      expect(src).not.toMatch(/arabic\w*\s*=\s*[^;\n]*\b(billCountry|country|currency|AED|UAE)\b/i);
    }
  });

  /* `=== true` and not a truthy check: absent must mean English, so that
     nothing already raised changes language under its customer. */
  it("reads the flag strictly, so absent means English", () => {
    for (const src of [editor, actions, list, portal]) {
      expect(src).toMatch(/arabic === true/);
    }
  });
});

describe("the switch is wired to something", () => {
  it("the editor offers it and saves it on the document", () => {
    expect(editor).toContain("ArabicStrip");
    expect(editor).toMatch(/saveNow\(\{ \.\.\.doc, arabic: on \}\)/);
  });

  /* Saved straight away rather than on the next Save: the tick changes
     what the customer receives, and the preview beside it has to agree
     with what would actually be sent. */
  it("saves the choice immediately rather than waiting for Save", () => {
    expect(editor).toMatch(/void saveNow\(\{ \.\.\.doc, arabic: on \}\)/);
  });

  /* THE ONE THAT MADE THE SWITCH LOOK BROKEN. renderSignature decides
     whether the preview redraws. Without the flag in it, ticking the box
     changed nothing the pane could see. */
  it("the preview notices the switch", () => {
    const base = { model: { a: 1 }, rows: [], images: {} } as never;
    const off = renderSignature(base);
    const on = renderSignature({ ...(base as object), arabicFont: "AAA" } as never);
    expect(on).not.toBe(off);
  });

  it("compares the flag, not 114 KB of typeface", () => {
    const a = renderSignature({ model: {}, rows: [], images: {}, arabicFont: "AAAA" } as never);
    const b = renderSignature({ model: {}, rows: [], images: {}, arabicFont: "BBBB" } as never);
    expect(a).toBe(b);
    expect(a).not.toContain("AAAA");
  });
});

describe("every way a document leaves the building", () => {
  /* A document that prints Arabic in the editor and English in the email
     is worse than one that never offered Arabic at all. */
  it("the emailed and downloaded copy carries the font", () => {
    expect(actions).toContain("arabicFont");
    expect(actions).toMatch(/renderOpts = \{ model, rows, images, arabicFont \}/);
  });

  it("the preview from the list carries it", () => {
    expect(list).toContain("arabicFont");
    expect(list).toMatch(/loadArabicFont\(\)/);
  });

  /* The customer's own copy must match the one they were sent: a
     different document under the same number is worse than no portal. */
  it("the customer portal carries it", () => {
    expect(portal).toContain("arabicFont");
  });

  it("the live preview pane carries it", () => {
    expect(editor).toMatch(/<PdfPane[^>]*arabicFont=\{arabicFont\}/);
  });

  it("the keyboard shortcut carries it too", () => {
    const hotkey = editor.slice(editor.indexOf('key: "p"'), editor.indexOf('key: "p"') + 200);
    expect(hotkey).toContain("arabicFont");
  });
});

describe("the font arrives before anyone can ask for a PDF", () => {
  /* Awaiting a font inside a click handler is what gets "Open PDF"
     blocked as a popup — a failure that would show up only on the Arabic
     path, only on the first document of a session, and only in some
     browsers. So it is fetched when the document opens. */
  it("the editor fetches it on open, not on click", () => {
    expect(editor).toContain("useArabic(doc.arabic === true)");
  });

  /* And a click landing in the gap before it arrives would otherwise
     produce an ordinary English PDF with no sign the Arabic was dropped.
     The button waits and says so. */
  it("the PDF button waits rather than quietly printing English", () => {
    expect(actions).toContain("disabled={!arabicReady}");
    expect(actions).toMatch(/Preparing Arabic/);
  });
});

describe("it travels with the deal", () => {
  /* A customer who asked for Arabic on the quotation wants it on the
     proforma and the invoice, and asking again at every stage is how it
     gets missed at the one that matters. */
  it("carries from a quotation to the documents raised from it", () => {
    expect(CARRIED_FIELDS).toContain("arabic");
  });
});

describe("what the switch tells the person", () => {
  it("says Arabic is added, not substituted", () => {
    expect(strip).toMatch(/as well as English/);
  });

  /* The prices, the product descriptions and the terms are the person's
     own words and are printed as typed. Saying so stops somebody
     expecting a translation they are not getting. */
  it("says what is not translated", () => {
    expect(strip).toMatch(/stay as you typed them/);
  });
});
