// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UploadInvoiceFlow } from "./UploadInvoiceFlow";
import { ToastProvider } from "../../components/Toast";
import * as tracker from "../../data/paymentTracker";
import * as attachments from "../../data/attachments";
import type { WonDeal } from "../../domain/paymentTracker/fromWonDeal";

/**
 * Uploading an invoice that already exists, from a won deal.
 *
 * All names, numbers and figures invented.
 *
 * The point of the feature is that the FILE IS KEPT. Reading an invoice to
 * fill in a bill was already possible on the tracker; what was missing is
 * any copy of the document afterwards, which for a bill raised in Tally is
 * the only copy that will ever exist. So most of what is asserted here is
 * about the attachment, and about the order the two writes happen in.
 */

const DEAL: WonDeal = {
  customerId: "cust-7",
  customerName: "Ridgeway Components",
  number: "TZ/Q/26-27/0042",
  amount: 141600,
  currency: "INR",
  contactName: "Priya Nair",
  email: "priya@example.invalid",
  phone: "9811000001",
};

const CUSTOMERS = [{ id: "cust-7", company: "Ridgeway Components", contact: "Priya Nair" }];

const pdf = (name = "invoice.pdf", size = 40_000) => {
  const f = new File(["x"], name, { type: "application/pdf" });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

const SCAN = {
  invoiceNo: "TZ/26-27/0151",
  invoiceDate: "2026-11-20",
  customerName: "Ridgeway Components",
  customerGstin: "",
  contactName: "Priya Nair",
  email: "priya@example.invalid",
  phone: "9811000001",
  amount: 141600,
  currency: "INR",
  creditDays: 45,
  dueDate: "",
  poNumber: "PO-8812",
  notes: "",
};

let saved: tracker.PaymentBill[] = [];
let uploaded: Parameters<typeof attachments.uploadAttachment>[0][] = [];

beforeEach(() => {
  saved = [];
  uploaded = [];
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(attachments, "attachmentsAvailable").mockReturnValue(true);
  vi.spyOn(tracker, "saveBill").mockImplementation(async (b) => { saved.push(b); return b; });
  vi.spyOn(attachments, "uploadAttachment").mockImplementation(async (o) => {
    uploaded.push(o);
    return { id: "att-1" } as never;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const show = (over: Partial<Parameters<typeof UploadInvoiceFlow>[0]> = {}) =>
  render(
    <ToastProvider>
      <UploadInvoiceFlow
        open
        deal={DEAL}
        customers={CUSTOMERS}
        currentUser={{ id: "u1", name: "Rohan Mehta" }}
        companyId="co1"
        sellerNames={["TechZoid Technologies"]}
        onClose={vi.fn()}
        {...over}
      />
    </ToastProvider>,
  );

/**
 * Pick a file and wait for the filled-in bill to appear.
 *
 * WAITS ON THE BILL FORM'S OWN BANNER, not on role="dialog". The file
 * picker is a dialog too, so findByRole resolved instantly against the
 * step BEFORE the scan and every assertion then ran on the wrong screen —
 * passing or failing for reasons that had nothing to do with the code.
 */
async function choose(file = pdf()) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
  await screen.findByText(/^Read from /);
  return screen.getByRole("dialog");
}

describe("uploading an invoice a won deal already has", () => {
  it("READS THE FILE AND SHOWS THE BILL FOR CHECKING, saving nothing yet", async () => {
    /* What this produces is a demand for money with a date on it, read off
       a PDF by a machine. It gets looked at before it exists. */
    vi.spyOn(tracker, "scanInvoice").mockResolvedValue({ fileName: "invoice.pdf", fields: SCAN });
    show();
    const dialog = await choose();
    expect(await within(dialog).findByDisplayValue("TZ/26-27/0151")).toBeTruthy();
    expect(saved).toEqual([]);
    expect(uploaded).toEqual([]);
  });

  it("KEEPS THE FILE AGAINST THE BILL, which is the whole point", async () => {
    /* A bill raised in Tally has no document in this CRM to redraw. If the
       upload is only read and then dropped, nobody chasing the money can
       ever see what the customer was sent. */
    vi.spyOn(tracker, "scanInvoice").mockResolvedValue({ fileName: "invoice.pdf", fields: SCAN });
    show();
    const dialog = await choose();
    /* The bill will not file until somebody says whether it is paid or
       on credit — see paidOnUpload.render.test.tsx. These three are
       about the FILE being kept against the bill, so they answer it the
       ordinary way and carry on. */
    fireEvent.click(within(dialog).getByRole("button", { name: /^On credit$/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Add bill/ }));

    await waitFor(() => expect(uploaded).toHaveLength(1));
    expect(saved).toHaveLength(1);
    expect(uploaded[0]!.recordType).toBe("payment_bill");
    /* Against THIS bill, not some other id — otherwise the file is stored
       and never found again. */
    expect(uploaded[0]!.recordId).toBe(saved[0]!.id);
    /* Owned by the bill's owner, so exactly the people who can see the
       bill can see the file: the two tables carry the same rule.

       This assertion cannot fail in THIS flow and is kept only as a
       statement of the rule: the bill is created by whoever is uploading,
       so bill.ownerId and currentUser.id are the same value here and
       swapping them changes nothing. Where they genuinely differ — an
       Admin attaching to a colleague's bill — is BillInvoice, and that is
       where it is actually tested. */
    expect(uploaded[0]!.ownerId).toBe(saved[0]!.ownerId);
    expect(uploaded[0]!.kind).toBe("Invoice");
  });

  it("TAKES THE CUSTOMER FROM THE DEAL, not from the scanned name", async () => {
    vi.spyOn(tracker, "scanInvoice").mockResolvedValue({
      fileName: "invoice.pdf",
      fields: { ...SCAN, customerName: "Some Other Pvt Ltd" },
    });
    show();
    const dialog = await choose();
    /* The bill will not file until somebody says whether it is paid or
       on credit — see paidOnUpload.render.test.tsx. These three are
       about the FILE being kept against the bill, so they answer it the
       ordinary way and carry on. */
    fireEvent.click(within(dialog).getByRole("button", { name: /^On credit$/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Add bill/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.customerId).toBe("cust-7");
    expect(saved[0]!.customerName).toBe("Ridgeway Components");
  });

  it("WARNS WHEN THE INVOICE AND THE DEAL NAME DIFFERENT MONEY", async () => {
    /* Either a part bill or the wrong file. Both want a human. */
    vi.spyOn(tracker, "scanInvoice").mockResolvedValue({
      fileName: "invoice.pdf",
      fields: { ...SCAN, amount: 118000 },
    });
    show();
    const dialog = await choose();
    expect(await within(dialog).findByText(/Part bill, or the wrong file/)).toBeTruthy();
  });

  it("SAYS SO WHEN NOTHING COULD BE READ, rather than looking filled in", async () => {
    /* Every figure then came from the deal and needs typing over, not a
       glance — which is a different job and has to be described as one. */
    vi.spyOn(tracker, "scanInvoice").mockResolvedValue({ fileName: "photo.jpg", error: "Too blurry to read." });
    show();
    const dialog = await choose(pdf("photo.pdf"));
    expect(await within(dialog).findByText(/could not be read/)).toBeTruthy();
    /* And it is still usable: a bill seeded from the deal beats sending
       somebody back to type it from scratch. */
    expect(within(dialog).getByDisplayValue("Ridgeway Components")).toBeTruthy();
  });

  it("KEEPS THE BILL WHEN THE FILE WILL NOT UPLOAD, and says the file failed", async () => {
    /* The bill is what chases the money. A bill with no file is worth far
       more than neither, so a failed upload is reported, not rolled back. */
    vi.spyOn(tracker, "scanInvoice").mockResolvedValue({ fileName: "invoice.pdf", fields: SCAN });
    vi.spyOn(attachments, "uploadAttachment").mockRejectedValue(new Error("The bucket is full."));
    show();
    const dialog = await choose();
    /* The bill will not file until somebody says whether it is paid or
       on credit — see paidOnUpload.render.test.tsx. These three are
       about the FILE being kept against the bill, so they answer it the
       ordinary way and carry on. */
    fireEvent.click(within(dialog).getByRole("button", { name: /^On credit$/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Add bill/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(await screen.findByText(/could not be attached.*bucket is full/i)).toBeTruthy();
  });

  it("REFUSES A FILE IT COULD NEVER STORE BEFORE READING IT", async () => {
    /* The reader takes files the attachment store will not. Checking after
       the scan means waiting for a read whose result could never be saved. */
    const scan = vi.spyOn(tracker, "scanInvoice").mockResolvedValue({ fileName: "x", fields: SCAN });
    show();
    const huge = pdf("huge.pdf", 99 * 1024 * 1024);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [huge], configurable: true });
    fireEvent.change(input);
    expect(await screen.findByText(/limit is/i)).toBeTruthy();
    expect(scan).not.toHaveBeenCalled();
  });
});
