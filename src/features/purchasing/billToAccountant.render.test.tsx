// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * Filing a purchase invoice sends it to the accountant, by itself.
 *
 * ASKED FOR: "when purchase invoice is added here, it must automatically
 * go to kuldeep.k@techzoidtechnologies.com".
 *
 * Two things have to hold together, and they pull in opposite
 * directions. The invoice MUST go without anybody remembering to send
 * it — and a mail server having a bad afternoon must never undo the
 * filing, which is the record the accountant and the payables total both
 * hang off. So: the bill is saved first, the notice goes after, and a
 * failed notice is said out loud rather than swallowed.
 *
 * Every vendor, number and address below is invented.
 */

const saved = vi.fn();
const uploaded = vi.fn();

vi.mock("../../data/purchaseBills", async () => {
  const real = await vi.importActual<typeof import("../../data/purchaseBills")>("../../data/purchaseBills");
  return { ...real, savePurchaseBill: (b: unknown) => saved(b) };
});

vi.mock("../../data/attachments", () => ({
  attachmentsAvailable: () => true,
  uploadAttachment: (a: unknown) => uploaded(a),
}));

const { PurchaseBillDialog } = await import("./PurchaseBillDialog");
const { ToastProvider } = await import("../../components/Toast");

const order = {
  id: "po1",
  number: "TZ/PO/26-27/0007",
  vendorName: "TEST Supplies - ignore",
  vendorGstin: "07AAACT0000A1Z5",
  currency: "INR",
};

const pdf = new File(["%PDF-1.4 pretend"], "TS-5512.pdf", { type: "application/pdf" });

type Sent = {
  to: string; subject: string; message: string;
  attachment?: { base64: string; filename: string } | null;
};

const mount = (over: {
  sendEmail?: (r: Sent) => Promise<unknown>;
  settings?: Record<string, unknown>;
  withFile?: boolean;
} = {}) => {
  const sendEmail = vi.fn(over.sendEmail ?? (async () => ({ via: "microsoft" })));
  render(
    <ToastProvider>
    <PurchaseBillDialog
      open
      order={order}
      currentUser={{ id: "u1", name: "A Tester" }}
      companyId="co1"
      settings={over.settings}
      api={{ sendEmail } as never}
      onClose={vi.fn()}
    />
    </ToastProvider>,
  );

  fireEvent.change(screen.getByLabelText(/Their invoice number/i), { target: { value: "TS/26-27/5512" } });
  fireEvent.change(screen.getByLabelText(/Their invoice date/i), { target: { value: "2026-12-15" } });
  fireEvent.change(screen.getByLabelText(/Taxable value/i), { target: { value: "100000" } });
  fireEvent.change(screen.getByLabelText(/^IGST/i), { target: { value: "18000" } });
  fireEvent.change(screen.getByLabelText(/Invoice total/i), { target: { value: "118000" } });
  if (over.withFile !== false) {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [pdf], configurable: true });
    fireEvent.change(input);
  }
  return { sendEmail };
};

const file = () => fireEvent.click(screen.getByRole("button", { name: /File this invoice/i }));

beforeEach(() => {
  saved.mockReset();
  saved.mockImplementation(async (b: Record<string, unknown>) => ({ ...b, id: "bill1" }));
  uploaded.mockReset();
  uploaded.mockResolvedValue({ id: "att1" });
});
afterEach(cleanup);

describe("a filed purchase invoice reaches the accountant", () => {
  it("goes to the address asked for, without anybody pressing send", async () => {
    const { sendEmail } = mount();
    file();

    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    const sent = sendEmail.mock.calls[0]![0] as Sent;
    expect(sent.to).toBe("kuldeep.k@techzoidtechnologies.com");
    expect(sent.subject).toContain("TS/26-27/5512");
    expect(sent.message).toContain("Invoice total: ₹1,18,000");
  });

  it("carries the invoice file with it", async () => {
    const { sendEmail } = mount();
    file();

    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    const sent = sendEmail.mock.calls[0]![0] as Sent;
    expect(sent.attachment?.filename).toBe("TS-5512.pdf");
    expect(String(sent.attachment?.base64 ?? "").length).toBeGreaterThan(0);
  });

  it("goes where the settings say instead, when somebody has changed it", async () => {
    const { sendEmail } = mount({ settings: { accountantEmail: "accounts@example.test" } });
    file();

    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    expect((sendEmail.mock.calls[0]![0] as Sent).to).toBe("accounts@example.test");
  });

  it("STILL GOES WHEN THERE IS NO FILE, and says the file is not on it", async () => {
    /* The figures are most of what the entry needs, and a bill filed
       ahead of its PDF is normal. Holding the notice back until the file
       turns up means nobody is told at all. */
    const { sendEmail } = mount({ withFile: false });
    file();

    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    const sent = sendEmail.mock.calls[0]![0] as Sent;
    expect(sent.attachment).toBe(null);
    expect(sent.message).toContain("has not been uploaded yet");
  });

  it("SENDS AFTER THE BILL IS SAVED, NEVER INSTEAD OF IT", async () => {
    /* The filing is the thing that must not be lost. If the order were
       the other way round, a mail failure would take the record with
       it. */
    const calls: string[] = [];
    saved.mockImplementation(async (b: Record<string, unknown>) => { calls.push("saved"); return { ...b, id: "bill1" }; });
    mount({ sendEmail: async () => { calls.push("sent"); return {}; } });
    file();

    await waitFor(() => expect(calls).toEqual(["saved", "sent"]));
  });

  it("KEEPS THE BILL WHEN THE SEND FAILS, and says so out loud", async () => {
    /* An accountant who was never told is indistinguishable from one who
       was, so a failed notice cannot be swallowed — and it cannot undo
       the filing either. */
    mount({ sendEmail: async () => { throw new Error("Mailbox not connected"); } });
    file();

    await waitFor(() => expect(saved).toHaveBeenCalled());
    await waitFor(() => expect(
      screen.getByText(/not sent to the accountant: Mailbox not connected/),
    ).toBeTruthy());
  });
});
