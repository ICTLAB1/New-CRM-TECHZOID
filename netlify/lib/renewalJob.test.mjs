import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The daily renewal run. Every name, address and figure below is invented.
 *
 * This job emails CUSTOMERS with nobody watching, so the tests that matter
 * most are about restraint: both switches start off, nothing goes twice,
 * and a reminder that could not be sent is written down rather than lost.
 *
 * THE FAKE DATABASE ENFORCES THE UNIQUE INDEX from
 * supabase/071_renewal_reminders.sql — same key, same "failed rows don't
 * count" rule. A fake that accepted every insert would let this file pass
 * while the real thing sent two emails, which is the one outcome the whole
 * design is arranged to prevent. (The index itself is proved against real
 * PostgreSQL in supabase/proofs/071_renewal_reminders_proof.sql; this
 * proves the JOB leans on it in the right order.)
 */

/* THE DAY IS PINNED. The job asks todayInIndia() for the date, so without
   this every assertion below would hold only on 2 December 2026 and the
   suite would start failing the next morning — a test that depends on the
   calendar is a test that lies about when it broke. The real function is
   proved in whatsappSchedule.test.mjs; here it is held still. */
vi.mock("../lib/whatsappSchedule.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  todayInIndia: () => "2026-12-02",
}));
vi.mock("../lib/auth.mjs", () => ({ adminClient: vi.fn() }));
vi.mock("../lib/mailer.mjs", () => ({ sendMail: vi.fn() }));
vi.mock("../lib/whatsappSender.mjs", () => ({ sendMessage: vi.fn() }));

const { adminClient } = await import("../lib/auth.mjs");
const { sendMail } = await import("../lib/mailer.mjs");
const { sendMessage } = await import("../lib/whatsappSender.mjs");
const { handler } = await import("../functions/renewal-reminders-run.mjs");

/* Today is 2 Dec 2026, so 31 Jan 2027 is exactly 60 days out, 1 Jan 2027 is
   30 and 9 Dec 2026 is 7. */
const TODAY = "2026-12-02";
const SIXTY = "2027-01-31";
const SEVEN = "2026-12-09";

const COMPANY = "comp-1";

/** A table-shaped fake with just enough of the query builder, plus the index. */
function fakeDb({ settings = {}, subscriptions = [], customers = [], profiles = [] } = {}) {
  const reminders = [];
  const tables = {
    companies: [{ id: COMPANY }],
    settings: [{ company_id: COMPANY, data: settings }],
    subscriptions,
    customers,
    profiles,
  };

  const key = (r) => [r.company_id, r.kind, r.subject_id, r.step, r.channel, r.sent_on].join("|");

  const builder = (name) => {
    const filters = [];
    const api = {
      select: () => api,
      eq: (col, val) => { filters.push([col, val]); return api; },
      order: () => api,
      limit: () => api,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res) => Promise.resolve({ data: rows(), error: null }).then(res),
      insert: (row) => ({
        select: () => ({
          maybeSingle: async () => {
            if (name !== "renewal_reminders") { reminders.push(row); return { data: { id: "x" }, error: null }; }
            const r = { kind: "customer", status: "sent", step: 0, ...row };
            /* The index: failed rows are not unique-checked. */
            if (r.status !== "failed" && reminders.some((e) => e.status !== "failed" && key(e) === key(r))) {
              return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
            }
            r.id = `rr-${reminders.length + 1}`;
            reminders.push(r);
            return { data: { id: r.id }, error: null };
          },
        }),
        /* recordBlocked inserts without .select() */
        then: (res) => {
          const r = { kind: "customer", status: "sent", step: 0, ...row, id: `rr-${reminders.length + 1}` };
          reminders.push(r);
          return Promise.resolve({ data: null, error: null }).then(res);
        },
      }),
      update: (patch) => ({
        eq: async (_c, id) => {
          const row = reminders.find((r) => r.id === id);
          if (row) Object.assign(row, patch);
          return { data: null, error: null };
        },
      }),
    };
    const rows = () => (tables[name] ?? []).filter(
      (r) => filters.every(([c, v]) => String(r[c] ?? "") === String(v)),
    );
    return api;
  };

  return { from: (name) => builder(name), reminders };
}

