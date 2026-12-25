import { describe, expect, it } from "vitest";
import { customerHistory, type HistoryMessage } from "./history";

/**
 * Everything that happened to a customer, in order.
 *
 * REPORTED: "add all the customer history and conversations in customer
 * panel. this panel must be like we can get see everything of that
 * customer."
 *
 * What was there: an `activities` table that data/customer360.ts reads and
 * NOTHING anywhere writes, behind a section that renders only when it is
 * non-empty. So the account showed "Activity 0" for a customer with
 * eleven documents and four payments — not an empty history, a history
 * nobody ever recorded.
 */

const profile = (over: Record<string, unknown> = {}) => ({
  documents: [], statement: { rows: [] }, advances: [], renewals: [],
  notes: [], activities: [], ...over,
}) as never;

describe("a customer's history", () => {
  it("is empty for a customer nothing has happened to", () => {
    expect(customerHistory(profile())).toEqual([]);
  });

  it("includes the documents raised for them", () => {
    const out = customerHistory(profile({
      documents: [{
        id: "q1", number: "TZ/QT/2627/0311", kind: "Quotation",
        date: "2026-12-18", status: "Sent", amount: "₹1,23,900", source: "quotation",
      }],
    }));
    expect(out).toHaveLength(1);
    expect(out[0]?.title).toBe("Quotation TZ/QT/2627/0311");
    expect(out[0]?.kind).toBe("quotation");
  });

  /* The row's amount arrives ALREADY FORMATTED, symbol and Indian
     grouping and all. Running it through a number formatter again is how
     "₹1,23,900" becomes "NaN" on somebody's screen. */
  it("shows a document's amount as it was already formatted", () => {
    const out = customerHistory(profile({
      documents: [{
        id: "q1", number: "Q1", kind: "Quotation", date: "2026-12-18",
        status: "Sent", amount: "₹1,23,900", source: "quotation",
      }],
    }));
    expect(out[0]?.detail).toContain("₹1,23,900");
    expect(out[0]?.detail).not.toContain("NaN");
  });

  it("includes payments received", () => {
    const out = customerHistory(profile({
      statement: {
        rows: [{
          id: "p1", kind: "payment", on: "2026-10-20", label: "Payment — NEFT",
          invoiceNo: "", change: -91450, currency: "INR", balance: 0, writtenOff: false,
        }],
      },
    }));
    expect(out[0]?.kind).toBe("payment");
    expect(out[0]?.detail).toContain("91,450");
  });

  /* A NOTE'S TIME IS EPOCH MILLISECONDS, not an ISO string like every
     other date here. Left unconverted it fails the ISO check and every
     note is dropped without a sound — the exact kind of silent omission
     a panel claiming to show "everything" must not have. */
  it("includes notes, whose time is a number and not a date string", () => {
    const out = customerHistory(profile({
      notes: [{
        id: "n1", ts: Date.parse("2026-11-04T09:30:00Z"), user: "Abhinav",
        userId: "u1", text: "Asked for 25 more seats", type: "call",
      }],
    }));
    expect(out, "a note with an epoch timestamp must not be dropped").toHaveLength(1);
    expect(out[0]?.kind).toBe("note");
    expect(out[0]?.detail).toContain("Asked for 25 more seats");
  });

  it("includes the WhatsApp conversation, both ways", () => {
    const messages: HistoryMessage[] = [
      { id: "m1", direction: "out", at: "2026-12-01", body: "Your quote is attached", template: "quotation_sent_v2", status: "delivered", documentName: "Q1.pdf" },
      { id: "m2", direction: "in", at: "2026-12-02", body: "Received, thanks", template: "", status: "", documentName: "" },
    ];
    const out = customerHistory(profile(), messages);
    expect(out.map((e) => e.direction)).toEqual(["in", "out"]);
    expect(out[0]?.title).toContain("They messaged");
    expect(out[1]?.title).toContain("We messaged");
  });

  /* "We messaged them" about a message Meta rejected is a lie the panel
     would tell on every open. */
  it("says so when a message never arrived", () => {
    const out = customerHistory(profile(), [
      { id: "m1", direction: "out", at: "2026-12-01", body: "Reminder", template: "t", status: "failed", documentName: "" },
    ]);
    expect(out[0]?.detail).toContain("not delivered");
  });

  /* A document's amount arrives already formatted by the CRM's own money
     formatter. A second, hand-rolled one here put "₹1,23,900" and
     "INR 91,45,000" four rows apart in the same column, as though they
     were different kinds of money. */
  it("writes every amount the same way, whatever row it is on", () => {
    const out = customerHistory(profile({
      documents: [{ id: "q1", number: "Q1", kind: "Quotation", date: "2026-02-02", status: "", amount: "₹1,23,900", source: "quotation" }],
      statement: { rows: [{ id: "p1", kind: "payment", on: "2026-01-01", label: "Payment", invoiceNo: "", change: -9145000, currency: "INR", balance: 0, writtenOff: false }] },
    }));
    const amounts = out.map((e) => e.detail).join(" ");
    expect(amounts).toContain("₹1,23,900");
    expect(amounts).toContain("₹91,45,000");
    expect(amounts, "two notations for rupees in one column").not.toContain("INR ");
  });

  /* A row whose amount is zero has no amount worth printing. "₹0" beside
     a renewal reads as a figure somebody should look into. */
  it("prints nothing rather than a zero", () => {
    const out = customerHistory(profile({
      advances: [{ id: "a1", number: "RV-1", receivedOn: "2026-01-01", amount: 0, currency: "INR", status: "issued" }],
    }));
    expect(out[0]?.detail).not.toContain("0");
  });

  it("puts the newest first across every source", () => {
    const out = customerHistory(profile({
      documents: [{ id: "q1", number: "Q1", kind: "Quotation", date: "2026-01-05", status: "", amount: "", source: "quotation" }],
      statement: { rows: [{ id: "p1", kind: "payment", on: "2026-06-30", label: "Payment", invoiceNo: "", change: -100, currency: "INR", balance: 0, writtenOff: false }] },
      renewals: [{ id: "r1", product: "Microsoft 365", expiryDate: "2026-03-14" }],
    }));
    expect(out.map((e) => e.at)).toEqual(["2026-06-30", "2026-03-14", "2026-01-05"]);
  });

  /* AN UNDATED EVENT IS DROPPED, not floated to the top. A row that sorts
     to "newest" because its date is missing tells the reader the most
     recent thing on this account happened at an unknown time, which is
     worse than not mentioning it — the panel's only claim is that it is
     in order. */
  it("drops anything it cannot place in time", () => {
    const out = customerHistory(profile({
      documents: [
        { id: "q1", number: "Q1", kind: "Quotation", date: "", status: "", amount: "", source: "quotation" },
        { id: "q2", number: "Q2", kind: "Quotation", date: "not a date", status: "", amount: "", source: "quotation" },
        { id: "q3", number: "Q3", kind: "Quotation", date: "2026-05-05", status: "", amount: "", source: "quotation" },
      ],
    }));
    expect(out.map((e) => e.title)).toEqual(["Quotation Q3"]);
  });

  /* An uploaded bill is not a CRM document, so it would appear nowhere
     else — and a CRM invoice is already in the documents list, so adding
     the statement's copy too would show it twice. */
  it("adds an uploaded bill without duplicating a CRM invoice", () => {
    const out = customerHistory(profile({
      documents: [{ id: "i1", number: "INV-1", kind: "Tax invoice", date: "2026-07-01", status: "Sent", amount: "₹1,000", source: "invoice" }],
      statement: {
        rows: [
          { id: "invoice:i1", kind: "invoice", on: "2026-07-01", label: "Invoice INV-1", invoiceNo: "INV-1", change: 1000, currency: "INR", balance: 1000, writtenOff: false },
          { id: "invoice:b9", billId: "b9", kind: "invoice", on: "2026-08-01", label: "Invoice UP-9", invoiceNo: "UP-9", change: 2000, currency: "INR", balance: 2000, writtenOff: false },
        ],
      },
    }));
    const titles = out.map((e) => e.title);
    expect(titles.filter((t) => t.includes("INV-1"))).toHaveLength(1);
    expect(titles.some((t) => t.includes("UP-9"))).toBe(true);
  });

  it("lets a row point back at what it describes", () => {
    const out = customerHistory(profile({
      documents: [{ id: "q7", number: "Q7", kind: "Quotation", date: "2026-05-05", status: "", amount: "", source: "quotation" }],
    }));
    expect(out[0]?.ref).toEqual({ kind: "document", id: "q7" });
  });

  it("folds in logged activities once something writes them", () => {
    const out = customerHistory(profile({
      activities: [{ id: "a1", kind: "Call", at: "2026-09-09", summary: "Discussed renewal", by: "Kuldeep" }],
    }));
    expect(out[0]?.kind).toBe("activity");
    expect(out[0]?.detail).toContain("Discussed renewal");
  });
});

