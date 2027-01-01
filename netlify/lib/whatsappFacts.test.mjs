import { describe, expect, it } from "vitest";
import { checkRecordType, daysBetween, factsFor, nameOf, RECORD_FOR } from "./whatsappFacts.mjs";
import { buildParams, TEMPLATES, TEMPLATE_NAMES } from "./whatsappTemplates.mjs";

const customer = { id: "c1", data: { company: "Acme Industries", contact: "Ravi Sharma", email: "ravi@acme.example" } };

/** What the whole chain produces: record in, the five strings Meta gets out. */
const sent = (template, args) => buildParams(template, factsFor(template, args)).values;

describe("a quotation", () => {
  const record = {
    id: "q1", number: "TZ/Q/26-27/0042", customer_id: "c1",
    data: {
      number: "TZ/Q/26-27/0042", date: "2026-11-10", sentAt: "2026-11-12", validUntil: "2026-11-22",
      items: [{ desc: "Microsoft 365 E3", qty: 10 }, { desc: "Visio Plan 2", qty: 2 }],
    },
  };

  it("tells the customer what was quoted and until when", () => {
    expect(sent("quotation_sent", { record, customer }))
      .toEqual(["Ravi Sharma", "TZ/Q/26-27/0042", "Microsoft 365 E3 ×10, Visio Plan 2 ×2", "22 Nov 2026"]);
  });

  it("chases it with the day it was SENT, not the day it was typed", () => {
    /* "I sent you this on the 12th" is about the conversation. The 10th is
       when somebody started writing it, which the customer never saw. */
    expect(sent("quotation_followup", { record, customer })[3]).toBe("12 Nov 2026");
  });

  it("falls back to the document date when it was never recorded as sent", () => {
    const never = { ...record, data: { ...record.data, sentAt: "" } };
    expect(sent("quotation_followup", { record: never, customer })[3]).toBe("10 Nov 2026");
  });
});

describe("a proforma", () => {
  const record = {
    id: "p1", number: "TZ/PI/26-27/0134", customer_id: "c1",
    data: {
      number: "TZ/PI/26-27/0134", date: "2026-11-10", sentAt: "2026-11-12", validUntil: "2026-11-22",
      items: [{ desc: "Microsoft 365 E3", qty: 10 }],
    },
  };

  it("names the proforma, not the quotation it came from", () => {
    expect(sent("proforma_sent", { record, customer, extra: { amount: 47200 } }))
      .toEqual(["Ravi Sharma", "TZ/PI/26-27/0134", "47,200", "22 Nov 2026"]);
  });

  it("chases it with the day it was SENT, like a quotation", () => {
    expect(sent("proforma_followup", { record, customer })[3]).toBe("12 Nov 2026");
    expect(sent("proforma_followup", { record, customer })[1]).toBe("TZ/PI/26-27/0134");
  });

  it("asks for the advance by naming the figure on the document", () => {
    expect(sent("proforma_advance_reminder", { record, customer, extra: { amount: 23600 } }))
      .toEqual(["Ravi Sharma", "TZ/PI/26-27/0134", "23,600", "12 Nov 2026"]);
  });

  /* THE FIGURE IS NEVER INVENTED. A document's total is computed where the
     document is drawn; if it did not arrive with the send, the blank is
     reported and the sender refuses rather than writing a plausible
     number into a message asking a customer for money. */
  it("reports the amount as missing rather than guessing at one", () => {
    const { missing } = buildParams("proforma_sent", factsFor("proforma_sent", { record, customer }));
    expect(missing).toContain("amount");
  });
});

describe("an order", () => {
  const record = {
    id: "o1", number: "TZ/SO/26-27/0007", customer_id: "c1",
    data: { number: "TZ/SO/26-27/0007", items: [{ desc: "Dell Latitude 5450", qty: 4 }], deliveredOn: "2026-11-15" },
  };

  it("says what was delivered and when", () => {
    expect(sent("order_delivered", { record, customer }))
      .toEqual(["Ravi Sharma", "TZ/SO/26-27/0007", "Dell Latitude 5450 ×4", "15 Nov 2026"]);
  });

  it("uses today when the record does not say when it went", () => {
    const undated = { ...record, data: { ...record.data, deliveredOn: "" } };
    expect(sent("order_delivered", { record: undated, customer, extra: { today: "2026-11-16" } })[3])
      .toBe("16 Nov 2026");
  });

  it("says where the licence keys were emailed", () => {
    const values = sent("licence_delivered", { record, customer, extra: { sentTo: "it@acme.example" } });
    expect(values[3]).toBe("it@acme.example");
  });

  it("falls back to the customer's own address for the keys", () => {
    expect(sent("licence_delivered", { record, customer })[3]).toBe("ravi@acme.example");
  });
});