const sub = (over = {}) => ({
  id: "sub-1",
  company_id: COMPANY,
  owner_id: "user-1",
  customer_id: "cust-1",
  data: { product: "Creative Cloud for Teams", vendor: "Adobe", seats: 5, expiryDate: SIXTY, status: "Active" },
  ...over,
});

const CUSTOMER = { id: "cust-1", data: { company: "Example Trading Co", contact: "Mr. Verma", email: "buyer@example.invalid" } };
const OWNER = { id: "user-1", email: "sales@example.invalid" };

const run = async (db) => { adminClient.mockReturnValue(db); return JSON.parse((await handler()).body); };

beforeEach(() => {
  sendMail.mockReset();
  sendMessage.mockReset();
  adminClient.mockReset();
  sendMail.mockResolvedValue({ ok: true });
  sendMessage.mockResolvedValue({ ok: true, to: "+911234567890" });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the switches", () => {
  it("SENDS NOTHING WITH BOTH SWITCHES OFF", () => {
    /* A CRM that starts emailing a customer's whole licence estate the
       moment it is deployed is not a feature. */
    const db = fakeDb({ settings: {}, subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER] });
    return run(db).then((t) => {
      expect(sendMail).not.toHaveBeenCalled();
      expect(sendMessage).not.toHaveBeenCalled();
      expect(t.email).toBe(0);
      expect(t.whatsapp).toBe(0);
    });
  });

  it("SENDS NOTHING WHEN THE SETTINGS SAY ONLY false", async () => {
    /* Absent and false must behave the same: `=== true` is the test, not
       `!== false`, so a half-written settings row does not start sending. */
    for (const block of [{ emailOn: false, whatsappOn: false }, { emailOn: "yes" }, { whatsappOn: 1 }]) {
      sendMail.mockClear(); sendMessage.mockClear();
      const db = fakeDb({ settings: { renewals: block }, subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER] });
      await run(db);
      expect(sendMail, JSON.stringify(block)).not.toHaveBeenCalled();
      expect(sendMessage, JSON.stringify(block)).not.toHaveBeenCalled();
    }
  });

  it("EMAIL ON, WHATSAPP OFF sends only the email", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    const t = await run(db);
    expect(t.email).toBe(1);
    expect(sendMessage).not.toHaveBeenCalled();
    /* The customer's email, not the owner's, is the one with the subject. */
    expect(sendMail.mock.calls[0][0].to).toBe("buyer@example.invalid");
  });

  it("WHATSAPP ON, EMAIL OFF sends only the WhatsApp", async () => {
    const db = fakeDb({
      settings: { renewals: { whatsappOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    const t = await run(db);
    expect(t.whatsapp).toBe(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    /* The owner's digest is still an email, so sendMail is used once — for
       the digest, never for the customer. */
    const to = sendMail.mock.calls.map((c) => c[0].to);
    expect(to).not.toContain("buyer@example.invalid");
  });

  it("NEVER SENDS AS A MANUAL MESSAGE, so the per-template switch is always consulted", async () => {
    const db = fakeDb({
      settings: { renewals: { whatsappOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    await run(db);
    expect(sendMessage.mock.calls[0][1].manual).toBe(false);
  });
});

describe("which mailbox it goes from", () => {
  /* THE BUG THIS CATCHES. The job first read `settings.sendFromUserId`,
     which lives in payment_tracker_settings and not in the company
     `settings` table this job reads — so it was always undefined, sendMail
     skipped both mailbox paths, and every reminder fell through to Resend.
     That sends from a generic address with no copy in the salesperson's
     Sent Items, and fails outright where no Resend key is set. Neither is
     visible from here: the first would look like it had worked. */
  it("SENDS FROM THE ACCOUNT OWNER'S MAILBOX, so the customer hears from their own rep", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub({ owner_id: "user-rep" })], customers: [CUSTOMER],
      profiles: [{ id: "user-rep", email: "rep@example.invalid" }],
    });
    await run(db);
    const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
    expect(toCustomer.userId).toBe("user-rep");
  });

  it("NEVER SENDS A CUSTOMER REMINDER WITH NO MAILBOX AT ALL", async () => {
    /* userId null is how it fell through to Resend. The owner is always on
       the row, so there is always somebody to send as. */
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    await run(db);
    const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
    expect(toCustomer.userId).toBeTruthy();
    expect(toCustomer.userId).not.toBeNull();
  });

  it("lets a company send everything from one mailbox instead", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true, sendFromUserId: "user-accounts" } },
      subscriptions: [sub({ owner_id: "user-rep" })], customers: [CUSTOMER],
      profiles: [{ id: "user-rep", email: "rep@example.invalid" }],
    });
    await run(db);
    const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
    expect(toCustomer.userId).toBe("user-accounts");
  });

  it("COPIES THE CUSTOMER'S OWN PEOPLE on their reminder", async () => {
    /* Per customer, because the people who need to see a renewal notice
       are usually theirs: the purchase manager, whoever signs off the
       spend. Visible Cc, so the customer can see who else has it. */
    const withCc = {
      ...CUSTOMER,
      data: { ...CUSTOMER.data, ccEmails: "purchase@example.invalid, finance@example.invalid" },
    };
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [withCc], profiles: [OWNER],
    });
    await run(db);
    const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
    expect(toCustomer.cc).toEqual(["purchase@example.invalid", "finance@example.invalid"]);
  });

  it("sends no Cc header when the customer has nobody listed", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    await run(db);
    const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
    expect(toCustomer.cc).toEqual([]);
  });

  it("NEVER PUTS ONE CUSTOMER'S PEOPLE ON THE OWNER'S DIGEST", async () => {
    /* The digest is internal and lists every renewal that went out today,
       across customers. Carrying a Cc list onto it would show one
       customer's purchase manager another customer's renewals — and the
       obvious way to write this feature is to set cc once for the whole
       run. */
    const withCc = {
      ...CUSTOMER,
      data: { ...CUSTOMER.data, ccEmails: "purchase@example.invalid" },
    };
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [withCc], profiles: [OWNER],
    });
    await run(db);
    const digest = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "sales@example.invalid");
    expect(digest, "the owner digest did not go out").toBeTruthy();
    expect(digest.cc ?? []).toEqual([]);
  });

  it("DOES NOT COPY A TYPO, which would stop the reminder reaching anybody", async () => {
    /* Graph rejects the whole message for one malformed recipient, so a
       stray word in this field must not take the customer's reminder down
       with it. */
    const withCc = {
      ...CUSTOMER,
      data: { ...CUSTOMER.data, ccEmails: "purchase@example.invalid, ask Rahul, 9811122233" },
    };
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [withCc], profiles: [OWNER],
    });
    await run(db);
    const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
    expect(toCustomer.cc).toEqual(["purchase@example.invalid"]);
  });

  it("CAN SEND FROM NO-REPLY WITH THE REPLY POINTED AT THE AGENT", async () => {
    /* The reminder is automatic and the company would rather it looked
       like what it is - but the body asks the customer to reply, so the
       reply has to reach the person whose account it is. */
    const db = fakeDb({
      settings: { renewals: { emailOn: true, fromNoReply: true, noReplyAddress: "no-reply@example.invalid" } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    await run(db);
    const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
    expect(toCustomer.from).toBe("no-reply@example.invalid");
    expect(toCustomer.replyTo).toBe("sales@example.invalid");
    /* Dropped, or Graph would send from the mailbox and ignore all of it. */
    expect(toCustomer.userId).toBeNull();
  });

  it("sends the owner their own digest from their own mailbox", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    await run(db);
    const digest = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "sales@example.invalid");
    expect(digest.userId).toBe("user-1");
  });
});

