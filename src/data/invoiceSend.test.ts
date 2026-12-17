import { describe, expect, it, vi } from "vitest";
import { sendInvoiceToCustomer, type InvoiceSendApi, type InvoiceSendRequest } from "./invoiceSend";

const request = (over: Partial<InvoiceSendRequest> = {}): InvoiceSendRequest => ({
  to: "rajesh@trident.example",
  cc: [],
  phone: "+91 98100 12345",
  subject: "Invoice TTPL/0142 from TechZoid Technologies",
  body: "Hi Rajesh, your invoice is attached.",
  html: "<p>Hi Rajesh</p>",
  attachment: { base64: "JVBERi0=", filename: "INV-0142.pdf" },
  companyId: "co1",
  facts: {
    invoiceNo: "TTPL/0142",
    amount: "Rs. 1,18,000.00",
    date: "10 Jan 2026",
    dueDate: "09 Feb 2026",
    us: "TechZoid Technologies",
    contact: "Rajesh Kumar",
  },
  wantEmail: true,
  wantWhatsApp: true,
  ...over,
});

const workingApi = (): InvoiceSendApi & {
  sendEmail: ReturnType<typeof vi.fn>; sendWhatsApp: ReturnType<typeof vi.fn>;
} => ({
  sendEmail: vi.fn(async (_r: unknown) => ({})),
  sendWhatsApp: vi.fn(async (_to: string, _m: string) => {}),
});

describe("sending an uploaded invoice to the customer", () => {
  it("emails the file and messages the facts", async () => {
    const api = workingApi();
    const result = await sendInvoiceToCustomer(api, request());

    const sent = api.sendEmail.mock.calls[0]![0] as Record<string, unknown>;
    expect(sent.to).toBe("rajesh@trident.example");
    expect((sent.attachment as { filename: string }).filename).toBe("INV-0142.pdf");

    const [number, message] = api.sendWhatsApp.mock.calls[0] as [string, string];
    expect(number).toBe("919810012345");
    expect(message).toContain("TTPL/0142");

    expect(result.ok).toBe(true);
    expect(result.emailed).toBe("rajesh@trident.example");
    expect(result.whatsapped).toBe("919810012345");
  });

  it("copies the people on the Cc list, and says who they were", async () => {
    const api = workingApi();
    const result = await sendInvoiceToCustomer(api, request({
      cc: ["purchase@trident.example", "finance@trident.example"],
    }));

    const sent = api.sendEmail.mock.calls[0]![0] as Record<string, unknown>;
    expect(sent.cc).toBe("purchase@trident.example, finance@trident.example");
    expect(result.copied).toEqual(["purchase@trident.example", "finance@trident.example"]);
    expect(result.message).toContain("copying purchase@trident.example, finance@trident.example");
  });

  it("sends no Cc header at all when nobody is copied", async () => {
    /* An empty Cc is not the same as none, and some mail APIs object. */
    const api = workingApi();
    await sendInvoiceToCustomer(api, request());
    expect((api.sendEmail.mock.calls[0]![0] as Record<string, unknown>).cc).toBeUndefined();
  });

  it("never tells the customer a copy was emailed when the email failed", async () => {
    const api = workingApi();
    api.sendEmail.mockRejectedValueOnce(new Error("Mailbox not connected"));
    const result = await sendInvoiceToCustomer(api, request());

    const message = (api.sendWhatsApp.mock.calls[0] as [string, string])[1];
    expect(message).toContain("A copy will follow by email.");
    expect(message).not.toContain("emailed to");
    expect(result.ok).toBe(false);
    expect(result.failed[0]).toMatchObject({ channel: "Email" });
  });

  it("reports the half that went beside the half that did not", async () => {
    const api = workingApi();
    api.sendWhatsApp.mockRejectedValueOnce(new Error("WhatsApp isn't connected yet."));
    const result = await sendInvoiceToCustomer(api, request());

    expect(result.emailed).toBe("rajesh@trident.example");
    expect(result.ok).toBe(false);
    expect(result.message).toContain("emailed to rajesh@trident.example");
    expect(result.message).toContain("WhatsApp: WhatsApp isn't connected yet.");
  });

  it("says a missing mobile out loud instead of quietly sending one way", async () => {
    const api = workingApi();
    const result = await sendInvoiceToCustomer(api, request({ phone: "" }));

    expect(api.sendWhatsApp).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/no mobile number/i);
    /* The email still went: one missing field does not cancel the other
       channel. */
    expect(result.emailed).toBe("rajesh@trident.example");
  });

  it("sends nothing, and says so, when there is nowhere to send it", async () => {
    const api = workingApi();
    const result = await sendInvoiceToCustomer(api, request({ to: "", phone: "" }));

    expect(api.sendEmail).not.toHaveBeenCalled();
    expect(api.sendWhatsApp).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/^The invoice was not sent\./);
  });

  it("leaves out a channel that was not asked for, without complaining about it", async () => {
    const api = workingApi();
    const result = await sendInvoiceToCustomer(api, request({ wantWhatsApp: false, phone: "" }));

    expect(api.sendWhatsApp).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.message).toBe("Invoice emailed to rajesh@trident.example.");
  });

  it("does not fail the whole send because one channel threw", async () => {
    const api = workingApi();
    api.sendEmail.mockRejectedValueOnce(new Error("boom"));
    api.sendWhatsApp.mockRejectedValueOnce(new Error("bang"));
    /* It resolves; it does not throw. The caller has a toast to show, not
       an exception to swallow. */
    await expect(sendInvoiceToCustomer(api, request())).resolves.toMatchObject({ ok: false });
  });
});
