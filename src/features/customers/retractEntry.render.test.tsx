// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { StatementPanel } from "./StatementPanel";
import { buildStatement, type LedgerAdvance, type LedgerBill } from "../../domain/customers/ledger";

/**
 * REPORTED, against a statement showing the same ₹2,21,250 twice: "no
 * delete options showing". There was no way to take a wrong line off the
 * account at all.
 */

afterEach(cleanup);

const bill = (o: Partial<LedgerBill> = {}): LedgerBill => ({
  id: "b1", invoiceNo: "TTPL/2026-27/399", invoiceDate: "2026-12-17",
  amount: 221250, currency: "INR", payments: [], ...o,
});

const advance = (o: Partial<LedgerAdvance> = {}): LedgerAdvance => ({
  id: "v1", number: "RV/26-27/0001", receivedOn: "2026-12-17",
  amount: 221250, currency: "INR", state: "issued", ...o,
});

/** The duplicate exactly as it was reported: paid once, held once. */
const doubled = () => buildStatement(
  [bill({ payments: [{ id: "p9", date: "2026-12-17", amount: 221250, method: "NEFT / RTGS" }] })],
  [advance()],
);

const rowFor = (text: RegExp) => screen.getByText(text).closest("tr") as HTMLElement;

describe("correcting a line of the statement", () => {
  it("offers nothing at all to somebody who may not correct it", () => {
    /* No column of dead buttons: the panel is simply read-only. */
    render(<StatementPanel statement={doubled()} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("offers to cancel the advance that was entered twice", () => {
    const onRetract = vi.fn();
    render(<StatementPanel statement={doubled()} onRetract={onRetract} />);
    const row = rowFor(/Advance received/);
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(onRetract).toHaveBeenCalledWith(expect.objectContaining({ kind: "advance" }));
  });

  it("offers to remove the payment instead, if that is the wrong one", () => {
    const onRetract = vi.fn();
    render(<StatementPanel statement={doubled()} onRetract={onRetract} />);
    const row = rowFor(/^Payment/);
    fireEvent.click(within(row).getByRole("button", { name: "Remove" }));
    expect(onRetract).toHaveBeenCalledWith(expect.objectContaining({ kind: "payment" }));
  });

  it("says Cancel on a receipt and Delete on a bill, never the other way round", () => {
    /* A receipt voucher is a tax document: its serial stays spent. The
       word on the button is the difference, and it is the domain rule
       that chooses it. */
    render(<StatementPanel statement={doubled()} onRetract={vi.fn()} />);
    expect(within(rowFor(/Advance received/)).getByRole("button").textContent).toBe("Cancel");
    expect(within(rowFor(/^Invoice TTPL/)).getByRole("button").textContent).toBe("Delete");
  });

  it("will not offer to delete an invoice raised in the CRM", () => {
    /* It has its own screen and its own number. Deleting the ledger's
       copy would leave the invoice in existence and off the account. */
    const s = buildStatement([bill({ id: "doc:q7" })], []);
    render(<StatementPanel statement={s} onRetract={vi.fn()} />);
    const row = rowFor(/^Invoice TTPL/);
    expect(within(row).queryByRole("button")).toBeNull();
    expect(within(row).getByTitle(/Invoices screen/)).toBeTruthy();
  });

  it("offers to email an invoice that has a bill behind it", () => {
    /* ASKED: "use same invoice pdf .. do not change it.. i want it to be
       attached in email." The uploaded file is what goes. */
    const onSendInvoice = vi.fn();
    render(<StatementPanel statement={doubled()} onSendInvoice={onSendInvoice} />);
    fireEvent.click(within(rowFor(/^Invoice TTPL/)).getByRole("button", { name: "Email" }));
    expect(onSendInvoice).toHaveBeenCalledWith(expect.objectContaining({ kind: "invoice" }));
  });

  it("does not offer to email a line that has no uploaded invoice", () => {
    /* A CRM document the ledger merely lists has no file filed against
       it, and a button that attaches nothing is worse than no button. */
    const s = buildStatement([bill({ id: "doc:q7" })], []);
    render(<StatementPanel statement={s} onSendInvoice={vi.fn()} />);
    expect(within(rowFor(/^Invoice TTPL/)).queryByRole("button", { name: "Email" })).toBeNull();
  });

  it("offers it on nothing but the invoice lines", () => {
    render(<StatementPanel statement={doubled()} onSendInvoice={vi.fn()} />);
    expect(screen.getAllByRole("button", { name: "Email" })).toHaveLength(1);
  });

  it("names the line it is working on, and will not do it twice", () => {
    const s = doubled();
    const advanceRow = s.rows.find((r) => r.kind === "advance")!;
    render(<StatementPanel statement={s} onRetract={vi.fn()} busyId={advanceRow.id} />);
    const button = within(rowFor(/Advance received/)).getByRole("button", { name: "Working…" });
    expect(button.hasAttribute("disabled")).toBe(true);
    /* The other lines are still live — one correction in flight does not
       freeze the statement. */
    expect(within(rowFor(/^Payment/)).getByRole("button").hasAttribute("disabled")).toBe(false);
  });
});
