// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { AdvancesPanel } from "./AdvancesPanel";
import type { ProfileAdvance } from "../../domain/customers/profile";

/**
 * REPORTED from production: a receipt voucher was issued, its send failed
 * for want of a connected mailbox, and there was then NO WAY AT ALL to
 * get the document to the customer. The two things that fix that are a
 * download — which needs nothing connected — and a send that can be
 * tried again.
 */

afterEach(cleanup);

const advance = (over: Partial<ProfileAdvance> = {}): ProfileAdvance => ({
  id: "a1",
  number: "RV/26-27/0001",
  receivedOn: "2026-12-17",
  amount: 221250,
  currency: "INR",
  state: "issued",
  adjusted: 0,
  method: "NEFT / RTGS",
  reference: "N7781",
  ...over,
});

describe("the advances on a customer's account", () => {
  it("says so plainly when none has been taken", () => {
    render(<AdvancesPanel advances={[]} />);
    expect(screen.getByText(/No advance has been taken/)).toBeTruthy();
  });

  it("lists the receipt voucher, what came in and what is left", () => {
    render(<AdvancesPanel advances={[advance()]} />);
    const row = screen.getByText("RV/26-27/0001").closest("tr") as HTMLElement;
    expect(within(row).getByText("NEFT / RTGS")).toBeTruthy();
    expect(within(row).getByText("N7781")).toBeTruthy();
    expect(screen.getByText(/2,21,250 still held/)).toBeTruthy();
  });

  it("offers the document even with nothing else connected", () => {
    /* No mailbox, no provider, no network: a person can still get the
       PDF and send it however they like. */
    const onDownload = vi.fn();
    render(<AdvancesPanel advances={[advance()]} onDownload={onDownload} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
  });

  it("lets a failed send be tried again", () => {
    const onSend = vi.fn();
    render(<AdvancesPanel advances={[advance()]} onSend={onSend} />);
    fireEvent.click(screen.getByRole("button", { name: "Send again" }));
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
  });

  it("says which one is going, and will not send it twice", () => {
    const onSend = vi.fn();
    render(<AdvancesPanel advances={[advance()]} onSend={onSend} busyId="a1" />);
    const button = screen.getByRole("button", { name: "Sending…" });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("offers a refund only while there is something to give back", () => {
    const onRefund = vi.fn();
    const { rerender } = render(<AdvancesPanel advances={[advance()]} onRefund={onRefund} />);
    expect(screen.getByRole("button", { name: "Refund" })).toBeTruthy();

    /* Fully set against an invoice: nothing left to return. */
    rerender(<AdvancesPanel advances={[advance({ adjusted: 221250, state: "adjusted" })]} onRefund={onRefund} />);
    expect(screen.queryByRole("button", { name: "Refund" })).toBeNull();
  });

  it("still offers the document for one that has been fully used", () => {
    /* The voucher is a tax document and stays wanted after the advance
       is spent. */
    render(
      <AdvancesPanel
        advances={[advance({ adjusted: 221250, state: "adjusted" })]}
        onDownload={vi.fn()}
        onRefund={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
  });

  it("names the refund voucher that answered one", () => {
    render(<AdvancesPanel advances={[advance({ state: "refunded", refundNumber: "RF/26-27/0001" })]} />);
    const row = screen.getByText("RV/26-27/0001").closest("tr") as HTMLElement;
    expect(within(row).getByText(/refunded on RF\/26-27\/0001/)).toBeTruthy();
    expect(within(row).getByText("refunded")).toBeTruthy();
  });

  it("shows no buttons at all where the caller offers none", () => {
    render(<AdvancesPanel advances={[advance()]} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
