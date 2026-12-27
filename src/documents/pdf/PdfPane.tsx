import { useEffect, useRef, useState } from "react";
import { buildPdf, previewPdf } from "./deliver";
import type { RenderOptions } from "./render";
import { isNativeApp } from "../../data/platform";

/**
 * The document, as a PDF, in the editor.
 *
 * ── WHY THIS IS NOT AN HTML PREVIEW ──────────────────────────────────
 *
 * It used to be: src/documents/preview/DocumentPreview.tsx drew the whole
 * document a second time in HTML, beside the jsPDF renderer that draws the
 * file the customer actually receives. Two implementations of one document,
 * kept in step by hand.
 *
 * They did not stay in step. The quotation was redesigned in the renderer
 * and the HTML preview was left behind, so the editor spent a day showing
 * a layout that no longer existed anywhere else — which is worse than
 * showing an old one, because it is a preview of something that will not
 * be sent.
 *
 * So the preview IS the file now. Same buildPdf() that attaches it to the
 * email and saves it to disk, so what is on screen is byte-for-byte what
 * leaves. This class of bug cannot happen again, because there is nothing
 * left to drift from.
 *
 * ── WHY THERE ARE TWO FRAMES ─────────────────────────────────────────
 *
 * Reported as "the screen is flickering while updating the quotation", and
 * it was: every edit turned the whole pane dark for about a fifth of a
 * second.
 *
 * The first cut of this file kept the last good blob URL in a ref and
 * claimed that meant the pane "shows the last good render while the next
 * is on its way, rather than going blank". That was wrong, and measurably
 * so — screenshotting the pane every 80ms through one edit caught two
 * consecutive frames at a mean brightness of 41 against 215 either side.
 * Holding the old URL in a variable does nothing, because pointing an
 * <iframe> at a new src tears down the PDF viewer inside it and builds a
 * new one, and the viewer's empty backdrop is what you see meanwhile.
 *
 * A frame that is loading cannot be made not to blank. So the one you are
 * looking at is never the one that is loading: there are two, in fixed
 * positions, and the new document loads in whichever is currently hidden.
 * Once it is ready the two swap over — a class name, no reload, nothing
 * to see.
 *
 * "Ready" is the load event PLUS a settle, and the settle is not a nicety:
 * swapping on load alone moved the blank rather than removing it, because
 * load fires well before the PDF viewer has painted. SWAP_MS below carries
 * the measurements.
 *
 * Both frames are rendered always, and never moved or re-keyed. Moving an
 * iframe in the DOM reloads it, which would put the blank straight back.
 *
 * ── AND WHY IT OFTEN DOES NOT REBUILD AT ALL ─────────────────────────
 *
 * The model is rebuilt on every keystroke, so identity cannot say whether
 * anything on the page changed — typing in a field the PDF does not print
 * used to cost a full render and a frame swap. The debounced build now
 * compares what the renderer is actually given, and a document that would
 * come out the same is not drawn again.
 *
 * That comparison is on the INPUT, not the output: two renders of one
 * document are not byte-identical, because jsPDF stamps each with the time
 * it was made.
 *
 * ── AND WHERE IT CANNOT BE SHOWN ─────────────────────────────────────
 *
 * An Android WebView has no PDF viewer, so an inline frame there renders
 * nothing at all. The pane is already hidden on a phone — a scaled A4 page
 * is unreadable at that width — but a tablet running the native app would
 * reach this, and a blank rectangle is not an acceptable answer. There it
 * offers to open the document instead, which hands it to a viewer that can
 * read it.
 */

/** How long to wait after the last keystroke before building again. */
const SETTLE_MS = 400;

/**
 * How long after a frame's load event to wait before showing it.
 *
 * NOT A GUESS, and not a politeness. An <iframe>'s load event fires when
 * the document shell is there, not when the PDF viewer inside it has
 * painted — measured at 13ms after the src changed, for a document that
 * takes an order of magnitude longer to appear. Swapping on load alone put
 * the flicker straight back, one frame later in the sequence: the pane
 * showed the new frame's empty backdrop instead of the old one's.
 *
 * Swept in a real browser, screenshotting the pane every 45ms through an
 * edit: 0ms leaves a dark frame, 150ms and over leave none. This is 150
 * with margin, because the figure belongs to one machine and one document
 * and a slower machine or a fifty-line quotation will want longer.
 *
 * It costs a quarter-second before an edit shows. If it is ever too short
 * the result is the old flicker, rarely — not a stuck or empty pane.
 */
const SWAP_MS = 250;

/** `#toolbar=0` asks the built-in viewers to drop their chrome; the ones
    that ignore it are no worse than before. */
const VIEWER = "#toolbar=0&navpanes=0&view=FitH";

