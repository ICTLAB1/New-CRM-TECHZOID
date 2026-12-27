import { describe, expect, it } from "vitest";
import { hexToRgb, pdfSafeText } from "./text";

describe("pdfSafeText", () => {
  it("degrades typographic punctuation to ASCII", () => {
    expect(pdfSafeText("‘a’ “b” c… d–e f—g")).toBe("'a' \"b\" c... d-e f-g");
  });

  it("turns bullets into hyphens rather than dropping them", () => {
    expect(pdfSafeText("• point")).toBe("- point");
  });

  it("strips anything above Latin-1", () => {
    expect(pdfSafeText("Total ₹100")).toBe("Total 100");
    expect(pdfSafeText("emoji 🎉 here")).toBe("emoji  here");
    expect(pdfSafeText("日本語")).toBe("");
  });

  it("keeps Latin-1 accents, which the built-in fonts do render", () => {
    expect(pdfSafeText("Zürich café naïve")).toBe("Zürich café naïve");
  });

  it("maps over arrays, as splitTextToSize returns", () => {
    expect(pdfSafeText(["a’b", "c…"])).toEqual(["a'b", "c..."]);
  });

  it("never emits a character jsPDF would corrupt", () => {
    const messy = "₹ € ¥ ₨ ₩ ₽ ｦ 🎉 — ‘ ’ “ ” … • ●";
    const out = pdfSafeText(messy);
    expect([...out].every((ch) => (ch.codePointAt(0) ?? 0) <= 0xff)).toBe(true);
  });
});

describe("hexToRgb", () => {
  it("parses with and without the hash", () => {
    expect(hexToRgb("#2563EB")).toEqual([37, 99, 235]);
    expect(hexToRgb("2563eb")).toEqual([37, 99, 235]);
  });

  it("falls back to near-black for anything unparseable", () => {
    expect(hexToRgb("")).toEqual([26, 26, 26]);
    expect(hexToRgb(null)).toEqual([26, 26, 26]);
    expect(hexToRgb("rebeccapurple")).toEqual([26, 26, 26]);
  });
});

describe("Arabic, once the document carries a font that can draw it", () => {
  /* The default stays as it was. Every call site that has not been given
     the Arabic font keeps dropping Arabic, because there it really would
     render as rubbish. */
  it("still drops Arabic by default", () => {
    expect(pdfSafeText("\u0639\u0631\u0636 \u0633\u0639\u0631")).toBe(" ");
  });

  it("keeps Arabic when asked to", () => {
    expect(pdfSafeText("\u0639\u0631\u0636 \u0633\u0639\u0631", true))
      .toBe("\u0639\u0631\u0636 \u0633\u0639\u0631");
  });

  it("keeps a mixed line whole", () => {
    expect(pdfSafeText("\u0627\u0644\u0625\u062c\u0645\u0627\u0644\u064a AED 4,500", true))
      .toBe("\u0627\u0644\u0625\u062c\u0645\u0627\u0644\u064a AED 4,500");
  });

  it("keeps the presentation forms too, in case anything arrives shaped", () => {
    expect(pdfSafeText("\ufee3\ufedc", true)).toBe("\ufee3\ufedc");
  });

  /* The font gained Arabic, not every script. A Chinese character still has
     no glyph, and printing a box in a customer's address is no better than
     it ever was. */
  it("still drops a script the font cannot draw", () => {
    expect(pdfSafeText("\u4f60\u597d", true)).toBe("");
    expect(pdfSafeText("\ud83d\ude00", true)).toBe("");
  });

  it("still tidies the typography it always did", () => {
    expect(pdfSafeText("\u201cquoted\u201d \u2014 \u2026", true)).toBe('"quoted" - ...');
  });

  it("does the same to every line of an array", () => {
    expect(pdfSafeText(["\u0639\u0631\u0636", "plain"], true)).toEqual(["\u0639\u0631\u0636", "plain"]);
  });
});
