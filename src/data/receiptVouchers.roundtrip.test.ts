import { describe, expect, it } from "vitest";

import { toRow, toVoucher } from "./receiptVouchers";
import { blankVoucher } from "../domain/receipts/voucher";

/**
 * The receipt's link to the document it pays for, saved and read back.
 *
 * IT LIVES IN A JSONB BLOB, which is exactly where a field goes missing
 * without anything failing: the write succeeds, the read returns
 * undefined, and the proforma quietly goes on saying Sent. So the round
 * trip is pinned rather than assumed.
 *
 * Every number below is invented.
 */

const withLink = () => ({
  ...blankVoucher("u1", "c1"),
  id: "r1",
  number: "RV/26-27/0001",
  amount: 50000,
  against: {
    kind: "proforma" as const,
    id: "pi1",
    number: "TZ/PI/26-27/0032",
    date: "2026-12-01",
  },
});

describe("the receipt's link to what it pays for", () => {
  it("SURVIVES BEING SAVED AND READ BACK", () => {
    const back = toVoucher(toRow(withLink()) as Record<string, unknown>);
    expect(back.against).toEqual({
      kind: "proforma", id: "pi1", number: "TZ/PI/26-27/0032", date: "2026-12-01",
    });
  });

  it("keeps an invoice link as an invoice, not as a proforma", () => {
    const v = { ...withLink(), against: { kind: "invoice" as const, id: "i1", number: "N", date: "2026-12-02" } };
    expect(toVoucher(toRow(v) as Record<string, unknown>).against?.kind).toBe("invoice");
  });

  it("reads a receipt with no link as having none", () => {
    const back = toVoucher(toRow({ ...withLink(), against: null }) as Record<string, unknown>);
    expect(back.against).toBe(null);
  });

  it("REFUSES A LINK THAT POINTS AT NOTHING", () => {
    /* A row written by an older build, or half-written: an id-less link
       would match no document and silently settle nothing. */
    const row = toRow(withLink()) as Record<string, unknown>;
    (row.data as Record<string, unknown>).against = { kind: "proforma", number: "X", date: "2026-12-01" };
    expect(toVoucher(row).against).toBe(null);
  });

  it("reads a receipt saved before any of this existed", () => {
    const row = toRow(withLink()) as Record<string, unknown>;
    delete (row.data as Record<string, unknown>).against;
    expect(toVoucher(row).against).toBe(null);
  });
});
