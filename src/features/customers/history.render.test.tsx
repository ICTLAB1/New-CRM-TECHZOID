// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

/**
 * The history panel on the account.
 *
 * The ordering and the contents are domain/customers/history.test.ts. This
 * is about what the SCREEN does with a conversation it cannot read, and
 * about not claiming an empty history while it is still looking.
 */

const loadMessages = vi.fn();
vi.mock("../../data/whatsapp", () => ({
  loadCustomerMessages: (...a: unknown[]) => loadMessages(...a),
}));

const loadEmails = vi.fn();
vi.mock("../../data/customerEmails", () => ({
  loadCustomerEmails: (...a: unknown[]) => loadEmails(...a),
}));

import { HistoryPanel } from "./HistoryPanel";

const profile = (over: Record<string, unknown> = {}) => ({
  contacts: [], documents: [], activities: [], licences: [], renewals: [],
  outstanding: { bills: [], total: 0, currency: "INR" },
  statement: { rows: [], invoiced: 0, received: 0, outstanding: 0, writtenOff: 0, currency: "INR", unapplied: 0 },
  advances: [], deals: [], lost: null, notes: [], ...over,
}) as never;

const aDocument = {
  id: "q1", number: "TZ/QT/2627/0311", kind: "Quotation",
  date: "2026-12-18", status: "Sent", amount: "₹1,23,900", source: "quotation",
};

beforeEach(() => {
  loadMessages.mockReset(); loadMessages.mockResolvedValue([]);
  loadEmails.mockReset(); loadEmails.mockResolvedValue({ messages: [], addresses: [] });
});
afterEach(cleanup);

describe("the history panel", () => {
  it("shows what happened, from records alone", async () => {
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/TZ\/QT\/2627\/0311/)).toBeTruthy());
  });

  /* THE WHOLE POINT. The old Activity tab rendered only when a table
     nothing writes was non-empty, so it never appeared at all. The
     history must not depend on the conversation loading, or a workspace
     with no WhatsApp set up would be back to an empty tab. */
  it("shows the history even when there is no WhatsApp at all", async () => {
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId={null} />);
    await waitFor(() => expect(screen.getByText(/TZ\/QT\/2627\/0311/)).toBeTruthy());
    expect(loadMessages).not.toHaveBeenCalled();
  });

  it("folds the conversation in when it arrives", async () => {
    loadMessages.mockResolvedValue([{
      id: "m1", direction: "in", at: "2026-12-20", body: "Please revise the quantity",
      template: "", status: "", documentName: "", customerId: "c1", phone: "91", contactName: "", error: "", trigger: "",
    }]);
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/Please revise the quantity/)).toBeTruthy());
  });

  /* A conversation that failed to load must say so. Silently dropping it
     would make "everything that happened" quietly incomplete, which is
     worse than a history that admits a gap. */
  it("says so when the conversation could not be read", async () => {
    loadMessages.mockRejectedValue(new Error("network"));
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/conversation could not be read/)).toBeTruthy());
    /* And still shows the rest. */
    expect(screen.getByText(/TZ\/QT\/2627\/0311/)).toBeTruthy();
  });

  /* A renewal is dated when the TERM ENDS, so it sorts above everything
     that has actually happened. "Microsoft 365 renews · 28 Feb 2027" at
     the top of a history reads as the most recent event on the account.
     It belongs in the list — what is coming matters as much as what is
     done — but it has to say which it is. */
  it("marks something that has not happened yet as due", async () => {
    const future = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    render(<HistoryPanel
      profile={profile({ renewals: [{ id: "r1", product: "Microsoft 365", expiryDate: future }] })}
      customerId="c1" companyId="co1"
    />);
    await waitFor(() => expect(screen.getByText(/Due /)).toBeTruthy());
  });

  it("does not call something that already happened due", async () => {
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/TZ\/QT\/2627\/0311/)).toBeTruthy());
    expect(screen.queryByText(/Due /)).toBeNull();
  });

  it("does not claim an empty account while it is still looking", () => {
    loadMessages.mockReturnValue(new Promise(() => {}));
    render(<HistoryPanel profile={profile()} customerId="c1" companyId="co1" />);
    expect(screen.queryByText(/Nothing has happened/)).toBeNull();
  });

  it("says the account is empty once it has looked and found nothing", async () => {
    render(<HistoryPanel profile={profile()} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/Nothing has happened/)).toBeTruthy());
  });
});

/**
 * The email half of the conversation.
 *
 * It is read from the signed-in person's own Microsoft mailbox, which is
 * a third system that can be unavailable on its own — so the three ways
 * it can fail have to be told apart on the screen, not merged into one
 * empty list.
 */
describe("email on the history panel", () => {
  const anEmail = {
    id: "e1", conversationId: "c1", direction: "out" as const,
    subject: "Your quotation TZ/QT/2627/0311", preview: "Please find attached",
    at: "2026-12-19T10:00:00Z", from: "me@example.com", hasAttachments: true,
  };

  it("shows the email beside everything else", async () => {
    loadEmails.mockResolvedValue({ messages: [anEmail], addresses: ["buyer@example.com"] });
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    /* Two rows, not one: the email about the quotation and the quotation
       itself are different events on the same account. */
    await waitFor(() => expect(screen.getByText(/^Your quotation/)).toBeTruthy());
    expect(screen.getAllByText(/TZ\/QT\/2627\/0311/).length).toBe(2);
  });

  /* A mailbox nobody has connected yet is a thing to DO, not a thing that
     went wrong, and saying "could not be read" sends somebody looking for
     a fault that does not exist. */
  it("tells a missing mailbox apart from a broken one", async () => {
    loadEmails.mockResolvedValue({ messages: [], addresses: [], needsMailbox: true });
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/no Microsoft mailbox is connected/)).toBeTruthy());
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it("says so when the mailbox could not be read", async () => {
    loadEmails.mockRejectedValue(new Error("network"));
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/email with this customer could not be read/)).toBeTruthy());
    /* And the rest of the history is still there. */
    expect(screen.getByText(/TZ\/QT\/2627\/0311/)).toBeTruthy();
  });

  /* Half a correspondence that looks whole is worse than one that admits
     the gap, because nobody can tell by looking. */
  it("admits when only part of the mailbox was readable", async () => {
    loadEmails.mockResolvedValue({ messages: [anEmail], addresses: ["buyer@example.com"], partial: "Sent Items refused" });
    render(<HistoryPanel profile={profile()} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/some email may be missing/)).toBeTruthy());
  });

  /* The history must not wait on the mailbox: a slow or hanging mail read
     would otherwise hold back the documents and payments entirely. */
  it("draws the rest of the history while the mailbox is still answering", async () => {
    loadEmails.mockReturnValue(new Promise(() => {}));
    render(<HistoryPanel profile={profile({ documents: [aDocument] })} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(screen.getByText(/TZ\/QT\/2627\/0311/)).toBeTruthy());
  });

  it("does not claim an empty account while the mailbox is still answering", () => {
    loadEmails.mockReturnValue(new Promise(() => {}));
    render(<HistoryPanel profile={profile()} customerId="c1" companyId="co1" />);
    expect(screen.queryByText(/Nothing has happened/)).toBeNull();
  });

  it("sends only the customer id, never a search term", async () => {
    render(<HistoryPanel profile={profile()} customerId="c1" companyId="co1" />);
    await waitFor(() => expect(loadEmails).toHaveBeenCalled());
    expect(loadEmails).toHaveBeenCalledWith("c1");
  });
});
