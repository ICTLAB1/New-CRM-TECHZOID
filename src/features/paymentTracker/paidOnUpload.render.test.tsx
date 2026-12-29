// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

/**
 * REPORTED: "your panel is not asking when the payment is due or is
 * advance payment received" — of an invoice that was already paid, filed
 * as unpaid, and then emailed to the customer with a due date on it.
 *
 * An invoice uploaded here is often raised AFTER the money arrives: a
 * licence is activated on payment, which is most of this business.
 */

const saveBill = vi.fn(async (b: Record<string, unknown>) => b);

vi.mock("../../data/paymentTracker", async (orig) => {
  const real = await orig<typeof import("../../data/paymentTracker")>();
  return { ...real, saveBill: (b: unknown) => saveBill(b as Record<string, unknown>) };
});

const { BillForm } = await import("./BillForm");
const { blankBill } = await import("../../data/paymentTracker");

afterEach(cleanup);
beforeEach(() => saveBill.mockClear());

const QUOTE = {
  id: "q1", number: "TZ/QT/2627/0117", kind: "Quotation",
  source: "quotation" as const, date: "2026-12-01", status: "Sent",
  amount: "221250", currency: "INR",
};

const show = (documents: typeof QUOTE[] = []) => {
  const bill = {
    ...blankBill("u1", null),
    customerName: "Northwind Advisory Private Limited",
    invoiceNo: "TTPL/2026-27/399",
    invoiceDate: "2026-12-17",
    /* BOTH DATES ARE FIXED. blankBill dates a new bill today and works
       its due date out from that, so a fixture that set only the invoice
       date was really asserting against the day the suite happened to
       run — it passed on 17 December and failed on the 18th. */
    creditDays: 30,
    dueDate: "2027-01-16",
    amount: 221250,
    currency: "INR",
    email: "accounts@northwind.example",
  };
  render(
    <BillForm
      open
      bill={bill}
      customers={[]}
      existing={[]}
      documents={documents}
      onClose={() => {}}
      onSaved={() => {}}
    />,
  );
};

/* The question is now two buttons with neither preselected, in place
   of a tickbox that could be left alone without anybody deciding
   anything. Both answers are driven the same way. */
const tickPaid = () => fireEvent.click(screen.getByRole("button", { name: /^Already paid$/ }));
const onCredit = () => fireEvent.click(screen.getByRole("button", { name: /^On credit$/ }));

const saveIt = () => fireEvent.click(screen.getByRole("button", { name: /save|add/i }));

describe("filing an invoice that has already been paid", () => {
  it("asks the question, with neither answer preselected", () => {
    show();
    expect(screen.getByText(/How is this invoice being paid\?/)).toBeTruthy();
    const paid = screen.getByRole("button", { name: /^Already paid$/ });
    const credit = screen.getByRole("button", { name: /^On credit$/ });
    /* NEITHER IS ON. A default here is a guess the form makes on the
       person's behalf and then never mentions again — which is how an
       invoice already paid got filed as thirty-day credit and chased. */
    expect(paid.className).not.toContain("is-on");
    expect(credit.className).not.toContain("is-on");
  });

  it("asks when it is due once it is told this is on credit", () => {
    show();
    /* Not before: the credit period is the answer to "on credit", and
       showing it unasked is what made it look already decided. */
    expect(screen.queryByText(/Credit period/)).toBeNull();
    onCredit();
    expect(screen.getByText(/Credit period/)).toBeTruthy();
    /* And it says WHEN that falls, not just "30 days". */
    expect(screen.getAllByText(/Payment due 16 Jan 2027/).length).toBeGreaterThan(0);
  });

  it("takes the whole invoice when no figure is typed", async () => {
    show();
    tickPaid();
    expect(screen.getByText(/Blank means the whole invoice/)).toBeTruthy();
    saveIt();
    await waitFor(() => expect(saveBill).toHaveBeenCalled());
    const saved = saveBill.mock.calls[0]?.[0] as { payments: { amount: number }[]; status: string };
    expect(saved.payments).toHaveLength(1);
    expect(saved.payments[0]?.amount).toBe(221250);
    /* AND IT IS NOT CHASED. A bill paid in full that stays "open" is
       chased by the reminders for money already in the bank. */
    expect(saved.status).toBe("paid");
  });

  it("says plainly what the customer's copy will say", async () => {
    show();
    tickPaid();
    expect(screen.getByText(/thank them for the payment rather than ask for it/)).toBeTruthy();
  });

  it("keeps chasing the balance of a part payment, and says so", async () => {
    show();
    tickPaid();
    fireEvent.change(screen.getByPlaceholderText("221250"), { target: { value: "100000" } });
    expect(screen.getByText(/will still be shown as owed/)).toBeTruthy();

    saveIt();
    await waitFor(() => expect(saveBill).toHaveBeenCalled());
    const saved = saveBill.mock.calls[0]?.[0] as { payments: { amount: number }[]; status: string };
    expect(saved.payments[0]?.amount).toBe(100000);
    expect(saved.status).toBe("open");
  });

  it("refuses more than the invoice is for", async () => {
    show();
    tickPaid();
    fireEvent.change(screen.getByPlaceholderText("221250"), { target: { value: "500000" } });
    saveIt();
    await waitFor(() => expect(screen.getByText(/More has been received than the invoice is for/)).toBeTruthy());
    expect(saveBill).not.toHaveBeenCalled();
  });

  /* ── THE PREMISE OF THIS TEST IS DELIBERATELY REVERSED ───────────
     It used to assert that leaving the question alone filed the invoice
     to be chased. That WAS the bug: an invoice already paid, left alone
     by somebody who did not notice the tickbox, got filed as unpaid and
     emailed to the customer with a due date on it. Leaving it alone is
     no longer an answer. */
  it("will not file the invoice until the question is answered", async () => {
    show();
    saveIt();
    await waitFor(() =>
      expect(screen.getByText(/Say whether this invoice has been paid or is on credit/)).toBeTruthy());
    expect(saveBill).not.toHaveBeenCalled();
  });

  it("files it to be chased when told it is on credit", async () => {
    /* The ordinary case still has to be one click away. */
    show();
    onCredit();
    saveIt();
    await waitFor(() => expect(saveBill).toHaveBeenCalled());
    const saved = saveBill.mock.calls[0]?.[0] as { payments: unknown[]; status: string; dueDate: string };
    expect(saved.payments).toHaveLength(0);
    expect(saved.status).toBe("open");
    /* AND IT CARRIES THE DUE DATE THE TRACKER CHASES. */
    expect(saved.dueDate).toBe("2027-01-16");
  });
});

