// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CustomersScreen } from "./CustomersScreen";
import type { Customer } from "../../domain/customers/customer";
import type { Workspace } from "../../domain/customers/cascade";
import * as feedbackData from "../../data/feedback";
import * as whatsappData from "../../data/whatsapp";
import type { WhatsAppPreview } from "../../data/whatsapp";

/**
 * The review request, as the Customers screen offers it.
 *
 * All names and addresses invented.
 */

const customer = (over: Partial<Customer>): Customer => ({
  id: "c1", ownerId: "u1", company: "Ridgeway Components", contact: "Priya Nair",
  email: "priya@example.invalid", phone: "", currency: "INR", country: "India",
  state: "Delhi", stage: "won", createdAt: 0, updatedAt: 0, ...over,
} as Customer);

const ws = (): Workspace => ({ quotes: [], proformas: [], orders: [], challans: [], subscriptions: [] });
const USERS = [{ id: "u1", name: "Rohan Mehta" }];
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function show(customers: Customer[], history: Parameters<typeof feedbackData.loadFeedbackRequests> extends never ? never : unknown[] = []) {
  vi.spyOn(feedbackData, "loadFeedbackRequests").mockResolvedValue(history as never);
  const api = { mailbox: vi.fn(async () => ({ email: "rohan@example.invalid" })) };
  render(
    <CustomersScreen
      customers={customers}
      workspace={ws()}
      users={USERS}
      customFields={[]}
      currentUser={{ id: "u1", name: "Rohan Mehta", role: "Sales", email: "rohan@example.invalid" }}
      companyId="co1"
      api={api as never}
      onChange={vi.fn()}
    />,
  );
}

describe("asking for a review, from the Customers screen", () => {
  it("OFFERS THE ACTION TO A SALESPERSON, not only to an admin", () => {
    /* The business asked for Sales and Admin alike. What stops a customer
       being asked twice is the ninety-day history, not a role. */
    show([customer({})]);
    expect(screen.getAllByRole("button", { name: /Feedback/ }).length).toBeGreaterThan(0);
  });

  it("SHOWS THE EMAIL BEFORE IT SENDS ANYTHING", async () => {
    show([customer({})]);
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/A quick favour\?/)).toBeTruthy();
    expect(within(dialog).getByText(/Hi Priya,/)).toBeTruthy();
    expect(within(dialog).getByText(/trustpilot\.com\/evaluate\/techzoidtechnologies\.com/)).toBeTruthy();
  });

  it("WARNS WHEN THIS CUSTOMER WAS ASKED RECENTLY, and makes them tick a box", async () => {
    show([customer({})], [
      { id: "r1", customerId: "c1", sentTo: "priya@example.invalid", channel: "email", sentBy: "u1", sentAt: daysAgo(12), status: "sent" },
    ]);
    /* The history loads asynchronously; the badge is what says it arrived. */
    await screen.findByText("12 days ago");
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Last requested 12 days ago/)).toBeTruthy();
    /* Send is held until "ask them again anyway" is ticked. */
    const send = within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText(/Ask them again anyway/i));
    expect((within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a dash in the Feedback column for a customer nobody has asked", async () => {
    /* Asserted on the CELL, not on the word "Feedback" anywhere on the
       page — which matched the column header and the row's own button and
       so would have passed with no column at all. */
    show([customer({})]);
    const cell = await screen.findByText("—", { selector: '[data-label="Feedback"]' });
    expect(cell).toBeTruthy();
  });

  it("FILTERS TO THE ONES NOBODY HAS ASKED YET", async () => {
    show(
      [customer({}), customer({ id: "c2", company: "Harbourline Exports", email: "sam@example.invalid" })],
      [{ id: "r1", customerId: "c1", sentTo: "p@example.invalid", channel: "email", sentBy: "u1", sentAt: daysAgo(5), status: "sent" }],
    );
    await screen.findByText("5 days ago");
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "never" } });
    expect(screen.queryByText("Ridgeway Components")).toBeNull();
    expect(screen.getByText("Harbourline Exports")).toBeTruthy();
  });

  it("A BULK SEND SKIPS THE RECENTLY ASKED UNLESS TOLD OTHERWISE", async () => {
    show(
      [customer({}), customer({ id: "c2", company: "Harbourline Exports", email: "sam@example.invalid" })],
      [{ id: "r1", customerId: "c1", sentTo: "p@example.invalid", channel: "email", sentBy: "u1", sentAt: daysAgo(5), status: "sent" }],
    );
    await screen.findByText("5 days ago");
    fireEvent.click(screen.getByLabelText("Select every customer shown"));
    fireEvent.click(screen.getByRole("button", { name: /Request feedback/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/1 skipped/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /Send to 1 customer$/ })).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText(/Include them anyway/i));
    expect(within(dialog).getByRole("button", { name: /Send to 2 customers/ })).toBeTruthy();
  });

  it("SAYS WHERE TO GO WHEN NO MAILBOX IS CONNECTED", async () => {
    vi.spyOn(feedbackData, "loadFeedbackRequests").mockResolvedValue([]);
    const api = { mailbox: vi.fn(async () => null) };
    render(
      <CustomersScreen
        customers={[customer({})]} workspace={ws()} users={USERS} customFields={[]}
        currentUser={{ id: "u1", name: "Rohan Mehta", role: "Sales" }}
        companyId="co1" api={api as never} onChange={vi.fn()} onConnectMailbox={vi.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/No mailbox connected/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /Connect a mailbox/ })).toBeTruthy();
  });
});

