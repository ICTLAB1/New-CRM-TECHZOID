import { describe, expect, it } from "vitest";

import {
  againstLabel, alreadyBilled, alreadyBilledWarning, billableDocuments, billsAgainst,
  linkTo, suggestAgainst, type BillLike, type OfferedDocument,
} from "./against";

/**
 * REPORTED: "There are no options to upload invoice against some order or
 * some quotation ... Invoice must be against a quotation ... Everything
 * must be interconnected."
 */

const doc = (o: Partial<OfferedDocument> = {}): OfferedDocument => ({
  id: "q1",
  number: "TZ/QT/2627/0117",
  kind: "Quotation",
  source: "quotation",
  date: "2026-12-01",
  amount: 73080,
  currency: "INR",
  status: "Sent",
  ...o,
});

const bill = (o: Partial<BillLike> = {}): BillLike => ({
  id: "b1",
  invoiceNo: "TTPL/2026-27/399",
  ...o,
});

describe("which documents may be billed", () => {
  it("offers a quotation that was actually sent", () => {
    expect(billableDocuments([doc()])).toHaveLength(1);
  });

  it("never offers a draft, a cancelled or a lost one", () => {
    /* Billing against a quotation the customer never saw. */
    for (const status of ["Draft", "Cancelled", "Lost", "Expired"]) {
      expect(billableDocuments([doc({ status })])).toHaveLength(0);
    }
  });

  it("never offers a tax invoice", () => {
    /* The uploaded file IS the invoice; billing it against another
       invoice would say this invoice invoices that invoice. */
    expect(billableDocuments([doc({ source: "invoice", kind: "Tax invoice" })])).toHaveLength(0);
  });

  it("offers a proforma, which is a thing customers pay against", () => {
    expect(billableDocuments([doc({ source: "proforma", kind: "Proforma invoice" })])).toHaveLength(1);
  });
});

describe("what has already been billed", () => {
  const linked = bill({ against: { source: "quotation", id: "q1", number: "TZ/QT/2627/0117" } });

  it("groups the bills by the document each one answers", () => {
    const map = billsAgainst([linked, bill({ id: "b2", invoiceNo: "X" })]);
    expect(map.get("q1")?.map((b) => b.id)).toEqual(["b1"]);
    expect(map.has("")).toBe(false);
  });

  it("warns, naming the invoice that already bills it", () => {
    expect(alreadyBilledWarning("q1", [linked]))
      .toMatch(/already been invoiced by TTPL\/2026-27\/399/);
  });

  it("warns but does not refuse — a quote can be billed in two halves", () => {
    /* Part shipment, a revised order, an annual licence split across two
       invoices. A CRM that forbade this would be wrong more often than
       the person using it. */
    const warning = alreadyBilledWarning("q1", [linked]);
    expect(warning).toMatch(/only if it is a separate bill/);
  });

  it("counts them when there is more than one", () => {
    const second = bill({ id: "b2", invoiceNo: "TTPL/2026-27/400", against: linked.against });
    expect(alreadyBilledWarning("q1", [linked, second])).toMatch(/already been invoiced 2 times/);
  });

  it("does not warn a bill about itself when it is edited again", () => {
    expect(alreadyBilled("q1", [linked], "b1")).toHaveLength(0);
    expect(alreadyBilledWarning("q1", [linked], "b1")).toBeNull();
  });

  it("says nothing where nothing is linked", () => {
    expect(alreadyBilledWarning("", [linked])).toBeNull();
    expect(alreadyBilledWarning("q1", [])).toBeNull();
  });
});

describe("suggesting the document an invoice bills", () => {
  const quote = doc();
  const other = doc({ id: "q2", number: "TZ/QT/2627/0118", amount: 500000 });

  it("takes the one the invoice itself names", () => {
    /* The surest signal there is: our reference printed on their bill. */
    const picked = suggestAgainst({
      documents: [quote, other], bills: [],
      reference: "Against TZ/QT/2627/0118 dated 1 Dec",
    });
    expect(picked?.id).toBe("q2");
  });

  it("ignores spacing and case in that number", () => {
    const picked = suggestAgainst({
      documents: [quote, other], bills: [], reference: "tz/qt/2627/0118",
    });
    expect(picked?.id).toBe("q2");
  });

  it("falls back to the only unbilled one whose total matches", () => {
    const picked = suggestAgainst({ documents: [quote, other], bills: [], amount: 73080 });
    expect(picked?.id).toBe("q1");
  });

  it("falls back again to the only unbilled document at all", () => {
    expect(suggestAgainst({ documents: [quote], bills: [] })?.id).toBe("q1");
  });

  it("suggests nothing rather than guessing between two", () => {
    /* An invoice attached to the WRONG quotation is worse than one
       attached to none. */
    expect(suggestAgainst({ documents: [quote, other], bills: [] })).toBeNull();
  });

  it("skips one that is already billed", () => {
    const billed = bill({ against: linkTo(quote) });
    expect(suggestAgainst({ documents: [quote, other], bills: [billed] })?.id).toBe("q2");
  });

  it("suggests nothing when there is nothing to suggest", () => {
    expect(suggestAgainst({ documents: [], bills: [] })).toBeNull();
    expect(suggestAgainst({ documents: [doc({ status: "Draft" })], bills: [] })).toBeNull();
  });
});

describe("how the link reads", () => {
  it("names the kind and the number", () => {
    expect(againstLabel(linkTo(doc()))).toBe("Quotation TZ/QT/2627/0117");
    expect(againstLabel(linkTo(doc({ source: "proforma", number: "TZ/PI/2627/0042" }))))
      .toBe("Proforma TZ/PI/2627/0042");
  });

  it("says nothing at all for a bill that answers no document", () => {
    expect(againstLabel(null)).toBe("");
    expect(againstLabel(undefined)).toBe("");
    expect(againstLabel({ source: "quotation", id: "q1", number: "" })).toBe("");
  });

  it("keeps the number beside the id, so the link survives the document", () => {
    /* A deleted quotation must not turn the invoice's history into a
       dangling id nobody can read. */
    expect(linkTo(doc())).toEqual({
      source: "quotation", id: "q1", number: "TZ/QT/2627/0117",
    });
  });
});
