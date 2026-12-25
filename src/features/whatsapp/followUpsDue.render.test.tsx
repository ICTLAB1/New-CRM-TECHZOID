// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { FollowUpsDuePanel } from "./FollowUpsDuePanel";

vi.mock("../../data/functions", () => ({
  fnPath: (n: string) => `/api/${n}`,
  fnToken: async () => "token",
}));
vi.mock("./SendWhatsAppDialog", () => ({
  SendWhatsAppDialog: () => <div data-testid="send-dialog" />,
}));

const answer = (body: unknown, ok = true) => {
  globalThis.fetch = vi.fn(async () => ({
    ok, json: async () => body,
  })) as unknown as typeof fetch;
};

const ROW = {
  template: "payment_overdue_reminder", label: "Payment overdue",
  recordType: "bill", recordId: "b1", customerId: "cu1",
  customer: "Ravi Sharma", number: "TZ/INV/0042", why: "7 days overdue",
  dueOn: "2026-12-18", blocked: "",
};

afterEach(cleanup);
beforeEach(() => { answer({ date: "2026-12-25", rows: [], problems: [] }); });

describe("the follow-ups due list", () => {
  it("names the customer, the message and why it is due", async () => {
    answer({ date: "2026-12-25", rows: [ROW], problems: [] });
    render(<FollowUpsDuePanel companyId="c1" />);
    expect(await screen.findByText("Ravi Sharma")).toBeTruthy();
    const line = screen.getByText(/Payment overdue/);
    expect(line.textContent).toContain("TZ/INV/0042");
    expect(line.textContent).toContain("7 days overdue");
  });

  it("offers a review step, never a bare Send", async () => {
    answer({ date: "2026-12-25", rows: [ROW], problems: [] });
    render(<FollowUpsDuePanel companyId="c1" />);
    const button = await screen.findByRole("button", { name: /review and send/i });
    expect(button).toBeTruthy();
    /* Nothing can leave without the preview dialog opening first. */
    expect(screen.queryByTestId("send-dialog")).toBeNull();
  });

  it("says plainly that nothing is due, on a quiet day", async () => {
    render(<FollowUpsDuePanel companyId="c1" />);
    expect(await screen.findByText(/nothing is due today/i)).toBeTruthy();
  });

  /* THE DISTINCTION THIS SCREEN MOST HAS TO GET RIGHT. A list that could
     not load must never look like a list with nothing in it: "nothing to
     chase" is the one answer that makes somebody stop looking, and it
     would be wrong on the morning four invoices went past due. */
  it("does not say nothing is due when it could not find out", async () => {
    answer({ error: "Sign in required." }, false);
    render(<FollowUpsDuePanel companyId="c1" />);
    expect(await screen.findByText(/sign in required/i)).toBeTruthy();
    expect(screen.queryByText(/nothing is due today/i)).toBeNull();
  });

  it("says so when the network drops, rather than showing an empty day", async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    render(<FollowUpsDuePanel companyId="c1" />);
    expect(await screen.findByText(/could not be read/i)).toBeTruthy();
    expect(screen.queryByText(/nothing is due today/i)).toBeNull();
  });

  it("shows a table that would not read, beside the rows it could", async () => {
    answer({
      date: "2026-12-25", rows: [ROW],
      problems: ["payment_bills could not be read — permission denied"],
    });
    render(<FollowUpsDuePanel companyId="c1" />);
    expect(await screen.findByText(/payment_bills could not be read/)).toBeTruthy();
    expect(screen.getByText("Ravi Sharma")).toBeTruthy();
  });

  /* A DUE FOLLOW-UP THAT CANNOT BE MADE STILL SHOWS. It is the thing to
     fix -- a customer with no mobile on file -- and hiding the row hides
     the problem rather than solving it. */
  it("keeps a row whose customer has no number, with the reason and no button", async () => {
    answer({
      date: "2026-12-25", problems: [],
      rows: [{ ...ROW, blocked: "No WhatsApp number on this customer" }],
    });
    render(<FollowUpsDuePanel companyId="c1" />);
    expect(await screen.findByText("Ravi Sharma")).toBeTruthy();
    expect(screen.getByText(/no whatsapp number/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /review and send/i })).toBeNull();
  });

  it("asks the server rather than working out what is due itself", async () => {
    render(<FollowUpsDuePanel companyId="c1" />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    const calls = (globalThis.fetch as unknown as { mock: { calls: string[][] } }).mock.calls;
    expect(calls[0]?.[0]).toBe("/api/whatsapp-due");
  });

  it("asks nothing at all when there is no company", async () => {
    render(<FollowUpsDuePanel companyId={null} />);
    expect(await screen.findByText(/nothing is due today/i)).toBeTruthy();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
