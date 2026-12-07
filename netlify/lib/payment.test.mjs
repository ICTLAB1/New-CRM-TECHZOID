import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("./mailer.mjs", () => ({ sendMail: vi.fn(async () => ({ ok: true, via: "microsoft" })) }));
vi.mock("./whatsapp.mjs", () => ({ sendWhatsAppTemplate: vi.fn(async () => ({ ok: true, id: "wa-1" })) }));
/* Reminders go through the one WhatsApp sender, with everything it
   enforces. Its own tests prove the consent tick, the switches and the
   log; here it stands in so that what a reminder ASKS FOR can be read. */
vi.mock("./whatsappSender.mjs", () => ({
  sendMessage: vi.fn(async () => ({ ok: true, id: "wamid.1" })),
}));

const { sendMail } = await import("./mailer.mjs");
const { sendWhatsAppTemplate } = await import("./whatsapp.mjs");
const { sendMessage } = await import("./whatsappSender.mjs");
const { sendReminder, splitList } = await import("./paymentSender.mjs");
const { renderReminderEmail, renderThanksEmail, whatsappFor, renderDigest, money } = await import("./paymentMessages.mjs");

const row = {
  id: "b1", company_id: "c1", owner_id: "u1", invoice_no: "TZ/26-27/0142", customer_name: "Sharma Architects LLP",
  contact_name: "Rohit Sharma", email: "rohit@sharma.in", cc: "md@sharma.in", phone: "+91 9810012345",
  invoice_date: "2026-09-01", due_date: "2026-10-01", amount: 245000, amount_paid: 45000, currency: "INR",
};

/** A tiny stand-in for the service client: one table, a unique key. */
function fakeAdmin() {
  const log = new Map();
  const api = {
    log,
    from() {
      let pending = null;
      const b = {
        upsert(values) { pending = { kind: "upsert", values }; return b; },
        update(values) { pending = { kind: "update", values }; return b; },
        select() { return b; },
        eq(_c, id) {
          if (pending?.kind === "update") Object.assign(log.get(id) ?? {}, pending.values);
          return Promise.resolve({ data: null, error: null });
        },
        then(ok) {
          const v = pending.values;
          const key = `${v.bill_id}|${v.step}|${v.channel}`;
          if ([...log.values()].some((r) => `${r.bill_id}|${r.step}|${r.channel}` === key)) return ok({ data: [], error: null });
          log.set(v.id, { ...v });
          return ok({ data: [{ id: v.id }], error: null });
        },
      };
      return b;
    },
  };
  return api;
}

beforeEach(() => {
  sendMail.mockClear();
  sendWhatsAppTemplate.mockClear();
  sendMessage.mockReset();
  sendMessage.mockResolvedValue({ ok: true, id: "wamid.1" });
});

