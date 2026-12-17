import { describe, expect, it } from "vitest";
import {
  blankVoucher, financialYear, nextSerial, placeOfSupplyLabel, RATE_WHEN_UNKNOWN,
  serialProblem, seriesPrefix, unadjusted, voucherProblem, voucherTax,
  type ReceiptVoucher,
} from "./voucher";

const voucher = (over: Partial<ReceiptVoucher> = {}): ReceiptVoucher => ({
  ...blankVoucher("u1", "co1"),
  customerId: "c1",
  customerName: "Acme Manufacturing India Pvt Ltd",
  number: "TZ/RV/2627/01",
  receivedOn: "2026-12-17",
  amount: 118000,
  description: "Advance against supply of Microsoft 365 licences",
  supply: "services",
  taxRate: 18,
  placeOfSupply: "Delhi",
  sellerState: "Delhi",
  ...over,
});

describe("the serial on a receipt voucher", () => {
  it("accepts the shape the rules allow", () => {
    expect(serialProblem("TZ/RV/2627/01")).toBe("");
    expect(serialProblem("RV-26-27-0001")).toBe("");
    expect(serialProblem("1")).toBe("");
  });

  it("refuses one over sixteen characters, and says how long it is", () => {
    /* The usual way this breaks is a series that looks tidy on screen:
       "TZ/RV/2026-27/0001" is eighteen. */
    const problem = serialProblem("TZ/RV/2026-27/0001");
    expect(problem).toContain("18 characters");
    expect(problem).toContain("at most 16");
  });

  it("refuses characters the rules do not allow", () => {
    expect(serialProblem("TZ RV 01")).toMatch(/letters, numerals, hyphen and slash/);
    expect(serialProblem("TZ#RV#01")).toMatch(/letters, numerals, hyphen and slash/);
  });

  it("refuses an empty one rather than issuing an unnumbered document", () => {
    expect(serialProblem("")).toMatch(/needs a serial number/);
    expect(serialProblem("   ")).toMatch(/needs a serial number/);
  });
});

describe("the tax on an advance", () => {
  it("backs the tax out of the money that arrived", () => {
    /* A customer who sends 1,18,000 against an 18% service has paid
       1,00,000 plus tax. Charging 18% ON the 1,18,000 would show them
       owing tax on money they have already paid in full. */
    const t = voucherTax(voucher());
    expect(t.taxable).toBe(100000);
    expect(t.tax).toBe(18000);
    expect(t.total).toBe(118000);
  });

  it("splits it into CGST and SGST within one state", () => {
    const t = voucherTax(voucher());
    expect(t.intra).toBe(true);
    expect(t.cgst).toBe(9000);
    expect(t.sgst).toBe(9000);
    expect(t.igst).toBe(0);
  });

  it("charges IGST across states", () => {
    const t = voucherTax(voucher({ placeOfSupply: "Maharashtra" }));
    expect(t.intra).toBe(false);
    expect(t.igst).toBe(18000);
    expect(t.cgst).toBe(0);
    expect(t.sgst).toBe(0);
  });

  it("never lets the two halves disagree with the total by a paisa", () => {
    /* 5% on 1,000.33 does not halve evenly. The remainder goes to SGST
       so that CGST + SGST is exactly the tax. */
    const t = voucherTax(voucher({ amount: 1000.33, taxRate: 5 }));
    expect(t.cgst + t.sgst).toBeCloseTo(t.tax, 2);
    expect(t.taxable + t.tax).toBeCloseTo(t.total, 2);
  });

  it("charges nothing on an advance against goods, and cites why", () => {
    const t = voucherTax(voucher({ supply: "goods" }));
    expect(t.tax).toBe(0);
    expect(t.rate).toBeNull();
    expect(t.taxable).toBe(118000);
    /* The nil has to say under what it arises, or the document invites
       the question "did they forget?". */
    expect(t.notes[0]).toContain("Notification No. 66/2017-Central Tax dated 15.11.2017");
  });

  it("adds the tax on top of a 'plus GST' advance rather than backing it out", () => {
    /* The rules do not say whether a bare advance is gross or net. It is
       a contract question, so it is a field — and on an exclusive one the
       total is more than the money that arrived, which is the truth. */
    const t = voucherTax(voucher({ amount: 100000, amountIsInclusive: false }));
    expect(t.taxable).toBe(100000);
    expect(t.tax).toBe(18000);
    expect(t.total).toBe(118000);
    expect(t.inclusive).toBe(false);
  });

  it("defaults to inclusive, which never asks for more than they sent", () => {
    expect(voucherTax(voucher()).inclusive).toBe(true);
    expect(voucherTax(voucher()).total).toBe(118000);
  });

  it("falls back to the named rate when the rate is not determinable, and says so", () => {
    const t = voucherTax(voucher({ taxRate: null }));
    expect(t.rate).toBe(RATE_WHEN_UNKNOWN);
    expect(t.notes.some((n) => n.includes("not determinable"))).toBe(true);
    expect(t.notes.some((n) => n.includes(`${RATE_WHEN_UNKNOWN}%`))).toBe(true);
  });

  it("treats a supply whose nature it cannot determine as inter-State", () => {
    /* The proviso is about the NATURE of the supply — inter-State or
       intra — which cannot be decided without both states. */
    const t = voucherTax(voucher({ placeOfSupply: "" }));
    expect(t.intra).toBe(false);
    expect(t.igst).toBe(18000);
    expect(t.notes.some((n) => n.includes("nature of the supply"))).toBe(true);
    expect(t.notes.some((n) => n.includes("inter-State"))).toBe(true);
  });

  it("will not call it intra-State when our own state is unknown", () => {
    /* Both halves are needed to say the two are the same. */
    const t = voucherTax(voucher({ sellerState: "" }));
    expect(t.intra).toBe(false);
    expect(t.notes.some((n) => n.includes("inter-State"))).toBe(true);
  });

  it("matches two states however they were cased", () => {
    expect(voucherTax(voucher({ placeOfSupply: "delhi", sellerState: "Delhi" })).intra).toBe(true);
  });

  it("says both things when neither the rate nor the place is determinable", () => {
    const t = voucherTax(voucher({ taxRate: null, placeOfSupply: "" }));
    expect(t.notes).toHaveLength(2);
    expect(t.rate).toBe(RATE_WHEN_UNKNOWN);
    expect(t.igst).toBe(t.tax);
  });

  it("charges nothing at a rate of nil without pretending otherwise", () => {
    const t = voucherTax(voucher({ taxRate: 0 }));
    expect(t.rate).toBe(0);
    expect(t.tax).toBe(0);
    expect(t.taxable).toBe(118000);
  });
});

