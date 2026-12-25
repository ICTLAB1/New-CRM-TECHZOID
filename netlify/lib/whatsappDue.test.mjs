import { describe, expect, it } from "vitest";
import { dueToday, paymentsDue, proformasDue, quotationsDue } from "./whatsappDue.mjs";

/**
 * What is due today, and nothing about whether it may be sent.
 *
 * These rules used to live inside the 10am job, where no screen could ask
 * them. The point of the move is that the job and the follow-ups list give
 * the same answer, so most of what is checked here is that the list is
 * exactly what the job would have sent -- same templates, same records,
 * same triggers -- plus the `about` the screen needs and the sender ignores.
 */
const TODAY = "2026-12-25";

const quote = (over = {}) => ({
  id: "q1", customer_id: "cu1",
  data: { number: "TZ/QT/0311", status: "sent", sentAt: "2026-12-22", ...over },
});
const bill = (over = {}) => ({
  id: "b1", customer_id: "cu1", invoice_no: "TZ/INV/0042", status: "open",
  amount: 118000, amount_paid: 0, due_date: "2026-12-28", ...over,
});

describe("a quotation nobody has answered", () => {
  it("is due three days after it went out", () => {
    const out = quotationsDue([quote()], TODAY);
    expect(out).toHaveLength(1);
    expect(out[0].template).toBe("quotation_followup");
    expect(out[0].recordType).toBe("quote");
    expect(out[0].recordId).toBe("q1");
    expect(out[0].trigger).toBe("daily:quotation_followup");
  });

  it("is not due on the other days", () => {
    for (const sentAt of ["2026-12-25", "2026-12-24", "2026-12-21", "2026-12-01"]) {
      expect(quotationsDue([quote({ sentAt })], TODAY), sentAt).toEqual([]);
    }
  });

  /* A QUOTATION THAT IS NO LONGER OPEN IS NOT CHASED. Chasing one the
     customer has already accepted, or that was lost, is the kind of
     message that costs the relationship rather than the fee. */
  it("is not chased once it has been answered either way", () => {
    for (const status of ["accepted", "won", "lost", "cancelled", "rejected"]) {
      expect(quotationsDue([quote({ status })], TODAY), status).toEqual([]);
    }
  });

  it("falls back to the document date when nothing recorded a send", () => {
    const out = quotationsDue([quote({ sentAt: undefined, date: "2026-12-22" })], TODAY);
    expect(out).toHaveLength(1);
  });

  it("carries what the screen needs to recognise the row", () => {
    const [row] = quotationsDue([quote()], TODAY);
    expect(row.about.number).toBe("TZ/QT/0311");
    expect(row.about.sentOn).toBe("2026-12-22");
    expect(row.about.why).toMatch(/three days/i);
  });

  it("is quiet about a quotation with no date at all, rather than guessing", () => {
    expect(quotationsDue([quote({ sentAt: undefined, date: undefined })], TODAY)).toEqual([]);
  });
});

describe("a proforma nobody has answered", () => {
  it("is chased on its own template, never the quotation's", () => {
    const out = proformasDue([{ id: "p1", customer_id: "cu1", data: { number: "TZ/PI/0134", status: "sent", sentAt: "2026-12-22" } }], TODAY);
    expect(out).toHaveLength(1);
    expect(out[0].template).toBe("proforma_followup");
    expect(out[0].recordType).toBe("proforma");
  });

  /* NOT THE ADVANCE REMINDER. It names a figure, and a total is computed
     where the document is drawn -- there is nothing here that can stand
     behind a number. */
  it("never offers the advance reminder, which names a figure", () => {
    const rows = proformasDue(
      [{ id: "p1", customer_id: "cu1", data: { status: "sent", sentAt: "2026-12-22" } }],
      TODAY,
    );
    for (const r of rows) expect(r.template).not.toMatch(/advance/);
  });
});

