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

/** The supplier's lines, agreeing with the order. */
const billLines = [{ id: "l1", itemId: "a", desc: "Laptop", qty: 10, rate: 50000, gst: 18 }];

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

  it("says the figures agree, and no more, when the bill carried no lines", () => {
    render(<MatchNotice match={matchFor(order, [bill()])} />);
    expect(screen.getByText(/The figures agree, allowing for freight/)).toBeTruthy();
  });

  it("CLAIMS A LINE MATCH ONLY WHERE THERE WERE LINES TO MATCH", () => {
    render(<MatchNotice match={matchFor(order, [bill({ lines: billLines })])} />);
    expect(screen.getByText(/line by line and in total/)).toBeTruthy();
  });

  it("PUTS THE PROBLEM IN WORDS, NOT A COLOUR", () => {
    /* The person reading it has to know what to ask the supplier. */
    render(<MatchNotice match={matchFor({ ...order, receipts: [] }, [bill()])} />);
    expect(screen.getByText(/nothing has been booked in against this order yet/)).toBeTruthy();
  });

  it("NAMES THE BILLS IT COULD NOT CHECK LINE BY LINE", () => {
    /* A check trusted further than it goes is worse than no check.
       Every bill filed before lines were captured is in this case, and
       it is named rather than quietly counted as agreeing. */
    render(<MatchNotice match={matchFor(order, [bill()])} />);
    expect(screen.getByText(/TS\/26-27\/5512 — no lines were captured/)).toBeTruthy();
  });

  it("says nothing about unchecked bills when every one carried lines", () => {
    render(<MatchNotice match={matchFor(order, [bill({ lines: billLines })])} />);
    expect(screen.queryByText(/no lines were captured/)).toBe(null);
  });

  it("PUTS A LINE-LEVEL PROBLEM IN WORDS", () => {
    /* The invoice a value match waves through: the right total made of
       the wrong lines. */
    const wrong = [
      { id: "l1", itemId: "a", desc: "Laptop", qty: 12, rate: 50000, gst: 18 },
      { id: "l2", desc: "Carry case", qty: 3, rate: 2000, gst: 18 },
    ];
    render(<MatchNotice match={matchFor(order, [bill({ lines: wrong })])} />);
    expect(screen.getByText(/billed for 12, ordered 10/)).toBeTruthy();
    expect(screen.getByText(/"Carry case", which is not on this order/)).toBeTruthy();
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
  it("says matched when the lines and the figures both agree", () => {
    render(<MatchChip match={matchFor(order, [bill({ lines: billLines })])} />);
    expect(screen.getByText("matched")).toBeTruthy();
  });

  it("WILL NOT SAY MATCHED OVER A BILL IT NEVER CHECKED", () => {
    /* The figures agree and the lines were never captured. Saying
       "matched" would claim a check that did not happen. */
    render(<MatchChip match={matchFor(order, [bill()])} />);
    expect(screen.getByText("figures agree")).toBeTruthy();
    expect(screen.queryByText("matched")).toBe(null);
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
