// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ToastProvider } from "../../components/Toast";
import { SendInvoiceDialog } from "./SendInvoiceDialog";
import type { IntegrationsApi } from "../../integrations/api";

/**
 * The accountant's send, as it actually goes out.
 *
 * The thing worth guarding here is the ORDER and the HONESTY of the two
 * messages: the email carries the file, the WhatsApp message carries the
 * facts and says where the copy went — and must not say that when the
 * email did not go.
 */

afterEach(cleanup);

const bill = {
  invoiceNo: "TTPL/25-26/0142",
  invoiceDate: "2026-01-10",
  dueDate: "2026-02-09",
  amount: 118000,
  currency: "INR",
  contactName: "Rajesh Kumar",
  email: "rajesh@trident.example",
  phone: "+91 98100 12345",
  customerName: "Trident Realty Pvt Ltd",
};

const file = new File(["%PDF-1.4 pretend"], "INV-0142.pdf", { type: "application/pdf" });

const mount = (api: Partial<IntegrationsApi>) => {
  const close = vi.fn();
  render(
    <ToastProvider>
      <SendInvoiceDialog
        open
        bill={bill}
        file={file}
        currentUser={{ id: "u1", name: "Priya Sharma", email: "priya@techzoid.example" }}
        settings={{ company: { name: "TechZoid Technologies" } }}
        companyId="co1"
        api={api as IntegrationsApi}
        onClose={close}
      />
    </ToastProvider>,
  );
  return { close };
};

/**
 * Press Send, once the dialog knows which mailbox it goes from.
 *
 * The button says "Checking the sender…" and is disabled until then —
 * deliberately, because sending first and finding out afterwards is what
 * sent invoices out from a salesperson's own mailbox. A person would
 * wait the same fraction of a second.
 */
const pressSend = async () => {
  /* RE-QUERIED AT CLICK TIME, not held from before the wait. The dialog
     re-renders when the sender lookup settles, which replaces the button
     node — clicking the node captured earlier then lands on something
     detached from the document and does nothing at all, so the test sees
     no result and times out. Intermittent, because it depends on whether
     the re-render falls between the wait and the click. */
  await waitFor(() => {
    expect(screen.getByRole("button", { name: /^Send it$/i }).hasAttribute("disabled")).toBe(false);
  });
  fireEvent.click(screen.getByRole("button", { name: /^Send it$/i }));
};

