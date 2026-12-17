import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Sending the invoice that was actually uploaded.
 *
 * ASKED: "use same invoice pdf .. do not change it.. i want it to be
 * attached in email."
 *
 * The invoice is raised in Tally. The CRM's job is to carry that file to
 * the customer unchanged — never to draw a tax invoice of its own and
 * send that instead.
 */

const listAttachments = vi.fn();
const attachmentUrl = vi.fn();
const attachmentsAvailable = vi.fn(() => true);

vi.mock("./attachments", () => ({
  listAttachments: (...a: unknown[]) => listAttachments(...a),
  attachmentUrl: (...a: unknown[]) => attachmentUrl(...a),
  attachmentsAvailable: () => attachmentsAvailable(),
}));

const { filedInvoiceFor, filedInvoices } = await import("./filedInvoice");

const att = (o: Record<string, unknown> = {}) => ({
  id: "a1", ownerId: "u1", uploadedById: "u1",
  recordType: "payment_bill", recordId: "b1",
  path: "bills/b1/TTPL-399.pdf", name: "TTPL-2026-27-399.pdf",
  mime: "application/pdf", size: 189_000, uploadedBy: "Kuldeep",
  kind: "Invoice", note: "", createdAt: "2026-12-17T10:00:00Z",
  ...o,
});

afterEach(() => {
  listAttachments.mockReset();
  attachmentUrl.mockReset();
  attachmentsAvailable.mockReturnValue(true);
  vi.unstubAllGlobals();
});

const servesBytes = (body = "%PDF-1.4 the real invoice") => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status: 200 })));
};

describe("the invoice file filed against a bill", () => {
  it("is fetched back whole, under the name it was filed as", async () => {
    listAttachments.mockResolvedValue([att()]);
    attachmentUrl.mockResolvedValue("https://signed.example/one-time");
    servesBytes();

    const filed = await filedInvoiceFor("b1");

    expect(filed?.file.name).toBe("TTPL-2026-27-399.pdf");
    expect(filed?.file.type).toBe("application/pdf");
    expect(await filed?.file.text()).toContain("the real invoice");
    expect(filed?.filedOn).toBe("2026-12-17T10:00:00Z");
  });

  it("takes the newest copy, so a corrected re-upload is what goes", async () => {
    /* listAttachments orders newest first. A bad scan replaced the next
       morning must not keep being emailed. */
    listAttachments.mockResolvedValue([
      att({ id: "a2", name: "TTPL-399-corrected.pdf", createdAt: "2026-12-18T09:00:00Z" }),
      att(),
    ]);
    attachmentUrl.mockResolvedValue("https://signed.example/one-time");
    servesBytes();

    expect((await filedInvoiceFor("b1"))?.file.name).toBe("TTPL-399-corrected.pdf");
  });

  it("ignores anything filed against the bill that is not the invoice", async () => {
    listAttachments.mockResolvedValue([
      att({ id: "a3", kind: "Delivery note", name: "challan.pdf" }),
      att(),
    ]);
    attachmentUrl.mockResolvedValue("https://signed.example/one-time");
    servesBytes();

    expect((await filedInvoiceFor("b1"))?.file.name).toBe("TTPL-2026-27-399.pdf");
  });

  it("says there is none rather than inventing one", async () => {
    /* The caller must be able to tell the difference between "here is
       their invoice" and "there is nothing to attach". Emailing a
       covering letter with no document is the worse failure. */
    listAttachments.mockResolvedValue([att({ kind: "Delivery note" })]);
    expect(await filedInvoiceFor("b1")).toBeNull();
  });

  it("reports a file it cannot read back, instead of sending an empty one", async () => {
    listAttachments.mockResolvedValue([att()]);
    attachmentUrl.mockResolvedValue("https://signed.example/expired");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 403 })));

    await expect(filedInvoiceFor("b1")).rejects.toThrow(/could not be read back \(403\)/);
  });

  it("asks for nothing at all where there is no file store", async () => {
    attachmentsAvailable.mockReturnValue(false);
    expect(await filedInvoices("b1")).toEqual([]);
    expect(listAttachments).not.toHaveBeenCalled();
  });

  it("asks for nothing on an empty bill id", async () => {
    expect(await filedInvoices("")).toEqual([]);
    expect(listAttachments).not.toHaveBeenCalled();
  });

  it("looks under the bill, not the customer", async () => {
    listAttachments.mockResolvedValue([]);
    await filedInvoices("b1");
    expect(listAttachments).toHaveBeenCalledWith("payment_bill", "b1");
  });
});