describe("an invoice coming due, and one already past", () => {
  it("is due three days before the date", () => {
    const out = paymentsDue([bill({ due_date: "2026-12-28" })], TODAY);
    expect(out).toHaveLength(1);
    expect(out[0].template).toBe("payment_due_reminder");
    expect(out[0].trigger).toBe("daily:payment_due");
  });

  it("chases an overdue one and counts the days", () => {
    const out = paymentsDue([bill({ due_date: "2026-12-18" })], TODAY);
    expect(out).toHaveLength(1);
    expect(out[0].template).toBe("payment_overdue_reminder");
    expect(out[0].extra.daysOverdue).toBe(7);
    expect(out[0].about.why).toBe("7 days overdue");
  });

  /* ONE OR THE OTHER, NEVER BOTH. An invoice cannot be three days from
     due and overdue at once, and a customer told both in one morning
     reads it as a system that does not know what it has been paid. */
  it("offers at most one reminder for one invoice", () => {
    for (const due of ["2026-12-28", "2026-12-26", "2026-12-25", "2026-12-24", "2026-12-18", "2026-11-25"]) {
      expect(paymentsDue([bill({ due_date: due })], TODAY).length, due).toBeLessThanOrEqual(1);
    }
  });

  it("stops the moment it is paid", () => {
    expect(paymentsDue([bill({ amount_paid: 118000, due_date: "2026-12-18" })], TODAY)).toEqual([]);
    expect(paymentsDue([bill({ amount_paid: 118000, due_date: "2026-12-28" })], TODAY)).toEqual([]);
  });

  it("says nothing about an invoice with no due date", () => {
    expect(paymentsDue([bill({ due_date: null })], TODAY)).toEqual([]);
    expect(paymentsDue([bill({ due_date: "" })], TODAY)).toEqual([]);
  });

  /* IT NAMES THE RUPEE TEMPLATE WHATEVER THE CURRENCY. Choosing the half
     is sendMessage's job, from the document's own currency field, so
     this file never has to know which currencies exist. */
  it("names the message, and leaves the currency half to the sender", () => {
    for (const currency of ["INR", "USD", "AED"]) {
      const [row] = paymentsDue([bill({ currency, due_date: "2026-12-28" })], TODAY);
      expect(row.template, currency).toBe("payment_due_reminder");
    }
  });
});

/* ── the whole list, as a screen or the job would read it ─────────────── */

function client(tables, broken = []) {
  return {
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        then(res) {
          if (broken.includes(table)) {
            return Promise.resolve({ data: null, error: { message: "permission denied" } }).then(res);
          }
          return Promise.resolve({ data: tables[table] ?? [], error: null }).then(res);
        },
      };
      return q;
    },
  };
}

describe("everything due for one company today", () => {
  it("puts the money first, because that is the order a person works it", async () => {
    const { items } = await dueToday(client({
      payment_bills: [bill({ due_date: "2026-12-18" })],
      quotes: [quote()],
      proformas: [{ id: "p1", customer_id: "cu1", data: { status: "sent", sentAt: "2026-12-22" } }],
    }), "c1", TODAY);
    expect(items.map((i) => i.template)).toEqual([
      "payment_overdue_reminder", "quotation_followup", "proforma_followup",
    ]);
  });

  it("is empty on a quiet day, which is most days", async () => {
    const { items, problems } = await dueToday(client({
      payment_bills: [bill({ due_date: "2027-06-01" })],
      quotes: [quote({ sentAt: "2026-12-25" })],
      proformas: [],
    }), "c1", TODAY);
    expect(items).toEqual([]);
    expect(problems).toEqual([]);
  });

  /* A TABLE THAT WILL NOT READ IS SAID OUT LOUD. Returning an empty list
     for it would read on the screen as "nothing to chase today", which is
     the one wrong answer: the person stops looking. */
  it("reports a table it could not read instead of showing nothing to chase", async () => {
    const { items, problems } = await dueToday(
      client({ payment_bills: [], quotes: [quote()], proformas: [] }, ["payment_bills"]),
      "c1", TODAY,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("payment_bills");
    /* And what it COULD read is still offered. */
    expect(items.map((i) => i.template)).toEqual(["quotation_followup"]);
  });

  it("names every row with a record the sender can load", async () => {
    const { items } = await dueToday(client({
      payment_bills: [bill({ due_date: "2026-12-28" })],
      quotes: [quote()],
      proformas: [],
    }), "c1", TODAY);
    for (const row of items) {
      expect(row.recordType, row.template).toBeTruthy();
      expect(row.recordId, row.template).toBeTruthy();
      expect(row.customerId, row.template).toBeTruthy();
      expect(row.trigger, row.template).toMatch(/^daily:/);
    }
  });
});
