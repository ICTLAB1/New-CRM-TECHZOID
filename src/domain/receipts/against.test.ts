import { describe, expect, it } from "vitest";

import {
  canBePaid, receiptValue, settleable, settlementLabel, settlementOf,
  type SettleableDoc, type SettlingReceipt,
} from "./against";

/**
 * A receipt taken against the document it pays for.
 *
 * ASKED FOR: "in receipts, it should be against some PI or quotation
 * settled with the payment updated". Until now a receipt stood alone —
 * the statement showed an advance, the proforma went on saying Sent,
 * and only a person holding both knew they were the same money.
 *
 * The failures worth guarding are the ones that misstate money: a
 * proforma reported as settled by a receipt that was cancelled or
 * refunded, and a part payment either refused or silently treated as
 * the whole.
 *
 * Every customer, number and figure below is invented.
 */

const money = (n: number, c: string): string => `${c} ${n.toFixed(2)}`;

const pi = (over: Partial<SettleableDoc> = {}): SettleableDoc => ({
  kind: "proforma",
  id: "pi1",
  number: "TZ/PI/26-27/0032",
  date: "2026-12-01",
  total: 200000,
  currency: "INR",
  ...over,
});

const receipt = (over: Partial<SettlingReceipt> = {}): SettlingReceipt => ({
  id: "r1",
  number: "RV/26-27/0001",
  amount: 50000,
  currency: "INR",
  receivedOn: "2026-12-05",
  state: "issued",
  against: { kind: "proforma", id: "pi1", number: "TZ/PI/26-27/0032", date: "2026-12-01" },
  ...over,
});

describe("which documents money can arrive against", () => {
  /* One definition, because three screens ask it and a fourth decides
     whether to query the server on the answer. */

  it("takes a proforma and an invoice", () => {
    expect(canBePaid("proforma")).toBe(true);
    expect(canBePaid("invoice")).toBe(true);
  });

  it("REFUSES A QUOTATION — nobody settles an offer", () => {
    expect(canBePaid("quotation")).toBe(false);
  });

  it("REFUSES A PURCHASE ORDER — the money goes the other way", () => {
    expect(canBePaid("purchase_order")).toBe(false);
  });

  it("refuses anything it does not recognise", () => {
    expect(canBePaid("")).toBe(false);
    expect(canBePaid("challan")).toBe(false);
  });
});

describe("what a receipt leaves owing", () => {
  it("TAKES A PART PAYMENT AND SAYS WHAT IS LEFT", () => {
    /* The ordinary case: an advance now, the rest on delivery. */
    const s = settlementOf(pi(), [receipt()]);
    expect(s.paid).toBe(50000);
    expect(s.left).toBe(150000);
    expect(s.settled).toBe(false);
    expect(settlementLabel(s, money)).toBe("INR 50000.00 received, INR 150000.00 still due");
  });

  it("adds up several receipts against the same document", () => {
    const s = settlementOf(pi(), [
      receipt(),
      receipt({ id: "r2", number: "RV/26-27/0002", amount: 150000, receivedOn: "2026-12-20" }),
    ]);
    expect(s.paid).toBe(200000);
    expect(s.settled).toBe(true);
    expect(settlementLabel(s, money)).toBe("Settled — INR 200000.00 received");
  });

  it("settles on the paisa, not a rupee short of it", () => {
    expect(settlementOf(pi({ total: 1000 }), [receipt({ amount: 999.999 })]).settled).toBe(true);
  });

  it("SAYS SO WHEN MORE CAME IN THAN WAS ASKED FOR", () => {
    /* Quietly reporting it as settled hides a credit the customer is
       owed, or a receipt filed against the wrong document. */
    const s = settlementOf(pi(), [receipt({ amount: 250000 })]);
    expect(s.over).toBe(true);
    expect(s.left).toBe(0);
    expect(settlementLabel(s, money)).toContain("more than this asks for");
  });

  it("ignores a receipt taken against something else", () => {
    const other = receipt({ against: { kind: "proforma", id: "pi9", number: "X", date: "2026-11-01" } });
    expect(settlementOf(pi(), [other]).paid).toBe(0);
  });

  it("ignores a receipt taken against nothing at all", () => {
    expect(settlementOf(pi(), [receipt({ against: null })]).paid).toBe(0);
  });
});

describe("money that is not really there", () => {
  it("DOES NOT LET A CANCELLED VOUCHER PAY FOR ANYTHING", () => {
    /* It is kept so its serial stays accounted for. It bought nothing. */
    expect(receiptValue(receipt({ state: "cancelled" }))).toBe(0);
    expect(settlementOf(pi(), [receipt({ state: "cancelled" })]).settled).toBe(false);
  });

  it("TAKES A REFUND BACK OFF WHAT WAS PAID", () => {
    /* Money that went back cannot settle a proforma; reporting it as
       settled is how a document is never chased. */
    const s = settlementOf(pi({ total: 50000 }), [receipt({ refunded: 50000 })]);
    expect(s.paid).toBe(0);
    expect(s.settled).toBe(false);
  });

  it("counts a part refund as a part payment", () => {
    expect(receiptValue(receipt({ amount: 50000, refunded: 20000 }))).toBe(30000);
  });

  it("A DOCUMENT FOR NOTHING IS NOT SETTLED BY NOTHING", () => {
    /* Without this a proforma whose total could not be read would
       report itself paid the moment the screen loaded. */
    const s = settlementOf(pi({ total: 0 }), []);
    expect(s.settled).toBe(false);
    expect(settlementLabel(s, money)).toBe("");
  });
});

describe("which documents are offered", () => {
  const inv: SettleableDoc & { status?: string } = {
    kind: "invoice", id: "inv1", number: "TTPL/26-27/0400",
    date: "2026-12-10", total: 100000, currency: "INR", status: "Issued",
  };

  it("offers a proforma and an invoice, newest first", () => {
    const out = settleable([{ ...pi(), status: "Sent" }, inv], []);
    expect(out.map((d) => d.id)).toEqual(["inv1", "pi1"]);
  });

  it("LEAVES OUT WHAT IS ALREADY SETTLED", () => {
    /* A list of twenty of which two can be chosen is one somebody has
       to read twice. */
    const out = settleable([{ ...pi(), status: "Sent" }, inv], [receipt({ amount: 200000 })]);
    expect(out.map((d) => d.id)).toEqual(["inv1"]);
  });

  it("leaves out a draft, and anything cancelled", () => {
    const out = settleable([
      { ...pi(), id: "d1", status: "Draft" },
      { ...pi(), id: "c1", status: "Cancelled" },
    ], []);
    expect(out).toEqual([]);
  });

  it("still offers one that is only part paid", () => {
    const out = settleable([{ ...pi(), status: "Sent" }], [receipt()]);
    expect(out.map((d) => d.id)).toEqual(["pi1"]);
  });
});