describe("sending an uploaded invoice to the customer", () => {
  it("attaches the uploaded file to the email, and names it", async () => {
    const sendEmail = vi.fn(async (_req: unknown) => ({ via: "microsoft" as const }));
    mount({ sendEmail, sendWhatsApp: vi.fn(async () => {}) });

    expect(screen.getByText(/INV-0142\.pdf attached/)).toBeTruthy();
    await pressSend();

    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    const sent = sendEmail.mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(sent.to).toBe("rajesh@trident.example");
    expect(String(sent.subject)).toContain("TTPL/25-26/0142");
    expect((sent.attachment as { filename: string }).filename).toBe("INV-0142.pdf");
    expect(String((sent.attachment as { base64: string }).base64).length).toBeGreaterThan(0);
  });

  it("tells the customer on WhatsApp which inbox the copy went to", async () => {
    const sendWhatsApp = vi.fn(async () => {});
    mount({ sendEmail: vi.fn(async () => ({ via: "microsoft" as const })), sendWhatsApp });

    await pressSend();
    await waitFor(() => expect(sendWhatsApp).toHaveBeenCalled());

    const [to, message] = sendWhatsApp.mock.calls[0] as unknown as [string, string];
    expect(to).toBe("919810012345");
    expect(message).toContain("TTPL/25-26/0142");
    expect(message).toContain("A copy has been emailed to rajesh@trident.example.");
    expect(message.toLowerCase()).not.toContain("attach");
  });

  it("does not claim a copy was emailed when the email failed", async () => {
    const sendWhatsApp = vi.fn(async () => {});
    mount({
      sendEmail: vi.fn(async () => { throw new Error("Mailbox not connected"); }),
      sendWhatsApp,
    });

    await pressSend();
    await waitFor(() => expect(sendWhatsApp).toHaveBeenCalled());

    const message = (sendWhatsApp.mock.calls[0] as unknown as [string, string])[1];
    expect(message).toContain("A copy will follow by email.");
    expect(message).not.toContain("emailed to");
  });

  it("reports the half that failed rather than saying it was sent", async () => {
    mount({
      sendEmail: vi.fn(async () => ({ via: "microsoft" as const })),
      sendWhatsApp: vi.fn(async () => { throw new Error("WhatsApp isn't connected yet."); }),
    });

    await pressSend();
    /* One sentence that says both halves: what went, and what did not. */
    await waitFor(() => expect(
      screen.getByText(/Invoice emailed to rajesh@trident\.example\. But WhatsApp: WhatsApp isn't connected yet\./),
    ).toBeTruthy());
  });

  it("stays open when nothing went, so the typed message is not lost", async () => {
    const { close } = mount({
      sendEmail: vi.fn(async () => { throw new Error("Mailbox not connected"); }),
      sendWhatsApp: vi.fn(async () => { throw new Error("not connected"); }),
    });

    await pressSend();
    await waitFor(() => expect(screen.getByText(/The invoice was not sent/)).toBeTruthy());
    expect(close).not.toHaveBeenCalled();
  });

  it("will not send with nowhere to send it", () => {
    mount({ sendEmail: vi.fn(), sendWhatsApp: vi.fn() });

    fireEvent.click(screen.getByLabelText(/Email it/i, { selector: "input" }));
    fireEvent.click(screen.getByLabelText(/Message it on WhatsApp/i, { selector: "input" }));

    expect(screen.getByRole("button", { name: /Nowhere to send it/i }).hasAttribute("disabled")).toBe(true);
  });
});

describe("copying other people on the invoice", () => {
  it("copies whoever the bill names, and shows who that is", async () => {
    const sendEmail = vi.fn(async (_req: unknown) => ({ via: "microsoft" as const }));
    render(
      <ToastProvider>
        <SendInvoiceDialog
          open
          bill={{ ...bill, cc: "purchase@trident.example, finance@trident.example" }}
          file={file}
          currentUser={{ id: "u1", name: "Priya Sharma", email: "priya@techzoid.example" }}
          settings={{ company: { name: "TechZoid Technologies" } }}
          companyId="co1"
          api={{ sendEmail, sendWhatsApp: vi.fn(async () => {}) } as unknown as IntegrationsApi}
          onClose={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/Copying purchase@trident\.example, finance@trident\.example/)).toBeTruthy();
    await pressSend();
    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    expect((sendEmail.mock.calls[0]![0] as Record<string, unknown>).cc)
      .toBe("purchase@trident.example, finance@trident.example");
  });

  it("takes a Cc typed here and never copies the addressee", async () => {
    const sendEmail = vi.fn(async (_req: unknown) => ({ via: "microsoft" as const }));
    render(
      <ToastProvider>
        <SendInvoiceDialog
          open
          bill={bill}
          file={file}
          currentUser={{ id: "u1", name: "Priya Sharma" }}
          settings={{ company: { name: "TechZoid Technologies" } }}
          companyId="co1"
          api={{ sendEmail, sendWhatsApp: vi.fn(async () => {}) } as unknown as IntegrationsApi}
          onClose={vi.fn()}
        />
      </ToastProvider>,
    );

    fireEvent.change(screen.getByLabelText(/^Cc/), {
      target: { value: "rajesh@trident.example; purchase@trident.example" },
    });
    await pressSend();
    await waitFor(() => expect(sendEmail).toHaveBeenCalled());
    /* The addressee is dropped: a duplicate in one inbox, and a reply
       thread showing the same person twice. */
    expect((sendEmail.mock.calls[0]![0] as Record<string, unknown>).cc).toBe("purchase@trident.example");
  });

  it("says why it opened when it opened because a send failed", () => {
    render(
      <ToastProvider>
        <SendInvoiceDialog
          open
          bill={bill}
          file={file}
          currentUser={{ id: "u1", name: "Priya Sharma" }}
          settings={{}}
          companyId={null}
          reason="This customer has no email address, so the invoice was not emailed."
          onClose={vi.fn()}
        />
      </ToastProvider>,
    );
    expect(screen.getByText(/no email address/)).toBeTruthy();
  });
});
