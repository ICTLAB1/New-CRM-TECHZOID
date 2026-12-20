// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChooseOrderDialog, type OrderChoice } from "./ChooseOrderDialog";

/**
 * Filing a vendor invoice from the Vendor invoices screen.
 *
 * REPORTED: "no option to upload invoices". The screen's empty state said
 * bills are uploaded from the purchase order they answer, and then gave
 * nobody a way to reach one — the rule stated and no route to follow it.
 *
 * WHAT THIS PINS IS THAT BOTH THINGS ARE TRUE AT ONCE: there is a way to
 * file a bill from here, AND it still cannot be filed against nothing.
 * The picker is the whole of that guarantee, so it is what is tested.
 *
 * All names and figures are invented.
 */

const order = (over: Partial<OrderChoice> = {}): OrderChoice => ({
  id: "po1",
  number: "TZ/PO/26-27/0007",
  vendorName: "TEST Supplies - ignore",
  vendorGstin: "07AAACT0000A1Z5",
  currency: "INR",
  date: "2026-12-04",
  grand: 236000,
  status: "Sent",
  ...over,
});

afterEach(cleanup);

describe("choosing the order a bill answers", () => {
  it("lists the orders a bill can be filed against", () => {
    render(<ChooseOrderDialog open orders={[order()]} onPick={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByText("TZ/PO/26-27/0007")).toBeTruthy();
    expect(screen.getByText("TEST Supplies - ignore")).toBeTruthy();
  });

  it("hands back the order that was chosen", () => {
    const onPick = vi.fn();
    render(<ChooseOrderDialog open orders={[order()]} onPick={onPick} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "TZ/PO/26-27/0007" }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]![0]).toMatchObject({ id: "po1", vendorName: "TEST Supplies - ignore" });
  });

  it("LEAVES OUT AN ORDER NOBODY SHOULD BE BILLING AGAINST", () => {
    /* A cancelled order is not a commitment and a draft was never sent to
       the vendor. Billing against either is how a bill ends up against an
       order that does not exist as far as the supplier is concerned. */
    render(
      <ChooseOrderDialog
        open
        orders={[
          order({ id: "a", number: "PO-LIVE", status: "Sent" }),
          order({ id: "b", number: "PO-DRAFT", status: "Draft" }),
          order({ id: "c", number: "PO-DEAD", status: "Cancelled" }),
        ]}
        onPick={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("PO-LIVE")).toBeTruthy();
    expect(screen.queryByText("PO-DRAFT")).toBeNull();
    expect(screen.queryByText("PO-DEAD")).toBeNull();
  });

  it("searches by order number, vendor and GSTIN", () => {
    render(
      <ChooseOrderDialog
        open
        orders={[order({ id: "a", number: "PO-A", vendorName: "Alpha Traders" }),
          order({ id: "b", number: "PO-B", vendorName: "Beta Systems", vendorGstin: "29ZZZZZ1111Z1Z9" })]}
        onPick={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const search = screen.getByPlaceholderText(/Order number, vendor, GSTIN/);

    fireEvent.change(search, { target: { value: "beta" } });
    expect(screen.queryByText("PO-A")).toBeNull();
    expect(screen.getByText("PO-B")).toBeTruthy();

    fireEvent.change(search, { target: { value: "29ZZZZZ" } });
    expect(screen.getByText("PO-B")).toBeTruthy();

    fireEvent.change(search, { target: { value: "PO-A" } });
    expect(screen.getByText("PO-A")).toBeTruthy();
    expect(screen.queryByText("PO-B")).toBeNull();
  });

  it("OFFERS NO WAY THROUGH WHEN THERE IS NO ORDER TO BILL AGAINST", () => {
    /* The business rule, still intact: nothing is bought without a
       purchase order, so a bill answering nothing has no path at all —
       not even from here. What it offers instead is the way to raise one. */
    const onNewOrder = vi.fn();
    const onPick = vi.fn();
    render(<ChooseOrderDialog open orders={[]} onPick={onPick} onClose={vi.fn()} onNewOrder={onNewOrder} />);

    expect(screen.getByText("No purchase order to bill against")).toBeTruthy();
    expect(screen.queryByText(/File a bill/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Go to purchase orders/ }));
    expect(onNewOrder).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("says so when every order there is has been ruled out", () => {
    render(
      <ChooseOrderDialog open orders={[order({ status: "Cancelled" })]} onPick={vi.fn()} onClose={vi.fn()} />,
    );
    expect(screen.getByText("No purchase order to bill against")).toBeTruthy();
  });

  it("puts the most recent order first, where the bill arriving most likely belongs", () => {
    render(
      <ChooseOrderDialog
        open
        orders={[
          order({ id: "old", number: "PO-OLD", date: "2026-04-02" }),
          order({ id: "new", number: "PO-NEW", date: "2026-12-18" }),
        ]}
        onPick={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const numbers = screen.getAllByRole("button", { name: /^PO-/ }).map((b) => b.textContent);
    expect(numbers).toEqual(["PO-NEW", "PO-OLD"]);
  });
});
