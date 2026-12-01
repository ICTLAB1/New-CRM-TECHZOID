import { describe, expect, it } from "vitest";
import { billFromWonDeal, type ScannedFacts, type WonDeal } from "./fromWonDeal";

/**
 * All names, numbers and figures invented.
 *
 * What is being tested here is a precedence rule, so almost every case is
 * the same shape: the deal says one thing, the uploaded invoice says
 * another, and exactly one of them is supposed to end up on the bill that
 * gets chased for money.
 */

const deal = (over: Partial<WonDeal> = {}): WonDeal => ({
  customerId: "cust-7",
  customerName: "Ridgeway Components",
  number: "TZ/Q/26-27/0042",
  amount: 141600,
  currency: "INR",
  contactName: "Priya Nair",
  email: "priya@example.invalid",
  phone: "9811000001",
  ...over,
});

const FALLBACK = { invoiceDate: "2026-12-01", creditDays: 30, currency: "INR" };

const run = (scanned?: ScannedFacts | null, over: Partial<WonDeal> = {}) =>
  billFromWonDeal({ deal: deal(over), scanned, fallback: FALLBACK });

const FULL: ScannedFacts = {
  invoiceNo: "TZ/26-27/0151",
  invoiceDate: "2026-11-20",
  amount: 141600,
  currency: "INR",
  creditDays: 45,
  poNumber: "PO-8812",
};

describe("who the invoice belongs to", () => {
  it("TAKES THE CUSTOMER FROM THE DEAL, NEVER FROM THE FILE", () => {
    /* The salesperson has just marked this deal won, so the customer is
       known for certain. Reading a company name off a PDF and matching it
       against the customer list is a guess, and a wrong guess here files
       the invoice — and every reminder chasing it — under somebody else. */
    const out = run({ ...FULL, invoiceNo: "X-1" });
    expect(out.facts.customerId).toBe("cust-7");
    expect(out.facts.customerName).toBe("Ridgeway Components");
  });

  it("keeps the deal's customer even when the file names a different company", () => {
    /* A letterhead saying "Ridgeway Components Pvt Ltd", a group company,
       or simply a misread — none of them is a reason to re-decide who owes
       the money. */
    const out = billFromWonDeal({
      deal: deal(),
      scanned: { ...FULL, contactName: "Someone Else" },
      fallback: FALLBACK,
    });
    expect(out.facts.customerId).toBe("cust-7");
    expect(out.facts.customerName).toBe("Ridgeway Components");
  });
});

describe("which figures end up on the bill", () => {
  it("TAKES THE INVOICE NUMBER, DATE AND AMOUNT FROM THE FILE", () => {
    /* The upload is the document the customer actually holds, and the one
       they will pay against. A reminder quoting the deal instead quotes a
       document that does not exist. */
    const out = run({ ...FULL, amount: 118000 });
    expect(out.facts.invoiceNo).toBe("TZ/26-27/0151");
    expect(out.facts.invoiceDate).toBe("2026-11-20");
    expect(out.facts.amount).toBe(118000);
  });

  it("FALLS BACK TO THE DEAL'S VALUE when the reader found no amount", () => {
    const out = run({ invoiceNo: "TZ/26-27/0151" });
    expect(out.facts.amount).toBe(141600);
  });

  it("fills the contact from the deal where the file had none", () => {
    const out = run(FULL);
    expect(out.facts.contactName).toBe("Priya Nair");
    expect(out.facts.email).toBe("priya@example.invalid");
    expect(out.facts.phone).toBe("9811000001");
  });

  it("prefers the file's contact when it read one", () => {
    /* The invoice names who it was billed to, which is likelier to be the
       accounts contact who pays than the salesperson's day-to-day one. */
    const out = run({ ...FULL, email: "accounts@example.invalid" });
    expect(out.facts.email).toBe("accounts@example.invalid");
  });

  it("works with no file read at all, rather than producing nothing", () => {
    /* Somebody who uploads a photo the reader cannot make sense of should
       still get a bill seeded from the deal, to correct by hand. The
       alternative — refusing — sends them back to typing it from scratch,
       which is what this feature exists to avoid. */
    const out = run(null);
    expect(out.facts.amount).toBe(141600);
    expect(out.facts.customerId).toBe("cust-7");
    expect(out.facts.invoiceDate).toBe("2026-12-01");
    expect(out.unread).toBe(true);
  });

  it("COUNTS AN EMPTY READING AS UNREAD, not as a successful scan", () => {
    /* A reader that answers with blank strings has failed exactly as
       completely as one that threw, and the person checking the form needs
       to be told the same thing. */
    expect(run({ invoiceNo: "", amount: 0 }).unread).toBe(true);
    expect(run({ invoiceNo: "TZ/26-27/0151" }).unread).toBe(false);
    expect(run({ amount: 118000 }).unread).toBe(false);
  });
});

