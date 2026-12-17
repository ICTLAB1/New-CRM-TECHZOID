import { describe, expect, it } from "vitest";
import { voucherModel } from "./voucherModel";
import { blankVoucher, type ReceiptVoucher } from "./voucher";

const money = (n: number) => `Rs. ${n.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

const COMPANY = {
  name: "TechZoid Technologies Private Limited",
  address: "407, 4th Floor, Pearl Business Park",
  city: "New Delhi", state: "Delhi", pincode: "110034", country: "India",
  gstin: "07AAGCT9158R1Z0",
};

const voucher = (over: Partial<ReceiptVoucher> = {}): ReceiptVoucher => ({
  ...blankVoucher("u1", "co1"),
  customerName: "Acme Manufacturing India Pvt Ltd",
  number: "RV/26-27/0001",
  receivedOn: "2026-12-17",
  amount: 118000,
  description: "Advance against supply of Microsoft 365 licences",
  method: "NEFT",
  reference: "N7781",
  supply: "services",
  taxRate: 18,
  placeOfSupply: "Delhi",
  sellerState: "Delhi",
  ...over,
});

const build = (v: Partial<ReceiptVoucher> = {}, customer: Record<string, string> | null = null) =>
  voucherModel({
    voucher: voucher(v),
    company: COMPANY,
    customer: customer ?? { city: "New Delhi", state: "Delhi", gstin: "07AAPFU0939F1ZX" },
    signatory: { name: "Abhinav Jain", designation: "Managing Director" },
    money,
  });

describe("the receipt voucher, as the customer reads it", () => {
  it("names itself as the document the rules name", () => {
    /* Not "Advance Receipt", not "Money Receipt". The name is what the
       customer's accounts team files it under. */
    expect(build().title).toBe("Receipt Voucher");
  });

  it("carries our name, address and GSTIN", () => {
    const m = build();
    expect(m.supplier.name).toBe("TechZoid Technologies Private Limited");
    expect(m.supplier.gstin).toBe("07AAGCT9158R1Z0");
    expect(m.supplier.addressLines).toContain("New Delhi, Delhi, 110034");
  });

  it("carries their name and, when they are registered, their GSTIN", () => {
    const m = build();
    expect(m.recipient.name).toBe("Acme Manufacturing India Pvt Ltd");
    expect(m.recipient.gstin).toBe("07AAPFU0939F1ZX");
  });

  it("leaves the recipient GSTIN out for a customer who has none", () => {
    /* Rule 50(d) asks for it only if registered, and a tax document
       carrying a number nobody entered is worse than one carrying none. */
    expect(build({}, { city: "Kochi", state: "Kerala" }).recipient.gstin).toBe("");
  });

  it("says what the advance is against, and how the money came", () => {
    const rows = Object.fromEntries(build().receipt);
    expect(rows["Against"]).toBe("Advance against supply of Microsoft 365 licences");
    expect(rows["By"]).toBe("NEFT");
    expect(rows["Reference"]).toBe("N7781");
  });

  it("says the money came by nothing stated rather than leaving it blank", () => {
    expect(Object.fromEntries(build({ method: "" }).receipt)["By"]).toBe("Not stated");
  });

  it("carries the place of supply with its state code", () => {
    expect(Object.fromEntries(build().receipt)["Place of supply"]).toBe("Delhi (07)");
  });

  it("answers the reverse-charge question, always", () => {
    /* Rule 50(j) is a yes-or-no question and a blank is not an answer. */
    expect(build().reverseCharge).toBe("No");
    expect(build({ reverseCharge: true }).reverseCharge).toBe("Yes");
  });

  it("shows the advance, the tax split and the total", () => {
    const rows = build().money;
    expect(rows.map(([k]) => k)).toEqual([
      "Amount of advance taken", "CGST @ 9%", "SGST @ 9%", "Total",
    ]);
    expect(Object.fromEntries(rows)["Total"]).toContain("1,18,000");
  });

  it("shows IGST on an inter-State advance", () => {
    expect(build({ placeOfSupply: "Maharashtra" }).money.map(([k]) => k))
      .toEqual(["Amount of advance taken", "IGST @ 18%", "Total"]);
  });

  it("shows nil rate and nil tax on a goods advance, and cites why", () => {
    const m = build({ supply: "goods" });
    const rows = Object.fromEntries(m.money);
    expect(rows["Rate of tax"]).toBe("Nil");
    expect(rows["Amount of tax charged"]).toContain("0");
    expect(m.legends.some((l) => l.includes("Notification No. 66/2017"))).toBe(true);
  });

  it("says on its face whether the amount included the tax", () => {
    /* The rules fix no convention, so the document states the one used
       rather than leaving their accounts team to guess. */
    expect(build().legends.some((l) => l === "The amount received is inclusive of tax.")).toBe(true);
    expect(build({ amountIsInclusive: false }).legends
      .some((l) => l.includes("exclusive of tax"))).toBe(true);
  });

  it("does not claim a convention on a voucher that charges no tax", () => {
    expect(build({ supply: "goods" }).legends.some((l) => l.includes("inclusive of tax"))).toBe(false);
  });

  it("writes the total in words", () => {
    expect(build().inWords).toMatch(/One Lakh Eighteen Thousand/i);
  });

  it("says who signs it and for whom", () => {
    expect(build().signature).toEqual({
      by: "Abhinav Jain",
      for: "TechZoid Technologies Private Limited",
    });
  });

  it("invents nothing for a workspace that has configured nothing", () => {
    const m = voucherModel({
      voucher: voucher(),
      company: {},
      customer: null,
      signatory: null,
      money,
    });
    expect(m.supplier.name).toBe("");
    expect(m.supplier.gstin).toBe("");
    expect(m.recipient.addressLines).toEqual([]);
    expect(m.signature.by).toBe("");
  });
});
