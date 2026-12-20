// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { StatementPanel } from "./StatementPanel";
import { DocumentsPanel } from "./DocumentsPanel";
import { buildStatement, type LedgerBill } from "../../domain/customers/ledger";
import { billsAgainst } from "../../domain/paymentTracker/against";

/**
 * REPORTED: "Invoice must be against a quotation. So check it and wire it
 * properly. Everything must be interconnected."
 *
 * A thread with one end is not a thread. The invoice has to say what it
 * bills, AND the quotation has to say it was billed — otherwise "did we
 * ever invoice that quote?" still means reading two lists side by side.
 */

afterEach(cleanup);

const LINK = { source: "quotation" as const, id: "q1", number: "TZ/QT/2627/0117" };

const bill = (o: Partial<LedgerBill> = {}): LedgerBill => ({
  id: "b1",
  invoiceNo: "TTPL/2026-27/399",
  invoiceDate: "2026-12-17",
  amount: 73080,
  currency: "INR",
  payments: [],
  against: LINK,
  ...o,
});

const doc = {
  id: "q1", number: "TZ/QT/2627/0117", kind: "Quotation",
  source: "quotation" as const, date: "2026-12-01", status: "Sent",
  amount: "73080", currency: "INR", by: "u1",
};

describe("the invoice end of the thread", () => {
  it("names the quotation it bills, under the invoice line", () => {
    render(<StatementPanel statement={buildStatement([bill()], [])} />);
    const row = screen.getByText(/Invoice TTPL/).closest("tr") as HTMLElement;
    /* Read as one sentence, the way somebody looking at the row does:
       the number sits in its own node beside the word. */
    expect(row.textContent).toMatch(/against\s*TZ\/QT\/2627\/0117/);
  });

  it("opens that quotation when there is somewhere to open it", () => {
    const onOpenDocument = vi.fn();
    render(
      <StatementPanel statement={buildStatement([bill()], [])} onOpenDocument={onOpenDocument} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "TZ/QT/2627/0117" }));
    expect(onOpenDocument).toHaveBeenCalledWith("quotation", "q1");
  });

  it("is text, not a dead button, where the panel cannot navigate", () => {
    render(<StatementPanel statement={buildStatement([bill()], [])} />);
    expect(screen.queryByRole("button", { name: "TZ/QT/2627/0117" })).toBeNull();
    const row = screen.getByText(/Invoice TTPL/).closest("tr") as HTMLElement;
    expect(row.textContent).toMatch(/TZ\/QT\/2627\/0117/);
  });

  it("says nothing at all for an invoice raised outside the CRM", () => {
    /* Silence, not "against —". Some invoices genuinely answer no
       quotation, and a blank pretending to be a fact is worse. */
    render(<StatementPanel statement={buildStatement([bill({ against: null })], [])} />);
    expect(screen.queryByText(/against/)).toBeNull();
  });
});

describe("the quotation end of the thread", () => {
  const billedBy = (bills: LedgerBill[]) => billsAgainst(
    buildStatement(bills, []).rows
      .filter((r) => r.kind === "invoice" && !!r.against?.id)
      .map((r) => ({ id: r.id, invoiceNo: r.invoiceNo, against: r.against! })),
  );

  it("says which invoice billed it", () => {
    render(<DocumentsPanel documents={[doc]} billedBy={billedBy([bill()])} />);
    expect(screen.getByText(/invoiced by TTPL\/2026-27\/399/)).toBeTruthy();
  });

  it("names both when a quotation was billed twice", () => {
    /* Part shipment, or a licence split across two invoices. */
    const second = bill({ id: "b2", invoiceNo: "TTPL/2026-27/400" });
    render(<DocumentsPanel documents={[doc]} billedBy={billedBy([bill(), second])} />);
    expect(screen.getByText(/TTPL\/2026-27\/399, TTPL\/2026-27\/400/)).toBeTruthy();
  });

  it("keeps saying so after the invoice has been paid", () => {
    /* A quotation that stopped saying it was billed the moment the money
       arrived would be worse than one that never said it. */
    const paid = bill({ payments: [{ id: "p1", amount: 73080, date: "2026-12-18" }] });
    render(<DocumentsPanel documents={[doc]} billedBy={billedBy([paid])} />);
    expect(screen.getByText(/invoiced by TTPL\/2026-27\/399/)).toBeTruthy();
  });

  it("says nothing on a quotation nobody has billed", () => {
    render(<DocumentsPanel documents={[doc]} billedBy={billedBy([bill({ against: null })])} />);
    expect(screen.queryByText(/invoiced by/)).toBeNull();
  });
});
