import type { jsPDF } from "jspdf";

/**
 * The Arabic typeface, fetched only when a document actually needs it.
 *
 * WHY THE BUILT-IN FONTS CANNOT DO THIS. jsPDF's Helvetica, Times and
 * Courier are Latin-1: they have no Arabic glyphs at all. Asked to draw
 * Arabic they draw nothing, and the line still renders — so a document can
 * come out looking finished with its Arabic silently missing.
 *
 * WHY THE FONT CARRIES LATIN TOO. An Arabic line on these documents often
 * has a number or a Latin word inside it — an amount, a document number, a
 * brand. A font holding only the Arabic glyphs drops those without a trace,
 * which was observed while building this: the Arabic appeared and the
 * amount beside it simply was not there.
 *
 * SHAPING IS NOT DONE HERE. Arabic letters change shape by position and the
 * line runs right to left; jsPDF does all of that itself, in the arabic
 * parser it registers on its own text pipeline. It was tempting to write
 * that — a first version of this work did, 180 lines of joining tables —
 * and it was wrong: jsPDF ships the same tables and had already applied
 * them, so the hand-written pass shaped text that was shaped and reversed
 * a line that was already the right way round. Pass it the Arabic as typed.
 */

const FONT_URL = "/fonts/noto-naskh-arabic.ttf";
export const ARABIC_FONT = "naskh";

let cached: string | null = null;
let pending: Promise<string | null> | null = null;

const toBase64 = (bytes: ArrayBuffer): string => {
  const view = new Uint8Array(bytes);
  let binary = "";
  /* In chunks: String.fromCharCode(...all) on a 110 KB font overflows the
     call stack in every browser, and does it only on the Arabic path, so
     it would be found by a customer rather than by us. */
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

/**
 * Fetch the font once and keep it.
 *
 * Returns null if it cannot be had. The caller then prints the document in
 * English rather than failing: a quotation with no Arabic on it is worth
 * far more to the person waiting for it than no quotation at all.
 */
export async function loadArabicFont(): Promise<string | null> {
  if (cached) return cached;
  if (pending) return pending;
  pending = (async () => {
    try {
      const res = await fetch(FONT_URL);
      if (!res.ok) return null;
      cached = toBase64(await res.arrayBuffer());
      return cached;
    } catch {
      return null;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** Register the font on a document. Safe to call more than once. */
export function useArabicFont(pdf: jsPDF, base64: string): void {
  const files = (pdf as unknown as { getFileFromVFS?: (n: string) => string }).getFileFromVFS;
  if (typeof files === "function" && files.call(pdf, "naskh.ttf")) return;
  pdf.addFileToVFS("naskh.ttf", base64);
  pdf.addFont("naskh.ttf", ARABIC_FONT, "normal");
  pdf.addFont("naskh.ttf", ARABIC_FONT, "bold");
}

/** Only for the tests, which render many documents in one process. */
export function __setArabicFontForTest(base64: string | null): void {
  cached = base64;
}
