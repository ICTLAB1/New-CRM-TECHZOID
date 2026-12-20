import { describe, expect, it } from "vitest";

import { billFromRow, billToRow, blankPurchaseBill } from "./purchaseBills";
import type { PurchaseBill } from "../domain/purchasing/purchaseBill";

/**
 * The storage contract, tested without a database.
 *
 * THROUGH THE ROW, not through the demo store. The demo store keeps
 * whole objects, so a save-and-reread there proves nothing about what
 * the database round-trip does — which is exactly how the receivable
 * side came to be silently dropping the server's own data.
 */

const bill = (o: Partial<PurchaseBill> = {}): PurchaseBill => ({
  ...blankPurchaseBill({
    ownerId: "u1", companyId: "co1",
    poId: "po1", poNumber: "TZ/PO/2026-27/0083",
    vendorName: "Redington (India) Limited",
    today: "2026-12-18",
  }),
  id: "pb1",
  vendorGstin: "33aaacr5074p1zk",
  invoiceNo: "RED/26-27/5512",
  taxableValue: 100000,
  igst: 18000,
  total: 118000,
  ...o,
});

const roundTrip = (b: PurchaseBill): PurchaseBill =>
  billFromRow({ ...billToRow(b), id: b.id, created_at: "2026-12-18T10:00:00Z" });

describe("a purchase bill, stored and read back", () => {
  it("keeps every figure the accountant will key in", () => {
    const after = roundTrip(bill());
    expect(after.taxableValue).toBe(100000);
    expect(after.igst).toBe(18000);
    expect(after.total).toBe(118000);
    expect(after.invoiceNo).toBe("RED/26-27/5512");
    expect(after.poNumber).toBe("TZ/PO/2026-27/0083");
  });

  it("stores a GSTIN as it is written on the invoice, in capitals", () => {
    expect(roundTrip(bill()).vendorGstin).toBe("33AAACR5074P1ZK");
  });

  it("works out what has been paid from the payments, never from a caller", () => {
    /* Two places that can disagree about what has been paid is one too
       many. The caller's figure is ignored. */
    const after = roundTrip(bill({
      amountPaid: 999999,
      payments: [{ id: "p1", date: "2026-12-20", amount: 50000, method: "NEFT", reference: "N1" }],
    }));
    expect(after.amountPaid).toBe(50000);
    expect(after.status).toBe("open");
  });

  it("marks it paid once the payments cover it", () => {
    const after = roundTrip(bill({
      payments: [{ id: "p1", date: "2026-12-20", amount: 118000, method: "NEFT", reference: "N1" }],
    }));
    expect(after.status).toBe("paid");
    expect(after.amountPaid).toBe(118000);
  });

  it("leaves a disputed bill disputed, whatever has been paid", () => {
    const after = roundTrip(bill({
      status: "disputed",
      payments: [{ id: "p1", date: "", amount: 118000, method: "", reference: "" }],
    }));
    expect(after.status).toBe("disputed");
  });

  it("keeps anything else in the blob that this file knows nothing about", () => {
    const after = roundTrip(bill({ extra: { placeOfSupply: "Haryana", reverseCharge: false } }));
    expect(after.extra?.placeOfSupply).toBe("Haryana");
    expect(after.extra?.reverseCharge).toBe(false);
  });

  it("lets its own fields win over a stale copy in that blob", () => {
    const after = roundTrip(bill({
      notes: "live",
      extra: { notes: "stale", payments: [] },
      payments: [{ id: "p1", date: "", amount: 1, method: "", reference: "" }],
    }));
    expect(after.notes).toBe("live");
    expect(after.payments).toHaveLength(1);
  });

  it("writes no purchase order as null, not as an empty id", () => {
    /* The column is a foreign key and "" is not an id. */
    expect(billToRow(bill({ poId: "" })).po_id).toBeNull();
    expect(billToRow(bill()).po_id).toBe("po1");
  });

  it("reads a row with no data blob at all without falling over", () => {
    const after = billFromRow({
      id: "pb-old", owner_id: "u1", company_id: "co1",
      po_id: "po1", po_number: "X", vendor_name: "V", invoice_no: "1",
      invoice_date: "2026-01-01", total: 100, status: "open",
    });
    expect(after.payments).toEqual([]);
    expect(after.notes).toBe("");
  });

  it("refuses a status nobody defined", () => {
    expect(billFromRow({ ...billToRow(bill()), status: "nonsense" }).status).toBe("open");
  });
});

describe("a new bill", () => {
  it("starts against the order it was raised from", () => {
    const fresh = blankPurchaseBill({
      ownerId: "u1", companyId: "co1", poId: "po9", poNumber: "TZ/PO/9", today: "2026-12-18",
    });
    expect(fresh.poId).toBe("po9");
    expect(fresh.poNumber).toBe("TZ/PO/9");
    expect(fresh.invoiceDate).toBe("2026-12-18");
    expect(fresh.status).toBe("open");
    expect(fresh.total).toBe(0);
  });
});
