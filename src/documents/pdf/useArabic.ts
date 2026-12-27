import { useEffect, useState } from "react";
import { loadArabicFont } from "./arabicFont";

/**
 * Have the Arabic typeface in hand before anybody can ask for a PDF.
 *
 * WHY THIS IS A HOOK AND NOT AN AWAIT AT THE BUTTON. Rendering is
 * synchronous; fetching a font is not. The obvious fix — make the three
 * delivery functions async and await the font when the button is pressed
 * — breaks "Open PDF", because `window.open` after an await is no longer
 * attached to the click that caused it and the browser blocks it as a
 * popup. That failure would appear only on the Arabic path, only on the
 * first document of a session, and only in some browsers.
 *
 * So the font is fetched when the DOCUMENT OPENS, which is seconds before
 * anyone can click anything, and the render stays synchronous.
 *
 * `ready` is what stops the other silent failure: a click in the moment
 * before the font arrives would otherwise produce a perfectly ordinary
 * English PDF with no hint that the Arabic was dropped. The buttons wait
 * instead, and say they are waiting.
 *
 * A FONT THAT WILL NOT LOAD STILL LETS THE DOCUMENT OUT. loadArabicFont
 * answers null rather than throwing, `ready` goes true, and the PDF
 * prints in English. A quotation with no Arabic on it is worth more to
 * the person waiting for it than no quotation at all.
 */
export function useArabic(wanted: boolean): { font: string | null; ready: boolean } {
  const [font, setFont] = useState<string | null>(null);
  const [ready, setReady] = useState(!wanted);

  useEffect(() => {
    if (!wanted) {
      /* Nothing to wait for, and the font is cleared so a document that
         has just been switched back to English cannot keep printing
         Arabic from the last one. */
      setFont(null);
      setReady(true);
      return undefined;
    }
    let gone = false;
    setReady(false);
    loadArabicFont().then((f) => {
      if (gone) return;
      setFont(f);
      setReady(true);
    });
    return () => { gone = true; };
  }, [wanted]);

  return { font, ready };
}
