// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

/**
 * The button, and what it shows before anything is sent.
 *
 * The five values are the only part of the approved template that is
 * ours, so they are the part a person is shown. Nothing sends by itself.
 */

const preview = vi.fn();
const send = vi.fn();

vi.mock("../../data/whatsappTaxInvoice", async (orig) => {
  const real = await orig<typeof import("../../data/whatsappTaxInvoice")>();
  return {
    ...real,
    previewTaxInvoiceWhatsApp: (...a: unknown[]) => preview(...a),
    sendTaxInvoiceWhatsApp: (...a: unknown[]) => send(...a),
  };
});

const { SendInvoiceWhatsAppDialog } = await import("./SendInvoiceWhatsAppDialog");
const { StatementPanel } = await import("./StatementPanel");
const { ToastProvider } = await import("../../components/Toast");
const { buildStatement } = await import("../../domain/customers/ledger");

afterEach(cleanup);

const READY = {
  ok: true as const,
  to: "919818055519",
  name: "Northwind Advisory Private Limited",
  template: "tax_invoice_notification",
  language: "en",
  variables: [
    "Northwind Advisory Private Limited",
    "TZ/INV/2026-27/0033",
    "17 December 2026",
    "17,27,258",
    "16 January 2027",
  ],
  filename: "TZ-INV-2026-27-0033.pdf",
};

beforeEach(() => {
  preview.mockReset().mockResolvedValue(READY);
  send.mockReset().mockResolvedValue({ ...READY, sent: true, wamid: "wamid.X" });
});

const dialog = () => render(
  <ToastProvider>
    <SendInvoiceWhatsAppDialog open billId="b1" invoiceNo="TZ/INV/2026-27/0033" onClose={() => {}} />
  </ToastProvider>,
);

describe("the WhatsApp button on a statement line", () => {
  const statement = () => buildStatement([{
    id: "b1", invoiceNo: "TTPL/2026-27/399", invoiceDate: "2026-12-17",
    amount: 221250, currency: "INR", payments: [],
  }], []);

  it("is offered on an invoice that has a bill behind it", () => {
    const onWhatsAppInvoice = vi.fn();
    render(<StatementPanel statement={statement()} onWhatsAppInvoice={onWhatsAppInvoice} />);
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    expect(onWhatsAppInvoice).toHaveBeenCalledWith(expect.objectContaining({ kind: "invoice" }));
  });

  it("is not offered on an invoice the ledger merely lists", () => {
    /* No uploaded PDF, so Meta would fetch nothing. */
    const s = buildStatement([{
      id: "doc:q7", invoiceNo: "TTPL/2026-27/400", invoiceDate: "2026-12-17",
      amount: 5000, currency: "INR", payments: [],
    }], []);
    render(<StatementPanel statement={s} onWhatsAppInvoice={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "WhatsApp" })).toBeNull();
  });
});

describe("what it shows before sending", () => {
  it("names the number, the file and all five values", async () => {
    dialog();
    await waitFor(() => expect(screen.getByText("919818055519")).toBeTruthy());
    expect(screen.getByText("TZ-INV-2026-27-0033.pdf")).toBeTruthy();
    /* Each of the five in the table of values, not merely somewhere on
       the page — the invoice number is in the heading too. */
    const rows = screen.getAllByRole("row");
    for (const v of READY.variables) {
      expect(rows.some((r) => within(r).queryByText(v))).toBe(true);
    }
  });

  it("shows the message as the customer will read it", async () => {
    dialog();
    await waitFor(() => expect(
      screen.getByText(/your tax invoice TZ\/INV\/2026-27\/0033 dated 17 December 2026 for INR 17,27,258/),
    ).toBeTruthy());
  });

  it("sends nothing until somebody presses Send", async () => {
    dialog();
    await waitFor(() => expect(screen.getByText("919818055519")).toBeTruthy());
    expect(send).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Send it" }));
    await waitFor(() => expect(send).toHaveBeenCalledWith("b1"));
  });

  it("will not send at all when something is missing, and says what", async () => {
    preview.mockResolvedValue({ ok: false, missing: ["a WhatsApp number for this customer"] });
    dialog();
    await waitFor(() => expect(screen.getByText("a WhatsApp number for this customer")).toBeTruthy());

    const button = screen.getByRole("button", { name: "Cannot send yet" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(send).not.toHaveBeenCalled();
  });

  it("reports a refusal from the Sender instead of claiming it went", async () => {
    send.mockResolvedValue({ ...READY, sent: false, error: "24h window closed" });
    dialog();
    await waitFor(() => expect(screen.getByText("919818055519")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Send it" }));
    await waitFor(() => expect(screen.getAllByText(/24h window closed/).length).toBeGreaterThan(0));
  });
});