type Slot = "a" | "b";
const other = (slot: Slot): Slot => (slot === "a" ? "b" : "a");

/**
 * What the renderer will be given, as a string that can be compared.
 *
 * Computed inside the debounce, never on every render: the model carries
 * the signature image and the seal as data URIs, and there is no reason to
 * walk those while somebody is typing.
 */
export function renderSignature(opts: RenderOptions): string {
  try {
    /* THE ARABIC FLAG BELONGS IN HERE. Without it, ticking the box
       changed nothing the signature could see, so the pane kept showing
       the English draw and the switch looked broken. As a boolean, not
       the font itself: the typeface is 114 KB of base64 and walking it
       on every keystroke to compare it with itself is pure waste. */
    return JSON.stringify([opts.model, opts.rows, opts.images, !!opts.arabicFont]);
  } catch {
    /* A model that will not stringify (a cycle, a BigInt) is not a reason
       to stop previewing. An empty key never matches the last one, so it
       falls back to drawing every time. */
    return "";
  }
}

export function PdfPane(opts: RenderOptions) {
  const [urls, setUrls] = useState<Record<Slot, string>>({ a: "", b: "" });
  const [front, setFront] = useState<Slot>("a");
  const [error, setError] = useState("");
  const native = isNativeApp();

  /** The key of the document now drawn, so an edit that changes nothing
      the PDF prints does not redraw it. */
  const drawn = useRef("");
  /** Which slot the next document loads into — the one not being shown. */
  const back = useRef<Slot>("b");
  /** Read by the cleanup, which must not close over a stale `urls`. */
  const live = useRef<Record<Slot, string>>({ a: "", b: "" });
  /** Pending swaps, so unmounting mid-swap does not set state afterwards. */
  const swaps = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    if (native) return undefined;
    let cancelled = false;

    const timer = setTimeout(() => {
      const key = renderSignature(opts);
      if (key && key === drawn.current) return;

      let blob: Blob;
      try {
        ({ blob } = buildPdf(opts));
      } catch (err) {
        /* A document that cannot be drawn is worth saying so about, and
           worth keeping the last good one on screen for: the editor is
           still usable and the reason is visible. */
        if (!cancelled) setError(err instanceof Error ? err.message : "This document could not be drawn.");
        return;
      }
      if (cancelled) return;

      drawn.current = key;
      const slot = back.current;
      const stale = live.current[slot];
      const next = URL.createObjectURL(blob);
      live.current = { ...live.current, [slot]: next };
      setUrls((cur) => ({ ...cur, [slot]: next }));
      setError("");
      /* The URL leaving this slot was last shown two documents ago, so
         nothing is pointing at it any more. */
      if (stale) URL.revokeObjectURL(stale);
    }, SETTLE_MS);

    return () => { cancelled = true; clearTimeout(timer); };
    /* Re-armed whenever the editor hands down a new object. Whether the
       document actually changed is settled by renderSignature above. */
  }, [opts.model, opts.rows, opts.images, native]);

  useEffect(() => {
    const pending = swaps.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
      for (const url of Object.values(live.current)) if (url) URL.revokeObjectURL(url);
    };
  }, []);

  /** The hidden frame has loaded: give the viewer inside it time to paint,
      then show it and aim the next build at the one it replaces. */
  const ready = (slot: Slot) => {
    if (slot !== back.current || !urls[slot]) return;
    back.current = other(slot);
    const timer = setTimeout(() => setFront(slot), SWAP_MS);
    swaps.current.add(timer);
  };

  if (native) {
    return (
      <div className="pdf-pane pdf-pane-native">
        <p className="muted">The document opens in a viewer on this device.</p>
        <button type="button" className="btn" onClick={() => previewPdf(opts)}>Open the PDF</button>
      </div>
    );
  }

  const frame = (slot: Slot) => {
    const shown = slot === front && !!urls[slot];
    return (
      <iframe
        key={slot}
        className={`pdf-pane-frame${shown ? "" : " pdf-pane-frame-back"}`}
        src={urls[slot] ? `${urls[slot]}${VIEWER}` : "about:blank"}
        /* A frame with no title is announced as "frame" and nothing else;
           the one behind is not announced at all. */
        title={shown ? "Document preview" : ""}
        aria-hidden={!shown}
        tabIndex={shown ? 0 : -1}
        onLoad={() => ready(slot)}
      />
    );
  };

  return (
    <div className="pdf-pane">
      {error ? <p className="pdf-pane-error">{error}</p> : null}
      <div className="pdf-pane-stack">
        {frame("a")}
        {frame("b")}
        {urls[front] ? null : <p className="muted pdf-pane-waiting">Drawing the document…</p>}
      </div>
    </div>
  );
}
