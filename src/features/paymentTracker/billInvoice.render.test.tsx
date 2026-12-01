// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BillInvoice } from "./BillInvoice";
import { ToastProvider } from "../../components/Toast";
import * as attachments from "../../data/attachments";
import type { Attachment } from "../../domain/attachments/files";

/**
 * The invoice shown on a Payment Tracker bill.
 *
 * All names and figures invented.
 *
 * The one rule here that is not obvious: the attachment is owned by the
 * BILL'S owner, not by whoever is attaching it. `attachments` and
 * `payment_bills` carry the same row-level rule — is_member AND (owner is
 * you OR you are privileged) — so filing the file under the uploader is
 * how an Admin helpfully attaching an invoice to a colleague's bill makes
 * it invisible to that colleague, on their own bill, with no error
 * anywhere.
 */

const file = (over: Partial<Attachment> = {}): Attachment => ({
  id: "att-1", ownerId: "u-sales", recordType: "payment_bill", recordId: "bill-1",
  path: "u-sales/payment_bill/bill-1/x-invoice.pdf", name: "TZ-0151.pdf",
  mime: "application/pdf", size: 48_000, uploadedBy: "Rohan Mehta", kind: "Invoice",
  note: "", createdAt: "2026-12-01T00:00:00Z", ...over,
});

let uploaded: Parameters<typeof attachments.uploadAttachment>[0][] = [];

beforeEach(() => {
  uploaded = [];
  vi.spyOn(attachments, "attachmentsAvailable").mockReturnValue(true);
  vi.spyOn(attachments, "uploadAttachment").mockImplementation(async (o) => {
    uploaded.push(o);
    return file() as never;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/* An ADMIN looking at a bill owned by somebody else — the only situation
   in which the uploader and the bill's owner differ. */
const show = (currentUser = { id: "u-admin", name: "Asha Verma" }) =>
  render(
    <ToastProvider>
      <BillInvoice billId="bill-1" ownerId="u-sales" currentUser={currentUser} />
    </ToastProvider>,
  );

const pick = (name = "TZ-0151.pdf") => {
  const f = new File(["x"], name, { type: "application/pdf" });
  Object.defineProperty(f, "size", { value: 48_000 });
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [f], configurable: true });
  fireEvent.change(input);
};

describe("the invoice on a bill", () => {
  it("shows the attached invoice, with a way to open it", async () => {
    vi.spyOn(attachments, "listAttachments").mockResolvedValue([file()]);
    show();
    expect(await screen.findByText("TZ-0151.pdf")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
  });

  it("offers to attach one when the bill has none", async () => {
    vi.spyOn(attachments, "listAttachments").mockResolvedValue([]);
    show();
    expect(await screen.findByText(/No invoice is attached/)).toBeTruthy();
  });

  it("FILES THE UPLOAD UNDER THE BILL'S OWNER, NOT THE UPLOADER", async () => {
    /* An Admin attaching an invoice to a salesperson's bill. Filed under
       the Admin, the row is invisible to the person who owns the bill —
       they open their own bill and the invoice is simply not there, with
       nothing anywhere saying why. */
    vi.spyOn(attachments, "listAttachments").mockResolvedValue([]);
    show({ id: "u-admin", name: "Asha Verma" });
    await screen.findByText(/No invoice is attached/);
    pick();
    await waitFor(() => expect(uploaded).toHaveLength(1));
    expect(uploaded[0]!.ownerId).toBe("u-sales");
    /* And still uploaded AS the Admin: the storage path and the row's
       uploader are who actually did it, which is what the insert policy
       checks and what the delete policy later reads. */
    expect(uploaded[0]!.uploaderId).toBe("u-admin");
    expect(uploaded[0]!.uploadedBy).toBe("Asha Verma");
    expect(uploaded[0]!.recordType).toBe("payment_bill");
    expect(uploaded[0]!.recordId).toBe("bill-1");
  });

  it("STILL SHOWS THE BILL WHEN THE FILES CANNOT BE LISTED", async () => {
    /* Taking the panel down because an extra could not be fetched would
       hide the figures somebody opened it for. */
    vi.spyOn(attachments, "listAttachments").mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByText(/No invoice is attached/)).toBeTruthy();
  });

  it("says why a file was refused rather than failing silently", async () => {
    vi.spyOn(attachments, "listAttachments").mockResolvedValue([]);
    show();
    await screen.findByText(/No invoice is attached/);
    const f = new File(["x"], "notes.exe", { type: "application/octet-stream" });
    Object.defineProperty(f, "size", { value: 2000 });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [f], configurable: true });
    fireEvent.change(input);
    expect(await screen.findByText(/can't be attached/)).toBeTruthy();
    expect(uploaded).toHaveLength(0);
  });

  it("shows nothing at all where there is nowhere to put a file", async () => {
    /* Demo mode has no file store. An "Attach invoice" button that always
       fails is worse than no button. */
    vi.spyOn(attachments, "attachmentsAvailable").mockReturnValue(false);
    const list = vi.spyOn(attachments, "listAttachments").mockResolvedValue([]);
    const { container } = show();
    expect(container.querySelector(".pt-section-title")).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });
});
