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
 * ── WHAT IT COSTS, AND WHY THAT IS ACCEPTABLE ────────────────────────
 *
 * Rendering a PDF is heavier than re-rendering React, so it is debounced:
 * typing a product name does not build twenty documents. The pane shows
 * the last good render while the next is on its way, rather than going
 * blank, because a flashing pane while someone types is worse than one
 * that is a third of a second behind.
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

export function PdfPane(opts: RenderOptions) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const native = isNativeApp();

  /* The URL currently shown, so it can be revoked once its replacement is
     on screen rather than the moment it is superseded — revoking the one
     the frame is still displaying blanks the pane for a frame. */
  const showing = useRef("");

  useEffect(() => {
    if (native) return undefined;
    let cancelled = false;

    const timer = setTimeout(() => {
      try {
        const { blob } = buildPdf(opts);
        if (cancelled) return;
        const next = URL.createObjectURL(blob);
        const previous = showing.current;
        showing.current = next;
        setUrl(next);
        setError("");
        /* After the swap, not before. */
        if (previous) setTimeout(() => URL.revokeObjectURL(previous), 1_000);
      } catch (err) {
        /* A document that cannot be drawn is worth saying so about, and
           worth keeping the last good one on screen for: the editor is
           still usable and the reason is visible. */
        if (!cancelled) setError(err instanceof Error ? err.message : "This document could not be drawn.");
      }
    }, SETTLE_MS);

    return () => { cancelled = true; clearTimeout(timer); };
    /* Rebuilt whenever the document changes. The model is derived fresh on
       every edit, so identity is the right trigger. */
  }, [opts.model, opts.rows, opts.images, native]);

  useEffect(() => () => {
    if (showing.current) URL.revokeObjectURL(showing.current);
  }, []);

  if (native) {
    return (
      <div className="pdf-pane pdf-pane-native">
        <p className="muted">The document opens in a viewer on this device.</p>
        <button type="button" className="btn" onClick={() => previewPdf(opts)}>Open the PDF</button>
      </div>
    );
  }

  return (
    <div className="pdf-pane">
      {error ? <p className="pdf-pane-error">{error}</p> : null}
      {url ? (
        /* `#toolbar=0` asks the built-in viewers to drop their chrome; the
           ones that ignore it are no worse than before. A title is set
           because a frame with none is announced as "frame" and nothing
           else by a screen reader. */
        <iframe className="pdf-pane-frame" src={`${url}#toolbar=0&navpanes=0&view=FitH`} title="Document preview" />
      ) : (
        <p className="muted">Drawing the document…</p>
      )}
    </div>
  );
}
