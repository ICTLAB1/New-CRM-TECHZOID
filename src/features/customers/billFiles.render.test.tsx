// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

/**
 * The invoices uploaded for a customer, reachable from that customer.
 *
 * REPORTED: an invoice uploaded and sent from a customer's account "must be
 * stored too and can be downloaded", with a preview. It was stored the
 * whole time — on the BILL it raises, which is the right home for it. What
 * was missing was any way back to it from the account it was uploaded on:
 * that tab lists attachments for `customer`, and the file is on
 * `payment_bill`.
 */

const listForMany = vi.fn();
const urlFor = vi.fn();

vi.mock("../../data/attachments", () => ({
  listAttachmentsForMany: (...a: unknown[]) => listForMany(...a),
  attachmentUrl: (...a: unknown[]) => urlFor(...a),
  attachmentsAvailable: () => true,
}));

vi.mock("../attachments/AttachmentsPanel", () => ({
  AttachmentPreview: ({ attachment }: { attachment: { name: string } }) => (
    <div data-testid="preview">previewing {attachment.name}</div>
  ),
}));

import { BillFilesPanel } from "./BillFilesPanel";

const file = (over: Record<string, unknown> = {}) => ({
  id: "a1", ownerId: "u1", uploadedById: "u1", recordType: "payment_bill", recordId: "b1",
  path: "p", name: "TZ-INV-0042.pdf", mime: "application/pdf", size: 24000,
  uploadedBy: "Abhinav", kind: "Invoice", note: "", createdAt: "2026-12-11",
  ...over,
});

beforeEach(() => { listForMany.mockReset(); urlFor.mockReset(); });
afterEach(cleanup);

describe("the invoices uploaded for a customer", () => {
  it("lists the file attached to the customer's bill", async () => {
    listForMany.mockResolvedValue([file()]);
    render(<BillFilesPanel billIds={["b1"]} />);
    await waitFor(() => expect(screen.getByText(/TZ-INV-0042\.pdf/)).toBeTruthy());
    expect(listForMany).toHaveBeenCalledWith("payment_bill", ["b1"]);
  });

  it("offers both a preview and a download for a PDF", async () => {
    listForMany.mockResolvedValue([file()]);
    render(<BillFilesPanel billIds={["b1"]} />);
    await waitFor(() => expect(screen.getByText("Preview")).toBeTruthy());
    expect(screen.getByText("Download")).toBeTruthy();
  });

  /* A .zip has nothing to show in a frame. Offering "Preview" on one is a
     button that can only disappoint. */
  it("offers only a download for something it cannot show", async () => {
    listForMany.mockResolvedValue([file({ name: "scans.zip", mime: "application/zip" })]);
    render(<BillFilesPanel billIds={["b1"]} />);
    await waitFor(() => expect(screen.getByText("Download")).toBeTruthy());
    expect(screen.queryByText("Preview")).toBeNull();
  });

  /* THE ONE THAT MATTERS. A customer with no bills must ask for nothing:
     `in ()` is not an empty result, it is every bill file in the business,
     and one customer's invoice shown under another's name is a leak that
     looks completely ordinary on screen. */
  it("asks for nothing at all when the customer has no bills", async () => {
    render(<BillFilesPanel billIds={[]} />);
    await waitFor(() => expect(screen.getByText(/No invoice files yet/)).toBeTruthy());
    expect(listForMany).not.toHaveBeenCalled();
  });

  it("says nothing is there only when it managed to look", async () => {
    listForMany.mockRejectedValue(new Error("network"));
    render(<BillFilesPanel billIds={["b1"]} />);
    await waitFor(() => expect(screen.getByText(/could not be read/)).toBeTruthy());
    expect(screen.queryByText(/No invoice files yet/)).toBeNull();
  });

  it("does not claim a file is missing while it is still loading", () => {
    listForMany.mockReturnValue(new Promise(() => {}));
    render(<BillFilesPanel billIds={["b1"]} />);
    expect(screen.queryByText(/No invoice files yet/)).toBeNull();
    expect(screen.getByText(/Loading the invoices/)).toBeTruthy();
  });

  it("reads every one of the customer's bills, not just the first", async () => {
    listForMany.mockResolvedValue([]);
    render(<BillFilesPanel billIds={["b1", "b2", "b3"]} />);
    await waitFor(() => expect(listForMany).toHaveBeenCalled());
    expect(listForMany.mock.calls[0]?.[1]).toEqual(["b1", "b2", "b3"]);
  });
});