describe("a payment", () => {
  const bill = {
    id: "b1", invoice_no: "TZ/INV/26-27/0042", customer_name: "Acme Industries",
    due_date: "2026-11-15", amount: 118000, amount_paid: 0, customer_id: "c1",
  };

  it("asks for what is still owed, not the invoice total", () => {
    /* A customer who has paid half must be chased for the half. */
    const part = { ...bill, amount_paid: 48000 };
    expect(sent("payment_due_reminder", { record: part, customer })[2]).toBe("70,000");
  });

  it("writes the amount the Indian way", () => {
    expect(sent("payment_due_reminder", { record: bill, customer }))
      .toEqual(["Ravi Sharma", "TZ/INV/26-27/0042", "1,18,000", "15 Nov 2026"]);
  });

  it("counts the days overdue from the due date", () => {
    const values = sent("payment_overdue_reminder", { record: bill, customer, extra: { today: "2026-11-23" } });
    expect(values[4]).toBe("8");
  });

  it("thanks them for what they actually paid, against the right invoice", () => {
    expect(sent("payment_received", { record: bill, customer, extra: { amount: 118000 } }))
      .toEqual(["Ravi Sharma", "1,18,000", "invoice TZ/INV/26-27/0042"]);
  });

  it("can be told it was against an order instead", () => {
    expect(sent("payment_received", { record: bill, customer, extra: { amount: 50000, against: "order TZ/SO/0007" } })[2])
      .toBe("order TZ/SO/0007");
  });
});

describe("a renewal", () => {
  const sub = { id: "s1", customer_id: "c1", data: { product: "Microsoft 365 E3", expiryDate: "2026-12-15" } };

  it("names the product and the date it runs out", () => {
    expect(sent("renewal_reminder", { record: sub, customer }))
      .toEqual(["Ravi Sharma", "Microsoft 365 E3", "15 Dec 2026"]);
  });

  it("falls back to the vendor when no product was typed", () => {
    const vague = { ...sub, data: { vendor: "Microsoft", expiryDate: "2026-12-15" } };
    expect(sent("renewal_reminder", { record: vague, customer })[1]).toBe("Microsoft");
  });
});

describe("a record with holes in it", () => {
  it("names every blank it could not fill, so the send is refused", () => {
    /* The sender writes this into the customer's history and sends
       nothing — better than a message with a hole papered over. */
    const { values, missing } = buildParams(
      "quotation_sent",
      factsFor("quotation_sent", { record: { id: "q", data: {} }, customer: null }),
    );
    expect(values).toHaveLength(4);
    expect(missing).toEqual(["customer", "quoteNo", "product", "validTill"]);
  });

  it("reports which facts were missing, so a preview can say so", () => {
    const { missing } = buildParams("quotation_sent", factsFor("quotation_sent", { record: { data: {} } }));
    expect(missing).toContain("quoteNo");
    expect(missing).toContain("customer");
  });
});

describe("who the customer is", () => {
  it("prefers the person, then the company", () => {
    expect(nameOf(customer)).toBe("Ravi Sharma");
    expect(nameOf({ data: { company: "Acme Industries" } })).toBe("Acme Industries");
    expect(nameOf({ customer_name: "Beta Ltd" })).toBe("Beta Ltd");
    expect(nameOf(null)).toBe("");
  });
});

describe("days between two dates", () => {
  it("counts forward from the due date", () => {
    expect(daysBetween("2026-11-15", "2026-11-23")).toBe(8);
    expect(daysBetween("2026-11-15", "2026-11-15")).toBe(0);
    expect(daysBetween("2026-11-15", "2026-11-12")).toBe(-3);
  });

  it("counts across a month end and a leap day", () => {
    expect(daysBetween("2026-01-30", "2026-02-02")).toBe(3);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });

  it("is not thrown by rubbish", () => {
    expect(daysBetween("", "2026-11-15")).toBe(0);
    expect(daysBetween("nonsense", "2026-11-15")).toBe(0);
  });
});

describe("asking for the wrong kind of record", () => {
  it("refuses a payment reminder about a quotation", () => {
    expect(checkRecordType("payment_due_reminder", "quote")).toMatch(/sent about a bill/);
  });

  it("allows the right one, and an unspecified one", () => {
    expect(checkRecordType("payment_due_reminder", "bill")).toBe("");
    expect(checkRecordType("payment_due_reminder", "")).toBe("");
  });

  it("refuses a template that does not exist", () => {
    expect(checkRecordType("made_up", "bill")).toMatch(/no WhatsApp template/);
  });
});

/**
 * EVERY DECLARED BLANK GETS A VALUE.
 *
 * buildParams walks the spec's param list and takes `facts[key]` for each
 * one. A key the facts do not supply becomes an empty string, and Meta
 * rejects a template parameter that is empty — so the whole message fails,
 * for one missing fact, on a template that otherwise reads perfectly.
 * Nothing else compares these two lists, and a renamed key breaks them
 * silently.
 *
 * WHAT THIS DOES NOT CATCH, said plainly so nobody trusts it for more than
 * it is worth: a spec declaring blanks that Meta's approved wording does
 * not have. The review request was specced with a `company` blank the
 * wording never had, and factsFor dutifully supplied a company name for
 * it — the two sides agreed with each other and the pair was wrong. Only
 * checkTemplate, which asks Meta for the real count, can see that, and it
 * is what caught it: "the approved wording uses 1 blank and the CRM fills
 * 2", on the preview, before a single message went out.
 *
 * AN EXTRA FACT IS HARMLESS, and in one place deliberate: the due and
 * overdue payment reminders share a branch, so the due one is handed a
 * daysOverdue it does not declare. buildParams never looks at it, and
 * forcing the two branches apart to satisfy a neater assertion would be
 * changing working code to suit a test.
 */
