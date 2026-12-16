import { describe, expect, it, vi } from "vitest";
import { newToken, sendSummary, sendToVendor } from "./requisitionSend.mjs";

/**
 * Six vendors, two channels, and the certainty that some of it will fail.
 */

const vendor = (p = {}) => ({
  vendorId: "v1", vendorName: "Ingram", emails: ["sales@ingram.example"], phones: ["919810011111"], ...p,
});
const NOTICE = { subject: "price request", body: "the long one", whatsapp: "the short one" };

const ok = () => vi.fn().mockResolvedValue({ ok: true });
const refuses = (error = "nope") => vi.fn().mockResolvedValue({ ok: false, error });

describe("one vendor", () => {
  it("is written to and messaged, both", async () => {
    const sendEmail = ok();
    const sendWhatsApp = ok();
    const r = await sendToVendor({ vendor: vendor(), notice: NOTICE, sendEmail, sendWhatsApp });

    expect(r.emailed).toEqual(["sales@ingram.example"]);
    expect(r.whatsapped).toEqual(["919810011111"]);
    expect(r.reached).toBe(true);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ subject: "price request", message: "the long one" });
    expect(sendWhatsApp.mock.calls[0][0]).toMatchObject({ message: "the short one" });
  });

  it("IS STILL REACHED WHEN ONE CHANNEL FAILS", async () => {
    /* WhatsApp not connected is the normal case on day one. It must not
       stop the email, and the vendor has still been asked. */
    const r = await sendToVendor({
      vendor: vendor(), notice: NOTICE, sendEmail: ok(), sendWhatsApp: refuses("WhatsApp isn't connected"),
    });
    expect(r.reached).toBe(true);
    expect(r.problems).toEqual(["WhatsApp to 919810011111: WhatsApp isn't connected"]);
  });

  it("is not reached when both fail, and says why", async () => {
    const r = await sendToVendor({
      vendor: vendor(), notice: NOTICE, sendEmail: refuses("mailbox full"), sendWhatsApp: refuses("no number"),
    });
    expect(r.reached).toBe(false);
    expect(r.problems).toHaveLength(2);
  });

  it("SURVIVES A SENDER THAT THROWS, rather than taking the whole run down", async () => {
    const r = await sendToVendor({
      vendor: vendor(),
      notice: NOTICE,
      sendEmail: vi.fn().mockRejectedValue(new Error("socket hang up")),
      sendWhatsApp: ok(),
    });
    expect(r.reached).toBe(true);
    expect(r.problems[0]).toContain("socket hang up");
  });

  it("writes to every address and number the vendor has", async () => {
    const sendEmail = ok();
    await sendToVendor({
      vendor: vendor({ emails: ["a@x.com", "b@x.com"], phones: [] }),
      notice: NOTICE, sendEmail, sendWhatsApp: ok(),
    });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it("NEVER PUTS TWO VENDORS IN ONE MESSAGE", async () => {
    /* Each vendor's send is its own call with its own single recipient.
       A Cc of the others would show every distributor who else was
       asked, and what the others are competing against. */
    const sendEmail = ok();
    await sendToVendor({ vendor: vendor(), notice: NOTICE, sendEmail, sendWhatsApp: ok() });
    const call = sendEmail.mock.calls[0][0];
    expect(typeof call.to).toBe("string");
    expect(call.cc).toBeUndefined();
  });
});

describe("the line the buyer reads afterwards", () => {
  const result = (p = {}) => ({ emailed: [], whatsapped: [], problems: [], reached: false, ...p });

  it("counts who was reached and how", () => {
    expect(sendSummary([
      result({ emailed: ["a"], whatsapped: ["1"], reached: true }),
      result({ emailed: ["b"], reached: true }),
    ])).toBe("Sent to 2 vendors (2 by email, 1 on WhatsApp).");
  });

  it("SAYS WHAT DID NOT HAPPEN, which is the half that matters", () => {
    /* "Sent to 6 vendors" when two silently failed is the sentence that
       makes somebody wait a week for a price nobody asked for. */
    const line = sendSummary([
      result({ emailed: ["a"], reached: true }),
      result({ problems: ["email to b: refused"] }),
    ]);
    expect(line).toContain("1 could not be reached");
  });

  it("names the vendors with nothing on file, so the record can be fixed", () => {
    const line = sendSummary([result({ emailed: ["a"], reached: true })], ["Alpha Networks", "Beta Systems"]);
    expect(line).toContain("2 have no email or phone on file: Alpha Networks, Beta Systems");
  });

  it("reads properly for one vendor", () => {
    expect(sendSummary([result({ emailed: ["a"], reached: true })])).toBe("Sent to 1 vendor (1 by email).");
  });
});

describe("a vendor's link", () => {
  it("IS STORED ONLY AS A HASH", () => {
    const { secret, hash } = newToken();
    expect(secret).toMatch(/^[\w-]{20,}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(secret);
  });

  it("is different every time", () => {
    const seen = new Set(Array.from({ length: 50 }, () => newToken().secret));
    expect(seen.size).toBe(50);
  });
});