describe("not twice", () => {
  const settings = { renewals: { emailOn: true } };

  it("SENDS NOTHING ON THE DAY THE LICENCE EXPIRES, or on any day that is not a step", async () => {
    /* THE STEPS ARE 60, 30 AND 7 AND NOTHING ELSE. There is a fourth
       wording now — step 0, for a person pressing Send — and it is
       deliberately kept out of RENEWAL_STEPS, because this job matches
       days-remaining against that list. A 0 in it would mail every
       customer on the morning their licence lapsed, which is both useless
       and the one message that cannot be acted on.

       34 is here because it is the gap that prompted the Send button: an
       ordinary day on which nothing automatic should happen. */
    for (const [label, expiry] of [["expires today", TODAY], ["34 days out", "2027-01-05"], ["expires tomorrow", "2026-12-03"]]) {
      sendMail.mockClear();
      const db = fakeDb({
        settings: { renewals: { emailOn: true } },
        subscriptions: [sub({ data: { product: "Creative Cloud", expiryDate: expiry, status: "Active" } })],
        customers: [CUSTOMER], profiles: [OWNER],
      });
      await run(db);
      const toCustomer = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "buyer@example.invalid");
      expect(toCustomer, `${label} (${expiry}) was emailed`).toBeUndefined();
    }
  });

  it("A SECOND RUN ON THE SAME MORNING SENDS NOTHING", async () => {
    /* The timer firing twice, a redeploy mid-run, somebody pressing "run
       now": a second "your licences expire in 7 days" tells the customer
       nobody here is watching. */
    const db = fakeDb({ settings, subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER] });
    const first = await run(db);
    expect(first.email).toBe(1);

    sendMail.mockClear();
    const second = await run(db);
    expect(second.email).toBe(0);
    expect(second.already).toBeGreaterThan(0);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("CLAIMS THE DAY BEFORE IT SENDS, not after", async () => {
    /* The order is the whole guarantee. If the send came first, two runs a
       millisecond apart would both send and only then discover each other. */
    const db = fakeDb({ settings, subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER] });
    const order = [];
    sendMail.mockImplementation(async () => { order.push("sent"); return { ok: true }; });
    const insertSpy = vi.fn();
    const realFrom = db.from;
    db.from = (name) => {
      if (name === "renewal_reminders") { insertSpy(); order.push("claimed"); }
      return realFrom(name);
    };
    await run(db);
    expect(order.indexOf("claimed")).toBeLessThan(order.indexOf("sent"));
  });

  it("RELEASES THE CLAIM WHEN THE SEND FAILS, so a retry can still go out", async () => {
    /* Otherwise one disconnected mailbox silences that step for good, and
       the next one is thirty days later. */
    sendMail.mockResolvedValue({ ok: false, error: "That mailbox is not connected any more." });
    const db = fakeDb({ settings, subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER] });
    const t = await run(db);
    expect(t.failed).toBeGreaterThan(0);
    const row = db.reminders.find((r) => r.channel === "email" && r.kind === "customer");
    expect(row.status).toBe("failed");
    expect(row.error).toContain("not connected");

    /* And now the retry sends. */
    sendMail.mockResolvedValue({ ok: true });
    const again = await run(db);
    expect(again.email).toBe(1);
  });

  it("the account owner is not sent two digests in one morning", async () => {
    const db = fakeDb({ settings, subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER] });
    const first = await run(db);
    expect(first.digests).toBe(1);
    const second = await run(db);
    expect(second.digests).toBe(0);
  });
});

