// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { ApplyAdvanceDialog, type BillChoice } from "./ApplyAdvanceDialog";
import { AdvancesPanel } from "./AdvancesPanel";
import type { ReceiptVoucher } from "../../domain/receipts/voucher";
import type { ProfileAdvance } from "../../domain/customers/profile";

/**
 * Setting an advance against an invoice, from the account panel.
 *
 * Reported: a ₹2,21,250 invoice shown as outstanding on an account
 * holding exactly ₹2,21,250 of the same customer's money, with nothing
 * anybody could press to resolve it.
 *
 * All names and figures are invented.
 */

const voucher = (over: Partial<ReceiptVoucher> = {}): ReceiptVoucher => ({
  id: "rv1", ownerId: "u1", companyId: "co1", customerId: "c1",
  customerName: "TEST Customer - ignore", number: "RV/26-27/0001",
  receivedOn: "2026-12-17", amount: 221250, currency: "INR",
  state: "issued", adjusted: 0, refunded: 0, ...over,
} as ReceiptVoucher);

const bill = (over: Partial<BillChoice> = {}): BillChoice => ({
  id: "b1", invoiceNo: "TTPL/2026-27/399", invoiceDate: "2026-12-17",
  amount: 221250, currency: "INR", status: "open", payments: [], ...over,
});

const advanceRow = (over: Partial<ProfileAdvance> = {}): ProfileAdvance => ({
  id: "rv1", number: "RV/26-27/0001", receivedOn: "2026-12-17",
  amount: 221250, currency: "INR", state: "issued", adjusted: 0, refunded: 0,
  method: "NEFT / RTGS", ...over,
} as ProfileAdvance);

afterEach(cleanup);

const show = (opts: { bills?: BillChoice[]; advance?: ReceiptVoucher; onApply?: ReturnType<typeof vi.fn> } = {}) => {
  const onApply = opts.onApply ?? vi.fn();
  render(
    <ToastProvider>
      <ApplyAdvanceDialog
        open
        advance={opts.advance ?? voucher()}
        bills={opts.bills ?? [bill()]}
        busy={false}
        onApply={onApply}
        onClose={vi.fn()}
      />
    </ToastProvider>,
  );
  return onApply;
};

describe("the advance row", () => {
  it("OFFERS TO APPLY IT, which is what was missing", () => {
    const onApply = vi.fn();
    render(<AdvancesPanel advances={[advanceRow()]} onApply={onApply} />);
    fireEvent.click(screen.getByRole("button", { name: "Apply to an invoice" }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0]![0].id).toBe("rv1");
  });

  it("does not offer it on an advance with nothing left", () => {
    render(<AdvancesPanel advances={[advanceRow({ adjusted: 221250, state: "adjusted" })]} onApply={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Apply to an invoice" })).toBeNull();
  });

  it("is not offered at all where the caller passes no handler", () => {
    render(<AdvancesPanel advances={[advanceRow()]} />);
    expect(screen.queryByRole("button", { name: "Apply to an invoice" })).toBeNull();
  });
});

describe("choosing the invoice", () => {
  it("says what would be applied before anything happens", () => {
    show();
    expect(screen.getByText("TTPL/2026-27/399")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Apply ₹2,21,250$/ })).toBeTruthy();
  });

  it("applies only what the invoice still owes, and says what is left over", () => {
    show({ bills: [bill({ amount: 100000 })] });
    expect(screen.getByRole("button", { name: /^Apply ₹1,00,000$/ })).toBeTruthy();
    expect(screen.getByText(/₹1,21,250 stays on the account/)).toBeTruthy();
  });

  it("hands back the invoice that was chosen", () => {
    const onApply = show({ bills: [bill(), bill({ id: "b2", invoiceNo: "TTPL/2026-27/400" })] });
    fireEvent.click(screen.getByRole("radio", { name: /TTPL\/2026-27\/400/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
    expect(onApply).toHaveBeenCalledWith("b2");
  });

  it("LISTS AN INVOICE IT CANNOT TAKE, with the reason beside it", () => {
    /* An invoice missing from the list with no explanation reads as the
       list being broken. */
    show({ bills: [bill({ id: "usd", invoiceNo: "USD-1", currency: "USD" })] });
    const row = screen.getByText("USD-1").closest("tr")!;
    expect(within(row).getByText("The advance is in INR and the invoice is in USD.")).toBeTruthy();
    expect((within(row).getByRole("radio") as HTMLInputElement).disabled).toBe(true);
  });

  it("will not apply when every invoice is refused", () => {
    const onApply = show({ bills: [bill({ currency: "USD" })] });
    const button = screen.getByRole("button", { name: /^Apply$/ });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText(/None of these can take this advance/)).toBeTruthy();
  });

  it("leaves a settled invoice out entirely", () => {
    /* Dozens of them on an old account, and not one is a candidate. */
    show({ bills: [bill(), bill({ id: "done", invoiceNo: "PAID-1", payments: [{ amount: 221250 }] })] });
    expect(screen.queryByText("PAID-1")).toBeNull();
    expect(screen.getByText("TTPL/2026-27/399")).toBeTruthy();
  });

  it("says so when there is nothing at all to set it against", () => {
    show({ bills: [] });
    expect(screen.getByText("Nothing to set it against")).toBeTruthy();
  });

  it("names the receipt the credit will carry", () => {
    show();
    expect(screen.getByText(/carrying RV\/26-27\/0001 as the reference/)).toBeTruthy();
  });
});
