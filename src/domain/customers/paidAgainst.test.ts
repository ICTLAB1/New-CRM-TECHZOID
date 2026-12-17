import { describe, expect, it } from "vitest";
import { paidAgainst, paidFor } from "./paidAgainst";
import { buildStatement, ledgerBills, type LedgerBill } from "./ledger";

const bill = (over: Partial<LedgerBill> = {}): LedgerBill => ({
  id: "b1",
  invoiceNo: "TZ/INV/2026-27/0030",
  invoiceDate: "2026-05-10",
  amount: 100000,
  currency: "INR",
  status: "open",
  payments: [],
  ...over,
});

const stateOf = (bills: LedgerBill[], no = "TZ/INV/2026-27/0030") =>
  paidFor(paidAgainst(buildStatement(bills)), no);

describe("what has been paid against an invoice", () => {
  it("knows an invoice nobody has paid anything on", () => {
    expect(stateOf([bill()])).toMatchObject({ billed: 100000, paid: 0, outstanding: 100000, settled: false });
  });

  it("knows a part payment", () => {
    const s = stateOf([bill({ payments: [{ id: "p1", date: "2026-06-01", amount: 40000 }] })]);
    expect(s).toMatchObject({ paid: 40000, outstanding: 60000, settled: false });
  });

  it("knows one that is settled", () => {
    const s = stateOf([bill({ payments: [{ id: "p1", date: "2026-06-01", amount: 100000 }] })]);
    expect(s).toMatchObject({ outstanding: 0, settled: true });
  });

  it("adds up payments made in instalments", () => {
    const s = stateOf([bill({
      payments: [
        { id: "p1", date: "2026-06-01", amount: 30000 },
        { id: "p2", date: "2026-07-01", amount: 30000 },
        { id: "p3", date: "2026-08-01", amount: 40000 },
      ],
    })]);
    expect(s).toMatchObject({ paid: 100000, outstanding: 0, settled: true });
  });

  it("owes nothing on an invoice that was written off, and says which it was", () => {
    const s = stateOf([bill({ status: "written_off" })]);
    expect(s).toMatchObject({ outstanding: 0, writtenOff: true });
    /* Written off is not paid, and a row must not claim it was. */
    expect(s?.settled).toBe(false);
  });

  it("matches the two numbers however they were spaced or cased", () => {
    const map = paidAgainst(buildStatement([bill()]));
    expect(paidFor(map, "tz/inv/2026-27/0030 ")).not.toBeNull();
  });

  it("says nothing about an invoice no bill tracks", () => {
    expect(stateOf([bill()], "SOME/OTHER/0001")).toBeNull();
  });

  it("attaches nothing to an invoice with no number", () => {
    /* Matching on blank would hang every untracked payment on every
       unnumbered invoice. */
    const map = paidAgainst(buildStatement([bill({ invoiceNo: "" })]));
    expect(paidFor(map, "")).toBeNull();
    expect(map.size).toBe(0);
  });

  it("does not call an invoice of nothing a paid one", () => {
    const s = stateOf([bill({ amount: 0 })]);
    expect(s).toMatchObject({ billed: 0, settled: false });
  });

  it("works from a CRM invoice the tracker never saw", () => {
    /* The statement takes in both; so does this. A CRM invoice marked
       paid is settled, and its row should say so. */
    const map = paidAgainst(buildStatement(ledgerBills({
      invoices: [{ id: "d1", number: "TZ/INV/2026-27/0031", date: "2026-06-01", status: "Paid", amount: 50000 }],
    })));
    expect(paidFor(map, "TZ/INV/2026-27/0031")).toMatchObject({ outstanding: 0, settled: true });
  });
});
