/**
 * Open a file in a new tab when its URL is not known until after a
 * round trip.
 *
 * ── THE BUG THIS EXISTS FOR ──────────────────────────────────────────
 *
 * A browser allows `window.open` only while it can still see the click
 * that caused it. That permission does not survive an `await`: the
 * moment a handler goes to the network for a signed URL and comes back,
 * the call is an unprompted popup and is refused.
 *
 * It is refused SILENTLY. No exception is thrown, nothing is logged,
 * `window.open` simply answers null. Every "Open the PDF" button that
 * fetched a signed URL first therefore did nothing at all when pressed
 * — no tab, no error, no toast. Reported repeatedly as "the invoice
 * won't open" and "I can't click the button", and invisible from the
 * code, which reads perfectly well.
 *
 * `useArabic.ts` and `QuotationsScreen.previewSaved` already spell this
 * rule out and are careful to keep their `window.open` synchronous. The
 * uploaded-file openers were written later and were not, and nothing
 * connected the two.
 *
 * ── THE FIX ──────────────────────────────────────────────────────────
 *
 * Claim the tab on the click, while permission still exists, and point
 * it at the URL once that arrives. The tab opens blank for as long as
 * the fetch takes, which is why it says so.
 *
 * NOT `noopener`, which the direct calls all passed. With it the
 * browser returns null by specification and there is no handle left to
 * navigate — the flag and this technique cannot both be had. The
 * protection it bought is taken instead by clearing `opener` on the new
 * tab, which is what `noopener` does: the opened page, which is a
 * signed storage URL and not ours, cannot reach back into the CRM.
 *
 * AND WHEN THE TAB IS REFUSED ANYWAY, the caller is told. A popup
 * blocker set to refuse everything will refuse even this one, and the
 * old silence is the one outcome worth ruling out: a person who is told
 * their browser blocked it can fix it, and a person shown nothing files
 * the same bug again.
 */
export interface PendingTab {
  /** Send the tab to the URL that has now arrived. */
  go(url: string): void;
  /** Give up: close the blank tab so it is not left sitting there. */
  close(): void;
  /** False when the browser refused even the synchronous open. */
  readonly opened: boolean;
}

/** The message in the blank tab while the signed URL is being fetched. */
const WAITING =
  "<!doctype html><html><head><title>Opening…</title></head>"
  + "<body style=\"font:15px system-ui,sans-serif;color:#475569;"
  + "display:flex;align-items:center;justify-content:center;height:100vh;"
  + "margin:0\">Opening the file…</body></html>";

export function openPendingTab(open: typeof window.open = window.open.bind(window)): PendingTab {
  let tab: Window | null = null;
  try {
    tab = open("", "_blank");
  } catch {
    /* Some embedded webviews throw rather than answer null. Treated the
       same: the caller is told it did not open. */
    tab = null;
  }

  if (tab) {
    /* What `noopener` was for. Set before anything is written, so the
       document that lands here never has a window to reach back to. */
    try { tab.opener = null; } catch { /* already detached */ }
    try { tab.document.write(WAITING); tab.document.close(); } catch { /* fine */ }
  }

  return {
    opened: tab !== null,
    go(url: string) {
      /* `replace`, not an assignment: the blank waiting page must not sit
         in the tab's history, where Back would land on it. */
      try { tab?.location.replace(url); } catch { /* the user closed it */ }
    },
    close() {
      try { tab?.close(); } catch { /* the user closed it */ }
    },
  };
}

/** What to tell somebody whose browser refused the tab. */
export const POPUP_BLOCKED =
  "Your browser blocked the new tab. Allow pop-ups for this site and try again.";
