import { describe, expect, it } from "vitest";
import { billFromScan, type PurchaseScanFields } from "./billFromScan";
import type { PurchaseBill } from "./purchaseBill";

/**
 * REPORTED: "this asking me to fill everything manually. it must gets
 * fulfilled after uploading the invoice."
 *
 * The purchase dialog took the file, checked it, attached it, and read
 * nothing at all. Every figure on a vendor bill was typed off a PDF
 * sitting open beside the form — which is also how a filed bill ends up
 * reading `Sales_DL_1368_26-27.pdf` in its invoice-number box, that
 * being the only thing to hand.
 */

const bill = (over: Partial<PurchaseBill> = {}): PurchaseBill => ({
  id: "pb1", ownerId: "u1", companyId: "c1",
  poId: "po1", poNumber: "TZ/PO/2026-27/0002",
  vendorId: "v1", vendorName: "Microgenesis Cadsoft Limited", vendorGstin: "",
  invoiceNo: "", invoiceDate: "", dueDate: "",
  taxableValue: 0, cgst: 0, sgst: 0, igst: 0, total: 0,
  currency: "INR", notes: "", status: "open",
  ...over,
} as PurchaseBill);

const read = (over: Partial<PurchaseScanFields> = {}): PurchaseScanFields => ({
  invoiceNo: "MCL/2026-27/1368", invoiceDate: "2026-12-29",
  vendorName: "Microgenesis Cadsoft Limited", vendorGstin: "33AAACR5074P1ZK",
  taxableValue: 300200, cgst: 27018, sgst: 27018, igst: 0, total: 354236,
  currency: "INR", dueDate: "", poNumber: "", notes: "",
  ...over,
});

describe("filling the bill from the invoice", () => {
  it("fills the number, the date and every tax head", () => {
    const { bill: out } = billFromScan(bill(), read());
    expect(out.invoiceNo).toBe("MCL/2026-27/1368");
    expect(out.invoiceDate).toBe("2026-12-29");
    expect(out.taxableValue).toBe(300200);
    expect(out.cgst).toBe(27018);
    expect(out.sgst).toBe(27018);
    expect(out.igst).toBe(0);
    expect(out.total).toBe(354236);
  });

  it("takes the vendor's GSTIN, which the order does not carry", () => {
    const { bill: out } = billFromScan(bill(), read());
    expect(out.vendorGstin).toBe("33AAACR5074P1ZK");
  });

  it("says nothing and changes nothing when it all agrees", () => {
    const { notes } = billFromScan(bill(), read());
    expect(notes).toEqual([]);
  });

  /* The order's vendor was chosen by a person from the master and has an
     id behind it. A name read off a scan has neither. */
  it("does not overwrite the vendor the order already names", () => {
    const { bill: out } = billFromScan(
      bill({ vendorName: "Microgenesis Cadsoft Limited" }),
      read({ vendorName: "MICROGENESIS CADSOFT LTD" }),
    );
    expect(out.vendorName).toBe("Microgenesis Cadsoft Limited");
  });

  it("treats Ltd and Limited as the same company, and stays quiet", () => {
    const { notes } = billFromScan(
      bill({ vendorName: "Microgenesis Cadsoft Limited" }),
      read({ vendorName: "Microgenesis Cadsoft Ltd." }),
    );
    expect(notes).toEqual([]);
  });

  /* The one that catches the wrong file being filed against an order. */
  it("speaks up when the invoice is from somebody else entirely", () => {
    const { notes } = billFromScan(
      bill({ vendorName: "Microgenesis Cadsoft Limited" }),
      read({ vendorName: "ASD Technologies" }),
    );
    expect(notes.join(" ")).toMatch(/ASD Technologies/);
    expect(notes.join(" ")).toMatch(/right file/);
  });

  it("fills the vendor when the order names none", () => {
    const { bill: out } = billFromScan(bill({ vendorName: "" }), read());
    expect(out.vendorName).toBe("Microgenesis Cadsoft Limited");
  });
});

describe("what it refuses to paper over", () => {
  it("reports a total that does not match the parts", () => {
    const { notes } = billFromScan(bill(), read({ total: 999999 }));
    expect(notes.join(" ")).toMatch(/354236/);
    expect(notes.join(" ")).toMatch(/999999/);
  });

  /* It must not quietly correct it: a mismatch means a misread figure,
     a round-off or a cess, and all three want a person's eye. */
  it("leaves the figures exactly as read when they disagree", () => {
    const { bill: out } = billFromScan(bill(), read({ total: 999999 }));
    expect(out.total).toBe(999999);
    expect(out.taxableValue).toBe(300200);
  });

  it("notices CGST/SGST and IGST charged together, which never happens", () => {
    const { notes } = billFromScan(bill(), read({ igst: 54036 }));
    expect(notes.join(" ")).toMatch(/CGST\/SGST and IGST together/);
  });

  it("works the total out when the invoice does not print one", () => {
    const { bill: out } = billFromScan(bill(), read({ total: 0 }));
    expect(out.total).toBe(354236);
  });

  it("says so when it is being filed against a different order", () => {
    const { notes } = billFromScan(bill(), read({ poNumber: "TZ/PO/2026-27/0003" }));
    expect(notes.join(" ")).toMatch(/TZ\/PO\/2026-27\/0003/);
  });

  it("stays quiet when the invoice quotes the order it is filed against", () => {
    const { notes } = billFromScan(bill(), read({ poNumber: "TZ/PO/2026-27/0002" }));
    expect(notes).toEqual([]);
  });

  it("passes on whatever the reader itself flagged", () => {
    const { notes } = billFromScan(bill(), read({ notes: "The SGST figure is smudged." }));
    expect(notes).toContain("The SGST figure is smudged.");
  });

  it("says the figures are missing rather than filing a bill of zeroes", () => {
    const { notes } = billFromScan(bill(), read({
      taxableValue: 0, cgst: 0, sgst: 0, igst: 0, total: 0,
    }));
    expect(notes.join(" ")).toMatch(/No figures could be read/);
  });
});

describe("when the reader fails altogether", () => {
  /* Said first and said plainly: somebody who thinks the form was
     filled will trust blanks they should be typing into. */
  it("says everything has to be typed, and names the file", () => {
    const { notes } = billFromScan(bill(), null, { fileName: "Sales_DL_1368.pdf" });
    expect(notes[0]).toMatch(/Sales_DL_1368\.pdf/);
    expect(notes[0]).toMatch(/by hand/);
  });

  it("passes on why, when there is a reason", () => {
    const { notes } = billFromScan(bill(), null, {
      fileName: "x.pdf", error: "That PDF is over 10 MB.",
    });
    expect(notes[0]).toMatch(/over 10 MB/);
  });

  /* THE FILE NAME IS NOT AN INVOICE NUMBER — which is exactly what the
     filed bill in the report ended up carrying. */
  it("never puts the file name in the invoice-number box", () => {
    const { bill: out } = billFromScan(bill(), null, { fileName: "Sales_DL_1368_26-27.pdf" });
    expect(out.invoiceNo).toBe("");
  });

  it("leaves the order's own details untouched", () => {
    const { bill: out } = billFromScan(bill(), null, { fileName: "x.pdf" });
    expect(out.poNumber).toBe("TZ/PO/2026-27/0002");
    expect(out.vendorName).toBe("Microgenesis Cadsoft Limited");
  });
});