/**
 * Email, folded in beside everything else.
 *
 * Read live from the mailbox rather than from a send log — see
 * netlify/lib/customerThreads.mjs. The panel loads it separately from
 * WhatsApp and from the history itself, because three systems have three
 * different ways of being unavailable.
 */
describe("the email on an account", () => {
  const mail = (over = {}) => ({
    id: "e1", direction: "out" as const, at: "2026-12-19T10:00:00Z",
    subject: "Your quotation TZ/QT/2627/0311", preview: "Please find attached",
    hasAttachments: true, ...over,
  });

  it("puts an email in the timeline", () => {
    const out = customerHistory(profile(), [], [mail()]);
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe("email");
    expect(out[0]?.direction).toBe("out");
  });

  /* On an account with forty emails, forty titles reading "we emailed
     them" is a list nobody can read. The subject is the only part that
     says which email this was. */
  it("titles the row with the subject, not with a verb", () => {
    expect(customerHistory(profile(), [], [mail()])[0]?.title)
      .toBe("Your quotation TZ/QT/2627/0311");
  });

  it("still says which way it went", () => {
    const out = customerHistory(profile(), [], [mail({ direction: "in" as const })]);
    expect(out[0]?.detail).toContain("They emailed");
  });

  it("names a subject-less email rather than showing a blank row", () => {
    expect(customerHistory(profile(), [], [mail({ subject: "" })])[0]?.title).toBe("(no subject)");
  });

  it("says when there was an attachment", () => {
    expect(customerHistory(profile(), [], [mail()])[0]?.detail).toContain("attachment");
    expect(customerHistory(profile(), [], [mail({ hasAttachments: false })])[0]?.detail)
      .not.toContain("attachment");
  });

  it("sorts email in among the documents by date", () => {
    const out = customerHistory(
      profile({ documents: [{ id: "q1", number: "Q1", kind: "Quotation", date: "2026-12-18", status: "", amount: "", source: "quotation" }] }),
      [],
      [mail({ at: "2026-12-19T10:00:00Z" }), mail({ id: "e2", at: "2026-12-01T10:00:00Z" })],
    );
    expect(out.map((e) => e.kind)).toEqual(["email", "quotation", "email"]);
  });

  it("drops an email with no readable date", () => {
    expect(customerHistory(profile(), [], [mail({ at: "" })])).toHaveLength(0);
  });

  /* An account with no email read is not an account with no history. */
  it("leaves the rest of the history alone when there is no email", () => {
    const out = customerHistory(
      profile({ documents: [{ id: "q1", number: "Q1", kind: "Quotation", date: "2026-12-18", status: "", amount: "", source: "quotation" }] }),
      [], [],
    );
    expect(out).toHaveLength(1);
  });
});