/**
 * The same request, sent on WhatsApp.
 *
 * WHAT THESE TESTS ARE FOR: on this tab the browser composes nothing. It
 * names a template and a customer, and the server answers with the wording
 * Meta approved and with its own refusal when there is one. So what is
 * worth asserting is not that a message looks right — this side cannot make
 * it look wrong — but that the screen shows the server's answer instead of
 * guessing at it, and that the email tab's rules stop applying.
 */

const waPreview = (over: Partial<WhatsAppPreview> = {}): WhatsAppPreview => ({
  ok: true,
  template: "customer_review_request",
  label: "Review request",
  to: "919000000001",
  customerId: "c1",
  customerName: "Priya Nair",
  values: ["Priya", "Ridgeway Components"],
  missing: [],
  body: "Hi Priya, thanks for choosing Ridgeway Components.",
  wordingProblem: "",
  ...over,
} as WhatsAppPreview);

const openOn = async (
  customers: Customer[],
  preview: WhatsAppPreview | Error,
  history: unknown[] = [],
) => {
  vi.spyOn(whatsappData, "previewWhatsApp").mockImplementation(
    preview instanceof Error ? async () => { throw preview; } : async () => preview,
  );
  show(customers, history);
  fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("tab", { name: "WhatsApp" }));
  return dialog;
};

