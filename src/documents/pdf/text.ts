/**
 * jsPDF's built-in fonts (Helvetica/Times/Courier) only support the
 * WinAnsi/Latin-1 character set. Any text outside that range — emoji, most
 * typographic symbols, non-Latin scripts — renders as corrupted "(cid:0)"
 * glyph codes and can wreck surrounding text on the same line.
 *
 * Every text field in a document is admin- or user-editable (company name,
 * ISO cert lines, terms, notes, salutation, labels, customer names and
 * addresses), so sanitising happens once at the jsPDF API boundary rather
 * than at each of the hundred call sites.
 *
 * Common typography degrades to its ASCII equivalent instead of vanishing:
 * curly quotes, ellipsis, en/em dashes and bullets all have sensible
 * fallbacks. Anything else above U+00FF is dropped.
 */
/**
 * ARABIC IS THE EXCEPTION, once the Arabic font is on the document.
 *
 * The rule above exists because a character the font has no glyph for
 * renders as rubbish. Arabic was in that position until a document could
 * carry a font that has the glyphs — and once it can, stripping becomes the
 * worse of the two failures: a quotation whose Arabic has silently vanished
 * looks finished, so nobody checks it, and it goes to the customer.
 *
 * So `keepArabic` is passed only where the Naskh font is in use. Everywhere
 * else the old rule stands, because there the glyphs genuinely are not
 * there. Everything outside Latin-1 and Arabic is still dropped: nothing on
 * these documents is written in a third script, and a font that cannot draw
 * it has not improved.
 */
const ARABIC = "\\u0600-\\u06FF\\u0750-\\u077F\\uFB50-\\uFDFF\\uFE70-\\uFEFF";

export function pdfSafeText<T extends string | string[]>(v: T, keepArabic?: boolean): T;
export function pdfSafeText(v: unknown, keepArabic = false): string | string[] {
  if (Array.isArray(v)) return v.map((x) => pdfSafeText(x, keepArabic) as string);
  const drop = keepArabic
    ? new RegExp(`[^\\x00-\\xFF${ARABIC}]`, "g")
    : /[^\x00-\xFF]/g;
  return String(v)
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/[–—]/g, "-")
    .replace(/[•●◦]/g, "-")
    .replace(drop, "");
}

/** #RRGGBB -> [r, g, b]. Falls back to near-black, as v1 did. */
export function hexToRgb(hex: string | null | undefined): [number, number, number] {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || "");
  return m
    ? [parseInt(m[1] as string, 16), parseInt(m[2] as string, 16), parseInt(m[3] as string, 16)]
    : [26, 26, 26];
}