describe("when the invoice and the deal name different money", () => {
  it("REPORTS THE DISAGREEMENT RATHER THAN PICKING A WINNER QUIETLY", () => {
    /* ₹1,18,000 billed against a ₹1,41,600 deal is either a part bill or
       the wrong file picked. Both need a human; neither is something to
       decide here and move on from. */
    const out = run({ ...FULL, amount: 118000 });
    expect(out.mismatch).toEqual({ invoiced: 118000, deal: 141600, currency: "INR" });
    /* And the invoice still wins, because it is what was actually sent. */
    expect(out.facts.amount).toBe(118000);
  });

  it("says nothing when they agree", () => {
    expect(run(FULL).mismatch).toBeNull();
  });

  it("DOES NOT CALL A MISSING FIGURE A DISAGREEMENT", () => {
    /* One side not knowing is not the two sides contradicting each other.
       A warning on every unreadable scan is a warning nobody reads. */
    expect(run({ invoiceNo: "TZ/26-27/0151" }).mismatch).toBeNull();
    expect(run({ ...FULL, amount: 118000 }, { amount: 0 }).mismatch).toBeNull();
  });
});

describe("when the money is due", () => {
  it("takes the credit terms the invoice states", () => {
    expect(run({ ...FULL, creditDays: 45 }).facts.creditDays).toBe(45);
    expect(run({ ...FULL, creditDays: 45 }).facts.dueDate).toBe("2027-01-04");
  });

  it("WORKS CREDIT DAYS OUT FROM A DUE DATE when only that was printed", () => {
    /* Most invoices print "Due 05 Jan 2027" and no term at all. Reading
       that as the workspace default of 30 days would move every reminder
       for this bill. */
    const out = run({ invoiceNo: "A-1", invoiceDate: "2026-11-20", creditDays: null, dueDate: "2027-01-04" });
    expect(out.facts.creditDays).toBe(45);
    expect(out.facts.dueDate).toBe("2027-01-04");
  });

  it("prefers the stated term over a printed due date when both appear", () => {
    const out = run({ ...FULL, creditDays: 45, dueDate: "2026-12-05" });
    expect(out.facts.creditDays).toBe(45);
  });

  it("REFUSES A DUE DATE BEFORE THE INVOICE DATE, which is a misread", () => {
    /* Not a bill that was overdue the day it was raised. Recomputing from
       credit days chases late, which is recoverable; accusing a customer of
       being overdue on a fresh invoice is not. */
    const out = run({ invoiceNo: "A-1", invoiceDate: "2026-11-20", dueDate: "2026-10-01" });
    expect(out.facts.dueDate).toBe("2026-12-20");
    expect(out.facts.creditDays).toBe(30);
  });

  it("ignores a date that is not a date", () => {
    const out = run({ invoiceNo: "A-1", invoiceDate: "20 Nov 2026" });
    expect(out.facts.invoiceDate).toBe("2026-12-01");
  });

  it("treats cash-on-delivery as zero days, not as 'nothing stated'", () => {
    /* `creditDays: 0` is a real term and falsy, which is how it would
        otherwise turn into the 30-day default and stop chasing for a month. */
    const out = run({ invoiceNo: "A-1", invoiceDate: "2026-11-20", creditDays: 0 });
    expect(out.facts.creditDays).toBe(0);
    expect(out.facts.dueDate).toBe("2026-11-20");
  });
});

describe("what the bill says about where it came from", () => {
  it("NAMES THE DEAL, so the bill can be traced back to the quotation", () => {
    expect(run(FULL).facts.notes).toContain("Won from TZ/Q/26-27/0042");
  });

  it("keeps the customer's PO number, which is what they will quote back", () => {
    expect(run(FULL).facts.notes).toContain("PO: PO-8812");
  });

  it("does not leave empty lines where a fact was missing", () => {
    const out = run({ invoiceNo: "A-1" });
    expect(out.facts.notes).toBe("Won from TZ/Q/26-27/0042");
  });
});
