// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { AttachmentsPanel } from "./AttachmentsPanel";

/**
 * REPORTED, with a screenshot of a quotation's Files tab: "when attaching a
 * file here, it is not getting attached."
 *
 * The file input is hidden and clicked through a ref. If React throws that
 * input away and builds a new one while the operating system's file dialog
 * is still open, the dialog is left pointing at an element no longer in the
 * page: choosing a file fires `change` on a detached node, nothing hears
 * it, and the panel sits there saying "Nothing attached yet". No error, no
 * network request, nothing in any log — the single hardest shape of bug to
 * report, which is why it was reported as simply not working.
 *
 * These tests fix the input's IDENTITY across a re-render. That is the
 * property that was broken and the one that matters; where the wrapper
 * component is declared is merely how it got broken.
 */

vi.mock("../../data/attachments", () => ({
  attachmentsAvailable: () => true,
  listAttachments: async () => [],
  attachmentUrl: async () => "blob:x",
  removeAttachment: async () => {},
  uploadAttachment: async () => ({}),
}));

afterEach(cleanup);

const mount = () =>
  render(
    <ToastProvider>
      <AttachmentsPanel
        recordType="quotation"
        recordId="q1"
        ownerId="u1"
        currentUser={{ id: "u1", name: "Kuldeep Singh", role: "Admin" }}
      />
    </ToastProvider>,
  );

/* The drop zone is the element with the dashed border; it has no text of
   its own to query by, and the Empty inside it is a component whose markup
   is not this test's business. */
const dropZone = (): HTMLElement => {
  const el = document.querySelector('div[style*="dashed"]');
  if (!el) throw new Error("no drop zone in the panel");
  return el as HTMLElement;
};

const fileInput = (): HTMLInputElement => {
  const el = document.querySelector('input[type="file"]');
  if (!el) throw new Error("no file input in the panel");
  return el as HTMLInputElement;
};

describe("the hidden file input survives a re-render", () => {
  it("is the very same DOM node after the panel redraws", () => {
    mount();
    const before = fileInput();

    /* Any state change at all. Dragging is the cheapest to trigger, but the
       panel re-renders constantly in real use — the editor autosaves, the
       Arabic typeface finishes loading, a toast appears. The dialog does
       not have to be open for long. */
    fireEvent.dragOver(dropZone());
    fireEvent.dragLeave(dropZone());

    expect(fileInput()).toBe(before);
  });

  it("still delivers the file picked after that redraw", () => {
    mount();
    fireEvent.dragOver(dropZone());

    const file = new File(["hello"], "po-4471.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput(), { target: { files: [file] } });

    /* The panel asks what the document IS before any byte moves, so the
       proof that the pick was heard is that question appearing. */
    expect(screen.getByText(/What is this document\?/i)).toBeTruthy();
    expect(screen.getByText(/po-4471\.pdf/)).toBeTruthy();
  });
});