describe("the place of supply", () => {
  it("carries the state code beside the name", () => {
    expect(placeOfSupplyLabel("Delhi")).toBe("Delhi (07)");
    expect(placeOfSupplyLabel("Maharashtra")).toBe("Maharashtra (27)");
  });

  it("prints a state it does not recognise rather than dropping it", () => {
    expect(placeOfSupplyLabel("Somewhere Else")).toBe("Somewhere Else");
  });

  it("is empty for a state nobody gave", () => {
    expect(placeOfSupplyLabel("")).toBe("");
  });
});

describe("what is left of an advance", () => {
  it("is the whole of one nothing has been set against", () => {
    expect(unadjusted(voucher())).toBe(118000);
  });

  it("is the remainder of a part-adjusted one", () => {
    expect(unadjusted(voucher({ adjusted: 18000 }))).toBe(100000);
  });

  it("is nothing once it is fully adjusted", () => {
    expect(unadjusted(voucher({ adjusted: 118000, state: "adjusted" }))).toBe(0);
  });

  it("is nothing for one refunded or cancelled", () => {
    expect(unadjusted(voucher({ state: "refunded" }))).toBe(0);
    expect(unadjusted(voucher({ state: "cancelled" }))).toBe(0);
  });

  it("never goes negative on an over-adjusted record", () => {
    expect(unadjusted(voucher({ adjusted: 999999 }))).toBe(0);
  });
});

describe("what stops a voucher being issued", () => {
  it("passes a complete one", () => {
    expect(voucherProblem(voucher())).toBe("");
  });

  it("refuses one with no amount — there is nothing to receipt", () => {
    expect(voucherProblem(voucher({ amount: 0 }))).toMatch(/needs the amount/);
  });

  it("refuses one with no customer on it", () => {
    expect(voucherProblem(voucher({ customerName: "" }))).toMatch(/needs the customer/);
  });

  it("refuses one that does not say what the advance is against", () => {
    /* A receipt voucher has to describe the supply. */
    expect(voucherProblem(voucher({ description: "" }))).toMatch(/describe the supply/);
  });

  it("refuses one with no date", () => {
    expect(voucherProblem(voucher({ receivedOn: "" }))).toMatch(/needs the date/);
  });

  it("reports the serial first, because it is the one that cannot be fixed later", () => {
    expect(voucherProblem(voucher({ number: "", amount: 0 }))).toMatch(/serial number/);
  });
});

describe("the series a serial comes from", () => {
  it("runs April to March", () => {
    expect(financialYear("2026-04-01")).toBe("26-27");
    expect(financialYear("2027-03-31")).toBe("26-27");
    expect(financialYear("2026-03-31")).toBe("25-26");
    expect(financialYear("2026-12-17")).toBe("26-27");
  });

  it("is empty for a date nobody gave", () => {
    expect(financialYear("")).toBe("");
  });

  it("builds a prefix inside the sixteen-character cap", () => {
    const prefix = seriesPrefix("RV", "2026-12-17");
    expect(prefix).toBe("RV/26-27/");
    expect(serialProblem(`${prefix}0001`)).toBe("");
  });

  it("tolerates a prefix somebody typed with a trailing slash", () => {
    expect(seriesPrefix("RV/", "2026-12-17")).toBe("RV/26-27/");
  });

  it("starts at one in an empty series", () => {
    expect(nextSerial("RV/26-27/", [])).toBe("RV/26-27/0001");
  });

  it("follows the highest spent, not the count", () => {
    /* A cancelled voucher keeps its serial. Counting rows would hand it
       out a second time. */
    expect(nextSerial("RV/26-27/", ["RV/26-27/0001", "RV/26-27/0007"])).toBe("RV/26-27/0008");
  });

  it("ignores serials from another year's series", () => {
    expect(nextSerial("RV/26-27/", ["RV/25-26/0042", "RV/26-27/0003"])).toBe("RV/26-27/0004");
  });

  it("ignores anything after the prefix that is not a number", () => {
    expect(nextSerial("RV/26-27/", ["RV/26-27/000A", "RV/26-27/0002"])).toBe("RV/26-27/0003");
  });

  it("matches a prefix however it was cased", () => {
    expect(nextSerial("RV/26-27/", ["rv/26-27/0009"])).toBe("RV/26-27/0010");
  });

  it("gives nothing rather than a serial the rules would not allow", () => {
    /* Better to ask for one than to issue a document whose serial is
       eighteen characters long. */
    expect(nextSerial("TZ/RECEIPT/2026-27/", [])).toBe("");
  });
});