describe("the credit period, once asked for", () => {
  it("offers the usual terms and a free field for anything else", () => {
    show();
    onCredit();
    for (const t of ["Immediate", "7 days", "15 days", "30 days", "90 days"]) {
      expect(screen.getByRole("button", { name: t })).toBeTruthy();
    }
  });

  it("moves the due date the tracker chases when the term changes", async () => {
    show();
    onCredit();
    fireEvent.click(screen.getByRole("button", { name: "15 days" }));
    /* 17 Dec + 15 days. The due date is what the follow-ups run off, so
       changing the term has to move it and not merely be recorded. */
    saveIt();
    await waitFor(() => expect(saveBill).toHaveBeenCalled());
    const saved = saveBill.mock.calls[0]?.[0] as { dueDate: string; creditDays: number };
    expect(saved.creditDays).toBe(15);
    expect(saved.dueDate).toBe("2027-01-01");
  });

  /* THE OTHER WAY THE DUE DATE MOVES. The term chips set it directly;
     the invoice date sets it through the form's patch handler, which is
     a separate path and was not covered. A corrected invoice date that
     leaves the due date where it was puts the invoice into the
     follow-up queue on the wrong day. */
  it("moves the due date when the invoice date is corrected", async () => {
    show();
    onCredit();
    fireEvent.change(screen.getByDisplayValue("2026-12-17"), { target: { value: "2026-12-20" } });
    saveIt();
    await waitFor(() => expect(saveBill).toHaveBeenCalled());
    const saved = saveBill.mock.calls[0]?.[0] as { dueDate: string };
    /* 20 Dec + the 30 days already chosen. */
    expect(saved.dueDate).toBe("2027-01-19");
  });

  /* An invoice paid in full has nothing left to fall due. */
  it("is not asked for when the whole invoice is already paid", () => {
    show();
    tickPaid();
    expect(screen.queryByText(/Credit period/)).toBeNull();
  });

  /* A part payment does: the remainder is a balance like any other. */
  it("is asked for when only part of it has been paid", () => {
    show();
    tickPaid();
    fireEvent.change(screen.getByPlaceholderText("221250"), { target: { value: "100000" } });
    expect(screen.getByText(/Credit period/)).toBeTruthy();
  });
});

/**
 * REPORTED: "There are no options to upload invoice against some order or
 * some quotation ... Invoice must be against a quotation."
 */
describe("saying which quotation an invoice bills", () => {
  it("offers the customer's quotations", () => {
    show([QUOTE]);
    expect(screen.getByText("Against")).toBeTruthy();
    expect(screen.getByRole("option", { name: /TZ\/QT\/2627\/0117/ })).toBeTruthy();
  });

  it("suggests the only unbilled one whose total matches, and stores it", async () => {
    /* One glance and no typing in the common case; still confirmed by a
       person, because the wrong quotation is worse than none. */
    show([QUOTE]);
    onCredit();
    saveIt();
    await waitFor(() => expect(saveBill).toHaveBeenCalled());
    const saved = saveBill.mock.calls[0]?.[0] as { against: unknown };
    expect(saved.against).toEqual({
      source: "quotation", id: "q1", number: "TZ/QT/2627/0117",
    });
  });

  it("lets it be filed against nothing, deliberately", async () => {
    /* A renewal billed straight from Tally, a walk-in. Refusing those
       would leave money owed with nothing chasing it. */
    show([QUOTE]);
    fireEvent.change(screen.getByDisplayValue(/TZ\/QT\/2627\/0117/), { target: { value: "" } });
    onCredit();
    saveIt();
    await waitFor(() => expect(saveBill).toHaveBeenCalled());
    expect((saveBill.mock.calls[0]?.[0] as { against: unknown }).against).toBeNull();
  });

  it("asks nothing where the customer has no quotation to bill", () => {
    show([]);
    expect(screen.queryByText("Against")).toBeNull();
  });
});
