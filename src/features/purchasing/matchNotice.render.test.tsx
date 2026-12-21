// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { MatchChip, MatchNotice, matchFor } from "./MatchNotice";
import type { PurchaseBill } from "../../domain/purchasing/purchaseBill";

/**
 * The three-way match, where somebody is about to pay.
 *
 * A check that lives on a report nobody opens is not a check. What is
 * pinned here is that it reaches the screen at the moment money leaves,
 * that it says what it cannot do, and that it never dresses up an
 * unknown as a pass.
 *
 * Every supplier and figure below is invented.
 */

afterEach(cleanup);

const order = {
  id: "po1",
  number: "TZ/PO/26-27/0007",
  currency: "INR",
  taxType: "igst",
  vendorGstin: "07AAACT0000A1Z5",
  items: [{ id: "a", desc: "Laptop", qty: 10, rate: 50000, disc: 0, gst: 18 }],
  receipts: [{ id: "r1", lines: [{ itemId: "a", qty: 10 }] }],
};

const bill = (over: Partial<PurchaseBill> = {}): PurchaseBill => ({
  id: "b1", ownerId: "u1", companyId: "co1",
  poId: "po1", poNumber: "TZ/PO/26-27/0007",
  vendorId: null, vendorName: "TEST Alpha - ignore", vendorGstin: "07AAACT0000A1Z5",
  invoiceNo: "TS/26-27/5512", invoiceDate: "2026-12-15", dueDate: "",
  taxableValue: 500000, cgst: 0, sgst: 0, igst: 90000, total: 590000,
  currency: "INR", amountPaid: 0, status: "open", payments: [],
  notes: "", createdAt: "", updatedAt: "",
  ...over,
} as PurchaseBill);

describe("the match on screen", () => {
  it("shows the three figures together", () => {
    render(<MatchNotice match={matchFor(order, [bill()])} />);
    expect(screen.getByText(/Ordered ₹5,00,000/)).toBeTruthy();
    expect(screen.getByText(/Received ₹5,00,000/)).toBeTruthy();
    expect(screen.getByText(/Billed ₹5,00,000/)).toBeTruthy();
  });

  it("says plainly when they agree", () => {
    render(<MatchNotice match={matchFor(order, [bill()])} />);
    expect(screen.getByText(/These three agree, allowing for freight/)).toBeTruthy();
  });

  it("PUTS THE PROBLEM IN WORDS, NOT A COLOUR", () => {
    /* The person reading it has to know what to ask the supplier. */
    render(<MatchNotice match={matchFor({ ...order, receipts: [] }, [bill()])} />);
    expect(screen.getByText(/nothing has been booked in against this order yet/)).toBeTruthy();
  });

  it("SAYS WHAT IT CANNOT DO", () => {
    /* A check trusted further than it goes is worse than no check. The
       bill has no lines, so this is a value match and says so. */
    render(<MatchNotice match={matchFor(order, [bill()])} />);
    expect(screen.getByText(/Compared on value, not line by line/)).toBeTruthy();
  });

  it("shows nothing at all when there is no order to match against", () => {
    /* A bill whose order was deleted cannot be checked. Inventing a
       verdict from two of the three records would be worse than
       silence. */
    const { container } = render(<MatchNotice match={matchFor(undefined, [bill()])} />);
    expect(container.textContent).toBe("");
  });
});

describe("the chip on the row", () => {
  it("says matched when the three agree", () => {
    render(<MatchChip match={matchFor(order, [bill()])} />);
    expect(screen.getByText("matched")).toBeTruthy();
  });

  it("counts what needs checking", () => {
    render(<MatchChip match={matchFor({ ...order, receipts: [] }, [bill()])} />);
    expect(screen.getByText("1 to check")).toBeTruthy();
  });

  it("IS SILENT BEFORE ANYTHING IS BILLED, rather than claiming a pass", () => {
    /* Nothing billed is not a clean match; it is nothing to match. A
       green chip there would be a pass nobody earned. */
    const { container } = render(<MatchChip match={matchFor(order, [])} />);
    expect(container.textContent).toBe("");
  });
});
