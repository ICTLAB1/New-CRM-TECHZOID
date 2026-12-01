import { describe, expect, it, vi } from "vitest";
import { sendFeedbackOnWhatsApp, sendFeedbackRequest, sendFeedbackRequests, type SendDeps } from "./feedbackSend";
import { DEFAULT_TEMPLATE } from "../domain/feedback/template";

/* Invented addresses throughout. */
const who = (over = {}) => ({
  customerId: "c1", company: "Ridgeway Components", contact: "Priya Nair",
  to: "priya@example.invalid", product: "Microsoft 365", ...over,
});

function deps(over: Partial<SendDeps> = {}) {
  const sent: unknown[] = [];
  const claimed: unknown[] = [];
  const settled: unknown[] = [];
  const d: SendDeps = {
    api: { sendEmail: vi.fn(async (r) => { sent.push(r); }) },
    companyId: "co1", sentBy: "u1", replyTo: "rep@example.invalid",
    template: DEFAULT_TEMPLATE,
    newId: () => "fb-fixed",
    claim: vi.fn(async (c) => { claimed.push(c); }),
    settle: vi.fn(async (id, status, error) => { settled.push({ id, status, error }); }),
    ...over,
  };
  return { d, sent, claimed, settled };
}

describe("sending one request", () => {
  it("records it, sends it, then marks it sent", async () => {
    const { d, sent, claimed, settled } = deps();
    const out = await sendFeedbackRequest(who(), d);
    expect(out.ok).toBe(true);
    expect(claimed).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(settled).toEqual([{ id: "fb-fixed", status: "sent", error: undefined }]);
  });

  it("sends the rendered message, with the links in it", async () => {
    const { d, sent } = deps();
    await sendFeedbackRequest(who(), d);
    const mail = sent[0] as { subject: string; message: string; html: string; replyTo: string };
    expect(mail.subject).toBe("A quick favour?");
    expect(mail.message).toContain("Hi Priya,");
    expect(mail.html).toContain("https://www.trustpilot.com/evaluate/techzoidtechnologies.com");
    /* A reply reaches the person who asked, not a shared mailbox. */
    expect(mail.replyTo).toBe("rep@example.invalid");
  });

  it("DOES NOT SEND IF IT COULD NOT RECORD THE REQUEST", async () => {
    /* A message sent with no record is a customer who gets asked again
       next month by a colleague with no way of knowing. */
    const { d, sent } = deps({ claim: vi.fn(async () => { throw new Error("no write access"); }) });
    const out = await sendFeedbackRequest(who(), d);
    expect(out.ok).toBe(false);
    expect(out.error).toContain("no write access");
    expect(sent).toHaveLength(0);
  });

  it("MARKS IT FAILED AND REPORTS WHAT THE MAILBOX SAID", async () => {
    const { d, settled } = deps({
      api: { sendEmail: vi.fn(async () => { throw new Error("Mailbox not connected"); }) },
    });
    const out = await sendFeedbackRequest(who(), d);
    expect(out.ok).toBe(false);
    expect(out.error).toBe("Mailbox not connected");
    expect(settled).toEqual([{ id: "fb-fixed", status: "failed", error: "Mailbox not connected" }]);
  });

  it("DOES NOT TURN A SUCCESSFUL SEND INTO AN ERROR because the log failed", async () => {
    /* By then the message has gone. Reporting a failure here invites the
       sender to send it a second time, which is the one thing this
       feature exists to prevent. */
    const { d } = deps({ settle: vi.fn(async () => { throw new Error("log write failed"); }) });
    await expect(sendFeedbackRequest(who(), d)).resolves.toMatchObject({ ok: true });
  });
});

