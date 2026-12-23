// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { StatementPanel } from "./StatementPanel";
import { buildStatement, type LedgerBill } from "../../domain/customers/ledger";

/**
 * The statement as it is actually read: down the page, against the copy the
 * customer is holding. These check the layout carries the ledger's meaning
 * — a charge in the charged column, a receipt in the received one, and no
 * balance column at all when the balance cannot honestly be computed.
 */

afterEach(cleanup);

const show = (bills: LedgerBill[]) =>
  render(<StatementPanel statement={buildStatement(bills)} />);

const bill = (over: Partial<LedgerBill> = {}): LedgerBill => ({
  id: "b1",
  invoiceNo: "INV-0001",
  invoiceDate: "2026-01-10",
  amount: 100000,
  currency: "INR",
  status: "open",
  payments: [],
  ...over,
});

describe("the statement of account on the customer", () => {
  it("says nothing has been raised rather than showing an empty table", () => {
    show([]);
    expect(screen.getByText(/No invoice has been raised/i)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("puts the charge and the receipt in their own columns", () => {
    show([bill({ payments: [{ id: "p1", date: "2026-02-01", amount: 40000, method: "NEFT" }] })]);

    const rows = screen.getAllByRole("row").slice(1);
    const charge = within(rows[0]!).getAllByRole("cell");
    expect(charge[1]!.textContent).toContain("Invoice INV-0001");
    expect(charge[2]!.textContent).toMatch(/1,00,000/);
    expect(charge[3]!.textContent).toBe("");

    const receipt = within(rows[1]!).getAllByRole("cell");
    expect(receipt[1]!.textContent).toContain("Payment — NEFT");
    expect(receipt[2]!.textContent).toBe("");
    expect(receipt[3]!.textContent).toMatch(/40,000/);
    /* The balance after the receipt. */
    expect(receipt[4]!.textContent).toMatch(/60,000/);
  });

  it("totals what was billed, taken and is still owed", () => {
    show([bill({ payments: [{ id: "p1", date: "2026-02-01", amount: 40000 }] })]);
    const summary = screen.getByText(/Billed/).textContent ?? "";
    expect(summary).toMatch(/1,00,000/);
    expect(summary).toMatch(/40,000/);
    expect(summary).toMatch(/60,000 outstanding/);
  });

  it("says nothing is outstanding instead of printing a zero", () => {
    show([bill({ payments: [{ id: "p1", date: "2026-02-01", amount: 100000 }] })]);
    expect(screen.getByText(/nothing outstanding/i)).toBeTruthy();
  });

  it("drops the balance column, and says why, when the currencies differ", () => {
    show([
      bill({ id: "b1", currency: "INR" }),
      bill({ id: "b2", invoiceNo: "INV-2", currency: "USD", amount: 1200, invoiceDate: "2026-02-01" }),
    ]);

    expect(screen.getByText(/more than one currency/i)).toBeTruthy();
    expect(screen.queryByText("Balance")).toBeNull();
    /* Both invoices are still listed: the rows are facts, only the sum is not. */
    expect(screen.getByText(/Invoice INV-0001/)).toBeTruthy();
    expect(screen.getByText(/Invoice INV-2/)).toBeTruthy();
  });

  it("marks a written-off invoice on the row that it is written off", () => {
    show([bill({ status: "written_off" })]);
    const row = screen.getAllByRole("row")[1]!;
    expect(within(row).getByText("written off")).toBeTruthy();
  });
});

/** A line with an uploaded bill behind it — the kind that has a PDF. */
const withBill = () => buildStatement([bill()]);

/** A line the ledger merely lists from a CRM document: no file filed. */
const withCrmDocument = () => buildStatement([bill({ id: "doc:q1" })]);

describe("reading the invoice that was filed", () => {
  /* REPORTED: "customer invoice pdf is not showing anywhere". The file
     was filed, and both Email and WhatsApp attach it — there was simply
     no way to look at it from the account. */

  it("OFFERS THE PDF ON A LINE THAT HAS ONE", () => {
    render(
      <StatementPanel
        statement={withBill()}
        onOpenInvoiceFile={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "PDF" })).toBeTruthy();
  });

  it("hands back the line it was pressed on", () => {
    const onOpenInvoiceFile = vi.fn();
    render(<StatementPanel statement={withBill()} onOpenInvoiceFile={onOpenInvoiceFile} />);
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    expect(onOpenInvoiceFile).toHaveBeenCalledTimes(1);
    expect(String(onOpenInvoiceFile.mock.calls[0]![0].id)).toMatch(/^invoice:/);
  });

  it("OFFERS NOTHING ON A LINE WITH NO FILE BEHIND IT", () => {
    /* A CRM document the ledger merely lists has no uploaded invoice,
       and a button that could only ever say "there isn't one" is worse
       than no button. */
    render(<StatementPanel statement={withCrmDocument()} onOpenInvoiceFile={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "PDF" })).toBe(null);
  });
});
