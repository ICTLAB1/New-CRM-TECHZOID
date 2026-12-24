import { describe, expect, it, vi } from "vitest";
import { sendOrderStatus, type OrderStatusDeps } from "./orderStatusSend";
import type { OrderStatusFields } from "../domain/orders/orderStatus";

const KEY = "NKJFK-GPHP7-G8C3J-P6JXR-HQRJW";

const fields = (over: Partial<OrderStatusFields> = {}): OrderStatusFields => ({
  customerName: "Trident Industries",
  contactName: "Rajesh",
  orderRef: "SO/26-27/0042",
  items: ["Microsoft 365 Business Standard — 25 users"],
  stage: "completed",
  senderName: "Kuldeep Singh",
  ...over,
});

const deps = (over: Partial<OrderStatusDeps> = {}): OrderStatusDeps => ({
  api: { sendEmail: vi.fn(async () => undefined) },
  renderHtml: () => "<p>html</p>",
  recordKeys: vi.fn(async () => undefined),
  noteOnTimeline: vi.fn(async () => undefined),
  companyName: "TechZoid Technologies",
  ...over,
});

const req = (over = {}) => ({
  customerId: "cust-1",
  to: "rajesh@trident.example",
  fields: fields(),
  ...over,
});

describe("sending the order-status mail", () => {
  it("emails the customer and says so", async () => {
    const d = deps();
    const out = await sendOrderStatus(req(), d);
    expect(out.ok).toBe(true);
    expect(d.api.sendEmail).toHaveBeenCalledOnce();
    expect(out.report).toContain("rajesh@trident.example");
  });

  it("names the document for what it is, not an invoice", async () => {
    const out = await sendOrderStatus(req(), deps());
    expect(out.report).toContain("Order completion");
    expect(out.report).not.toContain("Invoice");
  });

  it("calls a confirmation a confirmation", async () => {
    const out = await sendOrderStatus(req({ fields: fields({ stage: "processing" }) }), deps());
    expect(out.report).toContain("Order confirmation");
  });

  it("sends the same words as text and as HTML", async () => {
    const d = deps();
    await sendOrderStatus(req(), d);
    const sent = (d.api.sendEmail as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(sent.message).toContain("Your order is complete.");
    expect(sent.html).toBeTruthy();
  });
});

/**
 * The ordering rule. A key in a customer's inbox that we have no record
 * of is unrecoverable — we cannot read their mail to find out what we
 * sent. A key recorded that never went is visible and fixable.
 */
describe("a key is written down before it is sent", () => {
  it("records the key first, then sends", async () => {
    const order: string[] = [];
    const d = deps({
      recordKeys: vi.fn(async () => { order.push("recorded"); }),
      api: { sendEmail: vi.fn(async () => { order.push("sent"); }) },
    });
    await sendOrderStatus(req({ fields: fields({ keys: [{ product: "M365", key: KEY }] }) }), d);
    expect(order).toEqual(["recorded", "sent"]);
  });

  it("sends nothing at all when the key cannot be recorded", async () => {
    const d = deps({ recordKeys: vi.fn(async () => { throw new Error("permission denied"); }) });
    const out = await sendOrderStatus(req({ fields: fields({ keys: [{ product: "M365", key: KEY }] }) }), d);
    expect(d.api.sendEmail).not.toHaveBeenCalled();
    expect(out.ok).toBe(false);
    expect(out.report).toContain("permission denied");
  });

  it("refuses rather than sending a key it cannot account for", async () => {
    const d = deps({ recordKeys: undefined });
    const out = await sendOrderStatus(req({ fields: fields({ keys: [{ product: "M365", key: KEY }] }) }), d);
    expect(d.api.sendEmail).not.toHaveBeenCalled();
    expect(out.ok).toBe(false);
  });

  it("still sends a mail that carries no keys when there is nowhere to record", async () => {
    /* Nothing to lose: hardware and services complete without a licence. */
    const d = deps({ recordKeys: undefined });
    const out = await sendOrderStatus(req({ fields: fields({ keys: [] }) }), d);
    expect(out.ok).toBe(true);
  });

  it("records one row per key, with where it went", async () => {
    const d = deps();
    await sendOrderStatus(req({
      fields: fields({ keys: [{ product: "M365", key: KEY }, { product: "Acrobat", key: "B-2" }] }),
    }), d);
    const rows = (d.recordKeys as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      customerId: "cust-1", orderRef: "SO/26-27/0042", activationKey: KEY, sentTo: "rajesh@trident.example",
    });
  });
});

describe("the WhatsApp nudge", () => {
  it("carries no key", async () => {
    const sendWhatsApp = vi.fn(async () => undefined);
    await sendOrderStatus(
      req({ phone: "+919812345678", fields: fields({ keys: [{ product: "M365", key: KEY }] }) }),
      deps({ sendWhatsApp }),
    );
    expect(sendWhatsApp).toHaveBeenCalledOnce();
    expect((sendWhatsApp.mock.calls[0] as unknown as [{ body: string }])[0].body).not.toContain(KEY);
  });

  it("is not attempted without a number", async () => {
    const sendWhatsApp = vi.fn(async () => undefined);
    await sendOrderStatus(req({ phone: "" }), deps({ sendWhatsApp }));
    expect(sendWhatsApp).not.toHaveBeenCalled();
  });

  it("does not sink the email when WhatsApp is not connected", async () => {
    const out = await sendOrderStatus(
      req({ phone: "+919812345678" }),
      deps({ sendWhatsApp: vi.fn(async () => { throw new Error("WhatsApp isn't connected yet"); }) }),
    );
    expect(out.ok).toBe(true);
    expect(out.report).toContain("WhatsApp isn't connected yet");
  });
});

describe("the timeline note", () => {
  it("is masked, never the key", async () => {
    const d = deps();
    await sendOrderStatus(req({ fields: fields({ keys: [{ product: "M365", key: KEY }] }) }), d);
    const note = (d.noteOnTimeline as ReturnType<typeof vi.fn>).mock.calls[0]![1];
    expect(note).not.toContain(KEY);
    expect(note).toContain("••••QRJW");
  });

  it("is not written when the email never went", async () => {
    const d = deps({ api: { sendEmail: vi.fn(async () => { throw new Error("no mailbox"); }) } });
    await sendOrderStatus(req(), d);
    expect(d.noteOnTimeline).not.toHaveBeenCalled();
  });

  it("does not fail the send when the note will not save", async () => {
    const d = deps({ noteOnTimeline: vi.fn(async () => { throw new Error("db down"); }) });
    const out = await sendOrderStatus(req(), d);
    expect(out.ok).toBe(true);
  });
});

describe("what it will not send", () => {
  it("refuses keys on a confirmation, before touching the mailbox", async () => {
    const d = deps();
    const out = await sendOrderStatus(
      req({ fields: fields({ stage: "processing", keys: [{ product: "M365", key: KEY }] }) }),
      d,
    );
    expect(out.ok).toBe(false);
    expect(d.api.sendEmail).not.toHaveBeenCalled();
    expect(d.recordKeys).not.toHaveBeenCalled();
  });

  it("reports a failed email rather than claiming success", async () => {
    const out = await sendOrderStatus(
      req(),
      deps({ api: { sendEmail: vi.fn(async () => { throw new Error("Mailbox not connected"); }) } }),
    );
    expect(out.ok).toBe(false);
    expect(out.report).toContain("Mailbox not connected");
  });
});