describe("sendReminder", () => {
  it("sends once, and a second attempt for the same step sends nothing", async () => {
    const admin = fakeAdmin();
    const args = { admin, row, step: "d+3", tone: "overdue", channel: "email", today: "2026-10-04", settings: { ccEmails: "abhinav@x.com" } };
    expect((await sendReminder(args)).state).toBe("sent");
    expect((await sendReminder(args)).state).toBe("already");
    expect(sendMail).toHaveBeenCalledTimes(1);
    const call = sendMail.mock.calls[0][0];
    expect(call.to).toBe("rohit@sharma.in");
    expect(call.cc).toEqual(["abhinav@x.com", "md@sharma.in"]);
    expect([...admin.log.values()][0].state).toBe("sent");
  });

  it("WhatsApp and email for the same step are separate", async () => {
    const admin = fakeAdmin();
    const base = { admin, row, step: "d0", tone: "due", today: "2026-10-01", settings: {} };
    expect((await sendReminder({ ...base, channel: "email" })).state).toBe("sent");
    expect((await sendReminder({ ...base, channel: "whatsapp" })).state).toBe("sent");
    expect(sendMessage.mock.calls[0][1]).toMatchObject({
      companyId: "c1",
      template: "payment_due_reminder",
      recordType: "bill",
      recordId: "b1",
      extra: { today: "2026-10-01" },
    });
    /* NOT the old path, which asked nobody's permission. */
    expect(sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  it("asks one of the eight approved messages, never a name of its own", async () => {
    for (const tone of ["upcoming", "due", "overdue", "firm", "final"]) {
      sendMessage.mockClear();
      await sendReminder({
        admin: fakeAdmin(), row, step: `s-${tone}`, tone, channel: "whatsapp",
        today: "2026-10-08", settings: {},
      });
      expect(sendMessage.mock.calls[0][1].template, tone).toMatch(/^payment_(due|overdue)_reminder$/);
    }
  });

  it("records a refusal — no consent, switched off — as a failed reminder, not a sent one", async () => {
    sendMessage.mockResolvedValueOnce({
      ok: false,
      reason: "This customer has not agreed to WhatsApp updates.",
    });
    const admin = fakeAdmin();
    const r = await sendReminder({
      admin, row, step: "d0", tone: "due", channel: "whatsapp", today: "2026-10-01", settings: {},
    });
    expect(r.state).toBe("failed");
    expect(r.error).toContain("not agreed");
  });

  it("treats a message that had already gone today as sent, not as a failure", async () => {
    sendMessage.mockResolvedValueOnce({ ok: false, alreadySent: true, reason: "Already gone today." });
    const admin = fakeAdmin();
    const r = await sendReminder({
      admin, row, step: "d0", tone: "due", channel: "whatsapp", today: "2026-10-01", settings: {},
    });
    expect(r.state).toBe("sent");
    expect([...admin.log.values()][0].state).toBe("sent");
  });

  it("still uses the old path for a template name typed into the tracker's settings", async () => {
    sendWhatsAppTemplate.mockClear();
    sendMessage.mockClear();
    const admin = fakeAdmin();
    await sendReminder({
      admin, row, step: "d0", tone: "due", channel: "whatsapp", today: "2026-10-01",
      settings: { waTemplates: { due: "our_own_thing" } },
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(sendWhatsAppTemplate.mock.calls[0][0].templateName).toBe("our_own_thing");
  });

  it("records a failure and does not throw", async () => {
    sendMail.mockResolvedValueOnce({ ok: false, error: "Mailbox expired" });
    const admin = fakeAdmin();
    const r = await sendReminder({ admin, row, step: "d+7", tone: "overdue", channel: "email", today: "2026-10-08", settings: {} });
    expect(r).toEqual({ state: "failed", error: "Mailbox expired" });
    expect([...admin.log.values()][0].state).toBe("failed");
  });

  it("refuses without an address", async () => {
    const r = await sendReminder({ admin: fakeAdmin(), row: { ...row, email: "" }, step: "d0", tone: "due", channel: "email", today: "2026-10-01", settings: {} });
    expect(r.state).toBe("failed");
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("messages", () => {
  it("email carries the balance, not the invoice total, and the bank details", () => {
    const m = renderReminderEmail(row, "overdue", "2026-10-11", {});
    expect(m.subject).toContain("10 days");
    expect(m.text).toContain("₹2,00,000.00");
    expect(m.text).toContain("Received so far: ₹45,000.00");
    expect(m.text).toContain("HDFC0000331");
    expect(m.html).toContain("Rohit Sharma");
  });
  it("escapes customer text in the HTML", () => {
    const m = renderReminderEmail({ ...row, contact_name: "<script>x</script>" }, "due", "2026-10-01", {});
    expect(m.html).not.toContain("<script>x");
  });
  it("gets firmer with age", () => {
    expect(renderReminderEmail(row, "upcoming", "2026-09-24").subject).toMatch(/^Payment reminder/);
    expect(renderReminderEmail(row, "final", "2026-11-05").subject).toMatch(/^Urgent/);
  });
  it("custom template names win", () => {
    expect(whatsappFor(row, "final", { waTemplates: { final: "tz_final" } }).templateName).toBe("tz_final");
  });
  it("digest groups by urgency", () => {
    const d = renderDigest([row, { ...row, id: "b2", due_date: "2026-10-11" }, { ...row, id: "b3", due_date: "2026-10-15" }], "2026-10-11");
    expect(d.count).toBe(3);
    expect(d.subject).toContain("1 overdue");
    expect(d.subject).toContain("1 due today");
  });
  it("formats money per currency", () => {
    expect(money(1180000, "INR")).toBe("₹11,80,000.00");
    expect(money(1500, "USD")).toBe("$1,500.00");
  });
  it("splitList keeps only addresses", () => {
    expect(splitList("a@x.com, b@y.com;  junk ")).toEqual(["a@x.com", "b@y.com"]);
  });
});

describe("the invitation to review us", () => {
  const row = {
    customer_name: "Example Trading Co", contact_name: "Mr. Verma",
    invoice_no: "TZ/26-27/0007", amount: 118000, balance: 118000,
    due_date: "2026-12-01", currency: "INR",
  };

  it("IS NEVER ON THE CHASER, whatever the tone", () => {
    /* Every other customer email carries it. This one does not: "you owe
       us a lakh and eighteen thousand" and "would you say something nice
       about us in public" do not belong in one message. A customer who is
       late because they are unhappy has just been handed the form. */
    for (const tone of ["due", "overdue", "final"]) {
      const m = renderReminderEmail(row, tone, "2026-12-07", {});
      expect(m.html, tone).not.toContain("g.page");
      expect(m.html, tone).not.toContain("Review us on Google");
      expect(m.text, tone).not.toContain("g.page");
    }
  });

  it("IS NEVER ON THE INTERNAL DIGEST", () => {
    /* The accounts team's own morning list, naming several customers and
       what they owe. Nobody there is going to review us. */
    const d = renderDigest([row], "2026-12-07", {});
    expect(d.html ?? "").not.toContain("g.page");
    expect(d.text ?? "").not.toContain("g.page");
  });

  it("IS ON THE ACKNOWLEDGEMENT, which is the best moment to ask", () => {
    /* The money has arrived and nothing is being asked of them. */
    const t = renderThanksEmail(
      { ...row, paid_amount: 118000, balance: 0, paid_on: "2026-12-05" }, {},
    );
    expect(t.html).toContain("https://g.page/r/CabWioL1kTckEBM/review");
    expect(t.text).toContain("Review us on Google");
  });

  it("a company can switch the acknowledgement's off too", () => {
    const t = renderThanksEmail(
      { ...row, paid_amount: 118000, balance: 0, paid_on: "2026-12-05" }, { reviewInvite: false },
    );
    expect(t.html).not.toContain("g.page");
    expect(t.text).not.toContain("g.page");
  });
});

describe("the letterhead on a payment message", () => {
  /**
   * THESE READ A DIFFERENT SETTINGS TABLE from every other kind of mail
   * the CRM sends. `payment_tracker_settings` holds the schedule and the
   * wording and carries no company block at all — no name, no addresses,
   * no GSTIN. So the caller fetches the company row and passes it, and
   * these check that it is actually used, and that a message still goes
   * out when it is missing.
   */
  const BRAND = {
    company: {
      name: "TechZoid Technologies Private Limited",
      address: "407, 4th Floor, Pearl Business Park", city: "New Delhi", state: "Delhi",
      pincode: "110034", gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R",
    },
    uaeOffice: { address: "Free Zone C1 Building, Ajman, UAE" },
  };
  const BILL = {
    invoice_no: "TZ/2026-27/0042", contact_name: "Rahul Dubey", currency: "INR",
    amount: 118000, amount_paid: 0, invoice_date: "2026-11-10", due_date: "2026-12-07",
  };
  const RECEIPT = {
    invoice_no: "TZ/2026-27/0042", contact_name: "Rahul Dubey", currency: "INR",
    amount: 118000, amount_paid: 118000, paid_now: 118000, paid_on: "2026-12-07",
  };

  it("CARRIES THE SAME LETTERHEAD A QUOTATION DOES", () => {
    const html = renderReminderEmail(BILL, "due", "2026-12-07", {}, BRAND).html;
    expect(html).toContain("Your Technology");
    expect(html).toContain("India Office");
    expect(html).toContain("UAE Office");
    expect(html).toContain("07AAGCT9158R1Z0");
  });

  it("carries it on the acknowledgement too", () => {
    const html = renderThanksEmail(RECEIPT, {}, BRAND).html;
    expect(html).toContain("Your Technology");
    expect(html).toContain("07AAGCT9158R1Z0");
  });

  it("STILL SENDS WITH NO COMPANY ROW, on the plain header it had", () => {
    /* A reminder about money that is owed is not a thing to withhold
       because a settings row would not read. */
    const html = renderReminderEmail(BILL, "due", "2026-12-07", {}).html;
    expect(html).toContain("Payment due today");
    expect(html).toContain("TZ/2026-27/0042");
    expect(html).not.toContain("Your Technology");
  });

  it("SIGNS OFF WITH THE NAME THE LETTERHEAD PRINTS", () => {
    /* The tracker's own row rarely names the company, so this fell
       through to a hardcoded "Pvt. Ltd." while the letterhead eleven
       lines above said "Private Limited" — two spellings of one company
       in one email. */
    const html = renderReminderEmail(BILL, "due", "2026-12-07", {}, BRAND).html;
    expect(html).toContain("TechZoid Technologies Private Limited");
    expect(html).not.toContain("Pvt. Ltd.");
  });

  it("does not print the old signature strip underneath it as well", () => {
    /* Its artwork has the navy-and-orange wave baked in, and with the
       footer band below it the message ended in two swooshes with a white
       stripe between them. */
    const html = renderReminderEmail(BILL, "due", "2026-12-07", {}, BRAND).html;
    expect(html).not.toContain("email-signature.png");
  });
});