describe("sending to several", () => {
  it("SENDS ONE MESSAGE EACH AND NEVER SHARES A RECIPIENT LIST", async () => {
    /* Two customers in one To or Cc shows each of them the other's
       address — for a reseller, who else that company buys from. */
    const { d, sent } = deps();
    await sendFeedbackRequests(
      [who(), who({ customerId: "c2", to: "sam@example.invalid", company: "Harbourline" })],
      d,
    );
    expect(sent).toHaveLength(2);
    const tos = (sent as { to: string; cc?: string }[]).map((m) => m.to);
    expect(tos).toEqual(["priya@example.invalid", "sam@example.invalid"]);
    for (const m of sent as { to: string; cc?: string }[]) {
      expect(m.to).not.toContain(",");
      expect(m.cc ?? "").not.toContain("example.invalid,");
    }
  });

  it("ONE FAILURE DOES NOT STOP THE REST", async () => {
    let n = 0;
    const { d } = deps({
      api: { sendEmail: vi.fn(async () => { n++; if (n === 1) throw new Error("throttled"); }) },
    });
    const out = await sendFeedbackRequests(
      [who(), who({ customerId: "c2", to: "sam@example.invalid" })],
      d,
    );
    expect(out.map((o) => o.ok)).toEqual([false, true]);
    expect(out[0]!.error).toBe("throttled");
  });

  it("reports progress as it goes", async () => {
    const { d } = deps();
    const seen: string[] = [];
    await sendFeedbackRequests([who(), who({ customerId: "c2" })], d, (done, total) => seen.push(`${done}/${total}`));
    expect(seen).toEqual(["1/2", "2/2"]);
  });
});

describe("sending it on WhatsApp instead", () => {
  it("NAMES THE TEMPLATE AND THE CUSTOMER, AND COMPOSES NOTHING", async () => {
    /* The wording is Meta's and the facts are the server's. A browser that
       could compose this message could send a customer an invented one. */
    const sentWa: unknown[] = [];
    const claimed: unknown[] = [];
    const { d } = deps();
    const out = await sendFeedbackOnWhatsApp(who({ to: "+919990000000" }), {
      ...d,
      claim: vi.fn(async (c) => { claimed.push(c); }),
      sendWhatsApp: vi.fn(async (t) => { sentWa.push(t); }),
    } as never);

    expect(out.ok).toBe(true);
    expect(sentWa).toEqual([{ companyId: "co1", template: "customer_review_request", customerId: "c1" }]);
    /* Logged as WhatsApp, against the number, so the ninety-day rule and
       the screen both know which route it took. */
    expect(claimed[0]).toMatchObject({ channel: "whatsapp", sentTo: "+919990000000" });
  });

  it("REPORTS THE SERVER'S REFUSAL rather than swallowing it", async () => {
    /* No consent, no number, a template Meta has not approved — all of
       these come back as an error from the one door that checks them. */
    const { d } = deps();
    const out = await sendFeedbackOnWhatsApp(who(), {
      ...d,
      sendWhatsApp: vi.fn(async () => { throw new Error("This customer has not agreed to WhatsApp."); }),
    } as never);
    expect(out.ok).toBe(false);
    expect(out.error).toBe("This customer has not agreed to WhatsApp.");
  });

  it("marks it failed so a refusal does not count against the ninety days", async () => {
    const settled: unknown[] = [];
    const { d } = deps();
    await sendFeedbackOnWhatsApp(who(), {
      ...d,
      settle: vi.fn(async (id, status, error) => { settled.push({ id, status, error }); }),
      sendWhatsApp: vi.fn(async () => { throw new Error("no consent"); }),
    } as never);
    expect(settled).toEqual([{ id: "fb-fixed", status: "failed", error: "no consent" }]);
  });

  it("sends one message per customer in a bulk WhatsApp send", async () => {
    const sentWa: { customerId: string }[] = [];
    const { d } = deps();
    await sendFeedbackRequests(
      [who(), who({ customerId: "c2" })],
      { ...d, sendWhatsApp: vi.fn(async (t: { customerId: string }) => { sentWa.push(t); }) } as never,
      undefined,
      "whatsapp",
    );
    expect(sentWa.map((t) => t.customerId)).toEqual(["c1", "c2"]);
  });
});