describe("which day fires", () => {
  const settings = { renewals: { emailOn: true } };

  it("FIRES AT 60, 30 AND 7 DAYS AND NOTHING IN BETWEEN", async () => {
    const subs = [
      sub({ id: "a", data: { product: "A", expiryDate: SIXTY, status: "Active" } }),
      sub({ id: "b", data: { product: "B", expiryDate: "2027-01-01", status: "Active" } }),
      sub({ id: "c", data: { product: "C", expiryDate: SEVEN, status: "Active" } }),
      sub({ id: "d", data: { product: "D", expiryDate: "2026-12-20", status: "Active" } }),  // 18 days
      sub({ id: "e", data: { product: "E", expiryDate: "2027-03-01", status: "Active" } }),  // 89 days
    ];
    const db = fakeDb({ settings, subscriptions: subs, customers: [CUSTOMER], profiles: [OWNER] });
    const t = await run(db);
    expect(t.due).toBe(3);
    expect(t.email).toBe(3);
  });

  it("NEVER CHASES A PERPETUAL, CANCELLED, RENEWED OR LOST LICENCE", async () => {
    const subs = [
      sub({ id: "p", data: { expiryDate: SIXTY, type: "Perpetual" } }),
      sub({ id: "q", data: { expiryDate: SIXTY, status: "Perpetual License" } }),
      sub({ id: "r", data: { expiryDate: SIXTY, status: "Cancelled" } }),
      sub({ id: "s", data: { expiryDate: SIXTY, status: "Renewed" } }),
      sub({ id: "t", data: { expiryDate: SIXTY, status: "Active", renewalStage: "Lost" } }),
    ];
    const db = fakeDb({ settings, subscriptions: subs, customers: [CUSTOMER], profiles: [OWNER] });
    const t = await run(db);
    expect(t.due).toBe(0);
    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe("when it cannot send", () => {
  const settings = { renewals: { emailOn: true } };

  it("WRITES DOWN A CUSTOMER WITH NO EMAIL ADDRESS rather than shrugging", async () => {
    /* A renewal that reached nobody is invisible otherwise: the job's log
       is unread, and the customer says nothing because they were told
       nothing. The missing address is a thing only the owner can fix. */
    const db = fakeDb({
      settings, subscriptions: [sub()], profiles: [OWNER],
      customers: [{ id: "cust-1", data: { company: "Example Trading Co" } }],
    });
    const t = await run(db);
    expect(t.blocked).toBe(1);
    expect(t.email).toBe(0);
    const row = db.reminders.find((r) => r.channel === "email" && r.status === "failed");
    expect(row.error).toContain("no email address");
  });

  it("TELLS THE OWNER THE CUSTOMER WAS NOT TOLD, and why", async () => {
    const db = fakeDb({
      settings, subscriptions: [sub()], profiles: [OWNER],
      customers: [{ id: "cust-1", data: { company: "Example Trading Co" } }],
    });
    await run(db);
    const digest = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "sales@example.invalid");
    expect(digest).toBeTruthy();
    expect(digest.message).toContain("NOT TOLD");
    expect(digest.message).toContain("no email address");
  });

  it("does not treat a phone number typed into the email field as an address", async () => {
    const db = fakeDb({
      settings, subscriptions: [sub()], profiles: [OWNER],
      customers: [{ id: "cust-1", data: { company: "Ex", email: "9810012345" } }],
    });
    const t = await run(db);
    expect(t.email).toBe(0);
    expect(t.blocked).toBe(1);
  });

  it("SURVIVES A SUBSCRIPTION WHOSE CUSTOMER HAS BEEN DELETED", async () => {
    const db = fakeDb({ settings, subscriptions: [sub()], customers: [], profiles: [OWNER] });
    const t = await run(db);
    expect(t.blocked).toBe(1);
    expect(t.failed).toBe(0);
  });

  it("ONE BAD ROW DOES NOT STOP THE REST", async () => {
    const subs = [
      sub({ id: "bad", customer_id: "", data: { expiryDate: SIXTY, status: "Active" } }),
      sub({ id: "rubbish", data: { expiryDate: "31-01-2027", status: "Active" } }),
      sub({ id: "good", data: { product: "Good", expiryDate: SIXTY, status: "Active" } }),
    ];
    const db = fakeDb({ settings, subscriptions: subs, customers: [CUSTOMER], profiles: [OWNER] });
    const t = await run(db);
    expect(t.email).toBe(1);
  });

  it("keeps going when a WhatsApp send throws", async () => {
    sendMessage.mockRejectedValue(new Error("Meta is down"));
    const db = fakeDb({
      settings: { renewals: { emailOn: true, whatsappOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    const t = await run(db);
    expect(t.email).toBe(1);
    expect(t.failed).toBeGreaterThan(0);
  });

  it("ONE COMPANY BLOWING UP DOES NOT SILENCE THE OTHERS", async () => {
    /* This CRM is multi-tenant. An unexpected throw while handling one
       company's data — a settings row of the wrong shape, a table it
       cannot read — must not abort the loop, or one tenant's bad record
       stops every other tenant's renewals that morning, silently.
       (Found by mutation: removing the try/catch around the per-company
       call broke nothing in this file until this case existed.) */
    const good = fakeDb({
      settings: { renewals: { emailOn: true } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    const db = {
      reminders: good.reminders,
      from: (name) => {
        if (name === "companies") {
          return { select: () => ({ then: (res) => Promise.resolve({ data: [{ id: "exploding" }, { id: COMPANY }], error: null }).then(res) }) };
        }
        /* BOTH companies have the switch on, whichever is asked about —
           otherwise the first one returns at the switch guard, never reads
           subscriptions, and the detonation below lands on the second
           company instead of the first. That is how this test first passed
           while proving nothing. */
        if (name === "settings") {
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { data: { renewals: { emailOn: true } } }, error: null }) }) }) };
        }
        /* The FIRST company's subscription read detonates; the second is
           fine. It has to be this read and not the settings one: settingsOf
           swallows its own errors by design, so a throw there never escapes
           runCompany and would prove nothing. */
        if (name === "subscriptions") {
          db.subReads = (db.subReads ?? 0) + 1;
          if (db.subReads === 1) throw new Error("subscriptions table is unreadable for this tenant");
        }
        return good.from(name);
      },
    };
    const t = await run(db);
    expect(t.email).toBe(1);
  });

  it("reports not-configured rather than throwing when there are no credentials", async () => {
    adminClient.mockImplementation(() => { throw new Error("no service key"); });
    const out = await handler();
    expect(out.statusCode).toBe(500);
    expect(out.body).toBe("not configured");
  });
});

describe("the owner's digest", () => {
  it("IS ONE EMAIL FOR ALL OF THAT OWNER'S RENEWALS, not one each", async () => {
    const subs = [
      sub({ id: "a", data: { product: "A", expiryDate: SIXTY, status: "Active" } }),
      sub({ id: "b", data: { product: "B", expiryDate: SEVEN, status: "Active" } }),
    ];
    const db = fakeDb({
      settings: { renewals: { emailOn: true } }, subscriptions: subs, customers: [CUSTOMER], profiles: [OWNER],
    });
    const t = await run(db);
    expect(t.digests).toBe(1);
    const digest = sendMail.mock.calls.map((c) => c[0]).find((m) => m.to === "sales@example.invalid");
    expect(digest.message).toContain("A");
    expect(digest.message).toContain("B");
  });

  it("GOES TO EACH OWNER SEPARATELY — nobody sees another rep's accounts", async () => {
    const subs = [
      sub({ id: "a", owner_id: "user-1", data: { product: "A", expiryDate: SIXTY, status: "Active" } }),
      sub({ id: "b", owner_id: "user-2", data: { product: "B", expiryDate: SIXTY, status: "Active" } }),
    ];
    const db = fakeDb({
      settings: { renewals: { emailOn: true } }, subscriptions: subs, customers: [CUSTOMER],
      profiles: [OWNER, { id: "user-2", email: "other@example.invalid" }],
    });
    const t = await run(db);
    expect(t.digests).toBe(2);
    const byTo = new Map(sendMail.mock.calls.map((c) => [c[0].to, c[0].message]));
    expect(byTo.get("sales@example.invalid")).toContain("A");
    expect(byTo.get("sales@example.invalid")).not.toContain("B,");
    expect(byTo.get("other@example.invalid")).toContain("B");
  });

  it("CAN BE SWITCHED OFF without switching the customer's reminder off", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true, ownerDigestOn: false } },
      subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    const t = await run(db);
    expect(t.email).toBe(1);
    expect(t.digests).toBe(0);
  });

  it("is on by default, because missed renewals are what this is for", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true } }, subscriptions: [sub()], customers: [CUSTOMER], profiles: [OWNER],
    });
    expect((await run(db)).digests).toBe(1);
  });

  it("does not fall over when the owner has no email on their profile", async () => {
    const db = fakeDb({
      settings: { renewals: { emailOn: true } }, subscriptions: [sub()], customers: [CUSTOMER], profiles: [],
    });
    const t = await run(db);
    expect(t.email).toBe(1);
    expect(t.digests).toBe(0);
  });
});