describe("the facts and the blanks they fill", () => {
  /* ONE FIXTURE PER KIND OF RECORD, because they are genuinely different
     rows. A quotation is a documents row whose facts live under `data`; a
     bill is a flat payment_bills row with its own column names. Feeding a
     document to a payment reminder would make this test fail on the
     fixture rather than on the code — which is how a real assertion gets
     quietly weakened until it passes. */
  const doc = {
    id: "r1", number: "TZ/26-27/0151", customer_id: "c1",
    data: {
      number: "TZ/26-27/0151", date: "2026-11-10", sentAt: "2026-11-12",
      validUntil: "2026-11-22", validTill: "2026-11-22", deliveredOn: "2026-11-18",
      /* A tax invoice carries a due date; invoice_sent is about one. */
      dueDate: "2026-12-10", currency: "INR",
      grand: 141600, sentTo: "ravi@acme.example",
      items: [{ desc: "Microsoft 365 E3", qty: 10 }],
    },
  };
  const bill = {
    id: "b1", customer_id: "c1", customer_name: "Acme Industries",
    invoice_no: "TZ/26-27/0151", due_date: "2026-12-10",
    amount: 141600, amount_paid: 0,
  };
  const subscription = {
    id: "s1", customer_id: "c1",
    /* `expiryDate` is the field a subscription actually carries — see
       domain/subscriptions. Guessing "renewsOn" from the blank's name gave
       a fixture that failed against correct code. */
    data: { product: "Microsoft 365 E3", expiryDate: "2027-01-01" },
  };
  const RECORDS = { quote: doc, proforma: doc, order: doc, invoice: doc, bill, subscription, customer };

  /* The extras a real caller passes in. Several templates name a figure
     that only exists where the document is drawn — a proforma's total, the
     day a reminder is being sent — so the record alone cannot fill them and
     is not meant to. Supplying them is what a sender does; it is not a
     fixture bent to make the assertion pass. */
  const extra = {
    amount: 141600, today: "2026-12-01", against: "TZ/26-27/0151",
    sentTo: "ravi@acme.example", senderCompany: "TechZoid Technologies",
  };

  it("SUPPLIES EVERY BLANK THE TEMPLATE DECLARES", () => {
    for (const name of TEMPLATE_NAMES) {
      const declared = TEMPLATES[name].params.map((p) => p.key);
      const facts = factsFor(name, { record: RECORDS[RECORD_FOR[name]] ?? doc, customer, extra });
      const unfilled = declared.filter((k) => String(facts[k] ?? "").trim() === "" && !Array.isArray(facts[k]));
      expect(unfilled, `${name} declares blanks nothing fills: ${unfilled.join(", ")}`).toEqual([]);
    }
  });

  it("fills the review request with the name alone", () => {
    /* The approved wording says "Hi {{1}}" and names TechZoid itself. */
    expect(sent("customer_review_request", { record: doc, customer })).toEqual(["Ravi Sharma"]);
  });
});

/* ── naming somebody who has no record ──────────────────────────────────
   The setup check on the Integrations page sends to a typed-in number
   with nothing behind it. Before `extra.customerName` was honoured the
   name it passed was silently dropped, and the two checks failed
   differently for the same reason: company_profile sent "Hello there,"
   and customer_review_request was refused for a blank Customer name. */
describe("a name passed in directly", () => {
  it("names the recipient when there is no customer record at all", () => {
    const facts = factsFor("customer_review_request", {
      record: null, customer: null, extra: { customerName: "Abhinav" },
    });
    expect(facts.customer).toBe("Abhinav");
  });

  it("fills company_profile rather than falling back to the greeting", () => {
    const facts = factsFor("company_profile", {
      record: null, customer: null, extra: { customerName: "Abhinav" },
    });
    expect(facts.customer).toBe("Abhinav");
    expect(facts.customer).not.toBe("there");
  });

  it("STILL PREFERS THE CUSTOMER'S OWN NAME when there is a record", () => {
    /* A real send never sets this. An override that could quietly replace
       a customer's name with something a caller invented is what the
       fallbacks exist to prevent — so a blank one must not win. */
    const facts = factsFor("company_profile", {
      record: null,
      customer: { data: { company: "Umbrella Trading" } },
      extra: { customerName: "" },
    });
    expect(facts.customer).toBe("Umbrella Trading");
  });

  it("changes nothing when no name is passed", () => {
    const facts = factsFor("company_profile", { record: null, customer: null, extra: {} });
    expect(facts.customer).toBe("there");
  });
});
