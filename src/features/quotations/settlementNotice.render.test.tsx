// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

import { SettlementNotice } from "./SettlementNotice";

/**
 * The proforma saying what has been received against it.
 *
 * ASKED FOR: once a receipt could name the proforma it paid, the
 * proforma still could not say it had been paid — so a part-paid one
 * looked exactly like an unpaid one and was chased as though it were.
 *
 * Every customer, number and figure below is invented.
 */

const listVouchers = vi.fn();
vi.mock("../../data/receiptVouchers", () => ({ listVouchers: (id: string) => listVouchers(id) }));

afterEach(() => { cleanup(); listVouchers.mockReset(); });

const doc = (over: Record<string, unknown> = {}) => ({
  id: "pi1",
  number: "TZ/PI/26-27/0032",
  date: "2026-12-01",
  customerId: "c1",
  currency: "INR",
  status: "Sent",
  /* `items`, and taxType "none", so the document's total is exactly
     two lakh — the figure the receipts below are compared against. */
  taxType: "none",
  billState: "Delhi",
  items: [{ id: "l1", desc: "Seats", qty: 1, rate: 200000, gst: 0, disc: 0 }],
  ...over,
}) as never;

const receipt = (over: Record<string, unknown> = {}) => ({
  id: "r1", number: "RV/26-27/0001", amount: 50000, currency: "INR",
  receivedOn: "2026-12-05", state: "issued",
  against: { kind: "proforma", id: "pi1", number: "TZ/PI/26-27/0032", date: "2026-12-01" },
  ...over,
});

describe("what the proforma says about the money", () => {
  it("SAYS WHAT CAME IN AND WHAT IS STILL DUE", async () => {
    listVouchers.mockResolvedValue([receipt()]);
    render(<SettlementNotice doc={doc()} docType="proforma" />);
    /* THE FIGURES, NOT JUST THE WORDS. An earlier version of this test
       passed while the document's total computed to nil, which made
       every proforma read "nothing still due" — the words were right
       and the arithmetic was not. */
    await waitFor(() => expect(screen.getByText(/still due/i)).toBeTruthy());
    const said = screen.getByText(/still due/i).textContent ?? "";
    expect(said).toContain("50,000");
    expect(said).toContain("1,50,000");
    expect(screen.getByText(/RV\/26-27\/0001/)).toBeTruthy();
  });

  it("says settled once the receipts cover it", async () => {
    listVouchers.mockResolvedValue([receipt({ amount: 200000 })]);
    render(<SettlementNotice doc={doc()} docType="proforma" />);
    await waitFor(() => expect(screen.getByText(/Settled/i)).toBeTruthy());
  });

  it("SAYS NOTHING WHEN NOTHING HAS BEEN RECEIVED", async () => {
    /* "No receipts yet" on every draft is noise. */
    listVouchers.mockResolvedValue([]);
    const { container } = render(<SettlementNotice doc={doc()} docType="proforma" />);
    await waitFor(() => expect(listVouchers).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("IGNORES A RECEIPT AGAINST A DIFFERENT DOCUMENT", async () => {
    listVouchers.mockResolvedValue([receipt({
      against: { kind: "proforma", id: "pi9", number: "OTHER", date: "2026-11-01" },
    })]);
    const { container } = render(<SettlementNotice doc={doc()} docType="proforma" />);
    await waitFor(() => expect(listVouchers).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("DOES NOT ASK AT ALL ON A QUOTATION OR A PURCHASE ORDER", async () => {
    /* Nobody settles an offer, and on a purchase order the money goes
       the other way — a query per document for a line that can never
       render. */
    render(<SettlementNotice doc={doc()} docType="quotation" />);
    render(<SettlementNotice doc={doc()} docType="purchase_order" />);
    expect(listVouchers).not.toHaveBeenCalled();
  });

  it("NEVER SHOWS ONE DOCUMENT'S MONEY ON ANOTHER", async () => {
    /* The case the catch is actually for. Starting from nothing, a
       failed read shows nothing whether it is handled or not — so that
       proves little. What matters is moving from a document that HAS
       receipts to one whose read fails: leaving the first figure on
       screen would tell somebody a proforma had been part paid when
       nobody knows whether it has. */
    listVouchers.mockResolvedValueOnce([receipt()]);
    const { container, rerender } = render(<SettlementNotice doc={doc()} docType="proforma" />);
    await waitFor(() => expect(screen.getByText(/still due/i)).toBeTruthy());

    listVouchers.mockRejectedValueOnce(new Error("offline"));
    rerender(<SettlementNotice doc={doc({ id: "pi2", number: "TZ/PI/26-27/0033" })} docType="proforma" />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});
