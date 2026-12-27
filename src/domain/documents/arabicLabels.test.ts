import { describe, expect, it } from "vitest";
import { arabicLabel, bilingual } from "./arabicLabels";

describe("the Arabic for a document's fixed labels", () => {
  it("knows the document titles", () => {
    expect(arabicLabel("Quotation")).toBe("عرض سعر");
    expect(arabicLabel("Tax Invoice")).toBe("فاتورة ضريبية");
  });

  it("knows the items table and the totals", () => {
    expect(arabicLabel("Description")).toBe("الوصف");
    expect(arabicLabel("Qty")).toBe("الكمية");
    expect(arabicLabel("Total")).toBe("الإجمالي");
    expect(arabicLabel("VAT")).toBe("ضريبة القيمة المضافة");
  });

  it("treats a heading with a colon as the same heading", () => {
    expect(arabicLabel("Bill To:")).toBe(arabicLabel("Bill To"));
  });

  it("does not care about case or stray spacing", () => {
    expect(arabicLabel("  grand total  ")).toBe(arabicLabel("Grand Total"));
  });

  /* THE IMPORTANT FAILURE MODE. A label somebody renamed in Settings, or
     one nobody has translated, must print as English — never as some other
     label's Arabic. A missing translation is a blemish; a wrong one is a
     document saying something nobody wrote. */
  it("returns nothing for a label it does not know", () => {
    expect(arabicLabel("Engineering Change Note")).toBe("");
    expect(arabicLabel("")).toBe("");
    expect(arabicLabel(null)).toBe("");
    expect(arabicLabel(undefined)).toBe("");
  });

  it("never answers one label with another's Arabic", () => {
    // Close relatives that must stay distinct.
    expect(arabicLabel("Total")).not.toBe(arabicLabel("Subtotal"));
    expect(arabicLabel("Billing Address")).not.toBe(arabicLabel("Shipping Address"));
    expect(arabicLabel("Date")).not.toBe(arabicLabel("Due Date"));
  });

  /* An Indian document is not printed in Arabic, so the Indian taxes have
     deliberately not been translated. If one ever appears on a document
     with Arabic turned on, it must print in English rather than being
     labelled as if it were VAT. */
  it("has no Arabic for the Indian taxes", () => {
    expect(arabicLabel("CGST @ 9%")).toBe("");
    expect(arabicLabel("IGST @ 18%")).toBe("");
  });

  it("every translation is actually Arabic, and none is left blank", () => {
    const keys = ["Quotation", "Tax Invoice", "Bill To", "Description", "Qty",
      "Rate", "Amount", "Subtotal", "VAT", "Total", "Terms & Conditions",
      "Bank Details", "Notes", "TRN"];
    for (const k of keys) {
      const v = arabicLabel(k);
      expect(v, `${k} has no Arabic`).not.toBe("");
      expect([...v].some((c) => {
        const n = c.codePointAt(0) ?? 0;
        return n >= 0x0600 && n <= 0x06ff;
      }), `${k} is not Arabic`).toBe(true);
    }
  });

  it("no two labels share the same Arabic", () => {
    const keys = ["Quotation", "Proforma Invoice", "Tax Invoice", "Purchase Order",
      "Description", "Qty", "Rate", "Amount", "Subtotal", "Total", "Notes"];
    const seen = keys.map(arabicLabel);
    expect(new Set(seen).size).toBe(seen.length);
  });
});

describe("printing both languages on one line", () => {
  it("puts the Arabic beside the English", () => {
    expect(bilingual("Total", true)).toBe("Total  ·  الإجمالي");
  });

  it("prints the English alone when Arabic is off", () => {
    expect(bilingual("Total", false)).toBe("Total");
  });

  /* A LABEL WITH NO ARABIC MUST NOT PRINT A DANGLING SEPARATOR. "Engineering
     Change Note  ·  " on a customer's invoice looks like something failed,
     which it did. */
  it("prints the English alone when there is no Arabic for it", () => {
    expect(bilingual("Engineering Change Note", true)).toBe("Engineering Change Note");
  });

  it("survives being handed nothing", () => {
    expect(bilingual("", true)).toBe("");
    expect(bilingual(null, true)).toBe("");
  });
});

describe("the real strings the documents actually carry", () => {
  /* These are copied from columns.ts and model.ts, not invented. The first
     version of this file guessed at them and most of the table printed with
     no Arabic at all — which only the rendered page showed. */
  it("translates the items table as it is really headed", () => {
    expect(arabicLabel("SR. NO.")).not.toBe("");
    expect(arabicLabel("PRODUCT / SERVICE DESCRIPTION")).not.toBe("");
    expect(arabicLabel("BRAND")).not.toBe("");
    expect(arabicLabel("PART / SKU")).not.toBe("");
    expect(arabicLabel("HSN / SAC")).not.toBe("");
    expect(arabicLabel("QTY")).not.toBe("");
    expect(arabicLabel("UNIT")).not.toBe("");
  });

  it("ignores the currency a money column carries on its second line", () => {
    expect(arabicLabel("UNIT PRICE\n(AED)")).toBe(arabicLabel("Unit Price"));
    expect(arabicLabel("DISCOUNT\n(AED)")).toBe(arabicLabel("Discount"));
    expect(arabicLabel("TAXABLE VALUE\n(USD)")).toBe(arabicLabel("Taxable Value"));
  });

  it("translates the summary rows as they are really labelled", () => {
    for (const k of ["Subtotal", "Taxable Value", "Total Discount", "Grand Total", "Amount in Words"]) {
      expect(arabicLabel(k), k).not.toBe("");
    }
  });

  /* One entry answers for every rate, so a VAT change needs no code change. */
  it("ignores the rate on a tax row", () => {
    expect(arabicLabel("VAT @ 5%")).toBe(arabicLabel("VAT"));
    expect(arabicLabel("VAT @ 7.5%")).toBe(arabicLabel("VAT"));
  });

  /* ...but the Indian taxes still get nothing, rate stripped or not. */
  it("still leaves the Indian taxes in English", () => {
    expect(arabicLabel("CGST @ 9%")).toBe("");
    expect(arabicLabel("IGST @ 18%")).toBe("");
  });

  it("does not translate a discount that carries its own percentage", () => {
    // "Discount on Total (10%)" is a real label; the percentage is the
    // figure's, not the name's.
    expect(arabicLabel("Discount on Total (10%)")).toBe(arabicLabel("Discount on Total"));
  });
});