describe("asking for the review on WhatsApp instead", () => {
  it("OFFERS THE CHOICE, and starts on email so nothing changes by surprise", async () => {
    vi.spyOn(whatsappData, "previewWhatsApp").mockResolvedValue(waPreview());
    show([customer({})]);
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("tab", { name: "Email" }).getAttribute("aria-selected")).toBe("true");
    expect(within(dialog).getByRole("tab", { name: "WhatsApp" })).toBeTruthy();
  });

  it("SHOWS META'S OWN WORDING, not wording this CRM wrote", async () => {
    const dialog = await openOn([customer({})], waPreview());
    expect(await within(dialog).findByText(/thanks for choosing Ridgeway Components/)).toBeTruthy();
    /* And the email, which is a different message under different rules, is
       not also on screen — two previews would leave the sender unsure which
       one is about to go. */
    expect(within(dialog).queryByText(/A quick favour\?/)).toBeNull();
    expect(within(dialog).queryByLabelText(/^To$/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Cc/)).toBeNull();
  });

  it("DOES NOT NEED A MAILBOX, because the message is not an email", async () => {
    /* The email tab holds Send until this person has connected Microsoft.
       WhatsApp goes from the company's own number on the server, so that
       condition does not apply — and a sender with no mailbox would
       otherwise be locked out of a channel that never needed one. */
    vi.spyOn(feedbackData, "loadFeedbackRequests").mockResolvedValue([]);
    vi.spyOn(whatsappData, "previewWhatsApp").mockResolvedValue(waPreview());
    const api = { mailbox: vi.fn(async () => null) };
    render(
      <CustomersScreen
        customers={[customer({})]} workspace={ws()} users={USERS} customFields={[]}
        currentUser={{ id: "u1", name: "Rohan Mehta", role: "Sales" }}
        companyId="co1" api={api as never} onChange={vi.fn()} onConnectMailbox={vi.fn()}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/No mailbox connected/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("tab", { name: "WhatsApp" }));
    await within(dialog).findByText(/thanks for choosing/);
    expect(within(dialog).queryByText(/No mailbox connected/)).toBeNull();
    expect((within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("REFUSES IN THE SERVER'S OWN WORDS when the customer never agreed", async () => {
    /* The browser does not decide this and must not: consent lives on the
       record, the server reads it, and the sentence shown is the one it
       sent back — not a guess made here that could disagree with it. */
    const dialog = await openOn([customer({})], waPreview({
      blocked: "This customer has not agreed to WhatsApp updates. Tick “WhatsApp updates allowed” on their record first.",
    } as Partial<WhatsAppPreview>));
    expect(await within(dialog).findByText(/has not agreed to WhatsApp updates/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("REFUSES WHEN THE APPROVED WORDING TAKES A DIFFERENT NUMBER OF BLANKS", async () => {
    /* checkTemplate's answer, surfaced. Meta fixes the blank count when it
       approves the wording; if the approved template stops matching this
       CRM's two, the send is refused here rather than failing at Meta with
       nobody watching. */
    const dialog = await openOn([customer({})], waPreview({
      wordingProblem: "customer_review_request is approved with 3 blanks, but the CRM fills 2.",
    }));
    expect(await within(dialog).findByText(/approved with 3 blanks/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("HOLDS SEND WHILE IT IS STILL ASKING, rather than sending blind", async () => {
    vi.spyOn(whatsappData, "previewWhatsApp").mockImplementation(() => new Promise(() => {}));
    show([customer({})]);
    fireEvent.click(screen.getAllByRole("button", { name: /Feedback/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("tab", { name: "WhatsApp" }));
    expect(within(dialog).getByText(/Asking WhatsApp what this message says/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("SAYS SO WHEN WHATSAPP CANNOT BE REACHED, instead of looking ready", async () => {
    const dialog = await openOn([customer({})], new Error("network"));
    expect(await within(dialog).findByText(/WhatsApp could not be reached/)).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("A BULK WHATSAPP SEND DOES NOT REQUIRE AN EMAIL ADDRESS", async () => {
    /* THE REGRESSION THIS EXISTS FOR. The recipient list was filtered by
       email address, because email was the only channel when it was
       written. A customer reachable on WhatsApp and nowhere else was
       therefore dropped from a WhatsApp send and reported as having "no
       email address" — which is most of the reason to have the channel. */
    vi.spyOn(whatsappData, "previewWhatsApp").mockResolvedValue(waPreview());
    show([
      /* Reachable both ways. */
      customer({ phone: "9000000001" }),
      /* On WhatsApp and nowhere else: the one the old filter dropped. */
      customer({ id: "c2", company: "Harbourline Exports", email: "", phone: "9000000002" }),
    ]);
    fireEvent.click(screen.getByLabelText("Select every customer shown"));
    fireEvent.click(screen.getByRole("button", { name: /Request feedback/ }));
    const dialog = await screen.findByRole("dialog");
    /* On email that customer genuinely cannot be asked. */
    expect(within(dialog).getByText(/1 have no email address/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /Send to 1 customer$/ })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("tab", { name: "WhatsApp" }));
    await within(dialog).findByText(/thanks for choosing/);
    expect(within(dialog).queryByText(/have no email address/)).toBeNull();
    expect(within(dialog).getByRole("button", { name: /Send to 2 customers/ })).toBeTruthy();
    /* And the number is what the list shows, since that is where it goes. */
    expect(within(dialog).getByText("9000000002")).toBeTruthy();
  });

  it("NAMES THE MISSING FIELD, which on WhatsApp is the number", async () => {
    /* Telling somebody to find an email address for a customer they are
       about to message on WhatsApp sends them to fix the wrong field. */
    vi.spyOn(whatsappData, "previewWhatsApp").mockResolvedValue(waPreview());
    show([
      customer({ whatsappPhone: "919000000001" }),
      customer({ id: "c2", company: "Harbourline Exports", email: "sam@example.invalid", phone: "" }),
    ]);
    fireEvent.click(screen.getByLabelText("Select every customer shown"));
    fireEvent.click(screen.getByRole("button", { name: /Request feedback/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("tab", { name: "WhatsApp" }));
    await within(dialog).findByText(/thanks for choosing/);
    expect(within(dialog).getByText(/1 have no phone number/)).toBeTruthy();
    expect(within(dialog).getByText(/Harbourline Exports/)).toBeTruthy();
  });

  it("PREFERS THE WHATSAPP NUMBER OVER THE PHONE, as the server does", async () => {
    /* whatsappNumberOf reads whatsappPhone first and falls back to phone.
       Showing a different number here than the one the message goes to
       would make the recipient list a lie. */
    vi.spyOn(whatsappData, "previewWhatsApp").mockResolvedValue(waPreview());
    show([
      customer({ whatsappPhone: "919111111111", phone: "9222222222" }),
      customer({ id: "c2", company: "Harbourline Exports", phone: "9333333333" }),
    ]);
    fireEvent.click(screen.getByLabelText("Select every customer shown"));
    fireEvent.click(screen.getByRole("button", { name: /Request feedback/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("tab", { name: "WhatsApp" }));
    await within(dialog).findByText(/thanks for choosing/);
    expect(within(dialog).getByText("919111111111")).toBeTruthy();
    expect(within(dialog).queryByText("9222222222")).toBeNull();
    expect(within(dialog).getByText("9333333333")).toBeTruthy();
  });
});
