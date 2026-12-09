// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

/**
 * THE PANE MUST NOT GO BLANK WHILE THE DOCUMENT IS REDRAWN.
 *
 * REPORTED FAULT: "why screen is flickering while updating the quotation".
 * It was: pointing the one <iframe> at the next blob URL tore down the PDF
 * viewer inside it, and the pane showed the viewer's empty backdrop until
 * the new document had loaded — about a fifth of a second, on every edit.
 * Measured by screenshotting the pane every 80ms through one keystroke:
 * two frames at a mean brightness of 41, against 215 either side.
 *
 * So the test that matters is the third one here: while a new document is
 * loading, the frame the user is looking at still points at the old one.
 */

const build = vi.fn();
vi.mock("./deliver", () => ({
  buildPdf: (...args: unknown[]) => build(...args),
  previewPdf: vi.fn(),
}));
vi.mock("../../data/platform", () => ({ isNativeApp: () => false }));

const { PdfPane } = await import("./PdfPane");

let minted = 0;

beforeEach(() => {
  vi.useFakeTimers();
  minted = 0;
  build.mockReset();
  build.mockImplementation(() => ({ filename: "q.pdf", base64: "", blob: new Blob(["pdf"]) }));
  URL.createObjectURL = vi.fn(() => `blob:doc-${++minted}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

/** Two documents that differ, and a copy of the first that only differs by
    object identity — which is what every keystroke in the editor produces. */
const DOC_A = { title: "QUOTATION", number: "TZ/QT/2627/0001" };
const DOC_B = { title: "QUOTATION", number: "TZ/QT/2627/0002" };
const copyOf = (doc: object) => JSON.parse(JSON.stringify(doc)) as typeof DOC_A;

const opts = (model: object, rows: unknown[] = []) =>
  ({ model, rows } as unknown as Parameters<typeof PdfPane>[0]);

const frames = (c: HTMLElement) => Array.from(c.querySelectorAll("iframe"));
const visible = (c: HTMLElement) => frames(c).find((f) => !f.className.includes("pdf-pane-frame-back"));
/** The frame holding the nth document drawn. Before the first load BOTH
    frames are hidden — there is nothing to show yet — so "the hidden one"
    is not a way to find anything. */
const holding = (c: HTMLElement, n: number) =>
  frames(c).find((f) => f.getAttribute("src")?.startsWith(`blob:doc-${n}`))!;

/** Settle the debounce and let the effect run. */
const settle = () => act(() => { vi.advanceTimersByTime(500); });

/** A frame finishes loading AND the viewer inside it is given time to
    paint — the pane waits before showing it, which is the whole reason the
    second flicker went away. */
const arrives = (f: HTMLIFrameElement) => act(() => {
  fireEvent.load(f);
  vi.advanceTimersByTime(400);
});

describe("the document preview", () => {
  it("draws into a hidden frame and shows it only once it has loaded", () => {
    const { container } = render(<PdfPane {...opts(DOC_A)} />);

    /* Nothing is drawn until the typing stops. */
    expect(build).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Drawing the document…");

    settle();
    expect(build).toHaveBeenCalledTimes(1);

    /* The document is in a frame, but not the visible one yet. */
    const loading = holding(container, 1);
    expect(loading).toBeTruthy();
    expect(loading.className).toContain("pdf-pane-frame-back");
    expect(container.textContent).toContain("Drawing the document…");

    arrives(loading);

    expect(loading.className).not.toContain("pdf-pane-frame-back");
    expect(container.textContent).not.toContain("Drawing the document…");
  });

  it("waits after the load event before showing a frame", () => {
    /* The second flicker, and the subtler one. An iframe's load event fires
       when the document shell exists, not when the PDF viewer inside it has
       painted — 13ms after the src changed, measured. Swapping on load
       alone showed the NEW frame's empty backdrop instead of the old one's,
       so the blank moved rather than went. */
    const { container, rerender } = render(<PdfPane {...opts(DOC_A)} />);
    settle();
    arrives(holding(container, 1));
    const first = visible(container)!;

    rerender(<PdfPane {...opts(DOC_B)} />);
    settle();
    const second = holding(container, 2);

    act(() => { fireEvent.load(second); });
    expect(visible(container)).toBe(first);   // loaded, but not painted yet

    act(() => { vi.advanceTimersByTime(400); });
    expect(visible(container)).toBe(second);
  });

  it("does not redraw when an edit changes nothing the document prints", () => {
    const { container, rerender } = render(<PdfPane {...opts(DOC_A)} />);
    settle();
    arrives(holding(container, 1));
    expect(build).toHaveBeenCalledTimes(1);
    const src = visible(container)!.getAttribute("src");

    /* A fresh object with identical contents — one keystroke in a field the
       PDF does not carry. The effect re-arms; the render must not happen. */
    rerender(<PdfPane {...opts(copyOf(DOC_A))} />);
    settle();

    expect(build).toHaveBeenCalledTimes(1);
    expect(visible(container)!.getAttribute("src")).toBe(src);
  });

  it("keeps the old document on screen while the new one loads", () => {
    const { container, rerender } = render(<PdfPane {...opts(DOC_A)} />);
    settle();
    const first = holding(container, 1);
    arrives(first);
    expect(visible(container)).toBe(first);

    /* A real edit. */
    rerender(<PdfPane {...opts(DOC_B)} />);
    settle();
    expect(build).toHaveBeenCalledTimes(2);

    /* THE POINT OF ALL OF THIS: the new document is loading in the other
       frame, and the one on screen has not moved, been re-pointed or been
       emptied. No blank, no flicker. */
    expect(visible(container)).toBe(first);
    expect(first.getAttribute("src")).toContain("blob:doc-1");
    const second = holding(container, 2);
    expect(second).not.toBe(first);
    expect(second.getAttribute("src")).toContain("blob:doc-2");

    /* And it takes over only when it is ready. */
    arrives(second);
    expect(visible(container)).toBe(second);
  });

  it("alternates frames, so neither is ever re-pointed while it is showing", () => {
    const { container, rerender } = render(<PdfPane {...opts(DOC_A)} />);
    settle();
    const a = holding(container, 1);
    arrives(a);

    rerender(<PdfPane {...opts(DOC_B)} />);
    settle();
    const b = holding(container, 2);
    arrives(b);
    expect(visible(container)).toBe(b);

    /* Third document goes back into the first frame, which is now hidden. */
    rerender(<PdfPane {...opts({ ...DOC_A, number: "TZ/QT/2627/0003" })} />);
    settle();
    expect(visible(container)).toBe(b);
    expect(holding(container, 3)).toBe(a);
    expect(a.className).toContain("pdf-pane-frame-back");
  });

  it("keeps the last good document on screen when one cannot be drawn", () => {
    const { container, rerender } = render(<PdfPane {...opts(DOC_A)} />);
    settle();
    const first = holding(container, 1);
    arrives(first);

    build.mockImplementationOnce(() => { throw new Error("Nothing to draw."); });
    rerender(<PdfPane {...opts(DOC_B)} />);
    settle();

    expect(container.textContent).toContain("Nothing to draw.");
    expect(visible(container)).toBe(first);
    expect(first.getAttribute("src")).toContain("blob:doc-1");
  });
});
