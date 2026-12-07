// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { RenewalsScreen } from "./RenewalsScreen";
import type { Subscription } from "../../domain/subscriptions/expiry";
/* THE SERVER'S OWN RULE, imported here only because a test can — the same
   arrangement reviewInvite.test.ts uses. It is what the nightly job calls
   to decide whether to chase a subscription, so asserting against it ties
   this button to the behaviour it claims rather than to a string. */
// @ts-expect-error — JavaScript module, deliberately untyped. See above.
import { chasable } from "../../../netlify/lib/renewalSchedule.mjs";

/**
 * Calling off the chase on a renewal that is not coming back.
 *
 * ── WHAT WAS ACTUALLY MISSING ────────────────────────────────────────
 *
 * Not the rule. `chasable()` has always refused to remind a subscription
 * whose renewal stage is "Lost", and the owner's morning note has always
 * said why. What was missing was any way to GET there: the stage was a
 * dropdown four fields down inside the Edit dialog, below the term and the
 * billing cycle, where nobody looking at a row thinks to go.
 *
 * So a licence the customer had already renewed with somebody else went on
 * being emailed about — on the schedule, from the company, under the
 * salesperson's name. The feature worked and could not be used, which from
 * the customer's side is the same as it not working.
 *
 * ── WHY IT CONFIRMS ──────────────────────────────────────────────────
 *
 * Pressing this makes nothing happen, visibly and for ever: three reminders
 * that would have gone out simply never do, and there is no later moment at
 * which anybody finds out it was pressed by mistake. That is the shape of
 * action that gets a confirmation.
 */

const CUSTOMERS = [{ id: "c1", company: "Ridgeway Components" }];
const ME = { id: "7f3a1c2e-0000-4000-8000-00000000abcd" };

/* Far enough out to sit in "All subscriptions" regardless of today's date,
   so this test does not expire. */
const sub = (over: Partial<Subscription> = {}): Subscription => ({
  id: "s1",
  ownerId: ME.id,
  customerId: "c1",
  customerName: "Ridgeway Components",
  product: "Acrobat Pro for teams",
  vendor: "Adobe",
  type: "Subscription",
  status: "Active",
  renewalStage: "Upcoming",
  expiryDate: "2099-01-06",
  sellPrice: 42000,
  ...over,
} as Subscription);

afterEach(cleanup);

const mount = (subs: Subscription[]) => {
  const onChange = vi.fn();
  render(
    <ToastProvider>
      <RenewalsScreen
        subscriptions={subs}
        customers={CUSTOMERS}
        currentUser={ME}
        companyId="co-1"
        onChange={onChange}
      />
    </ToastProvider>,
  );
  /* The dated tabs show only what is near; this one shows everything. */
  fireEvent.click(screen.getByRole("tab", { name: /All subscriptions/i }));
  return onChange;
};

const written = (onChange: ReturnType<typeof vi.fn>) =>
  (onChange.mock.calls.at(-1)![0] as Subscription[])[0]!;

describe("stopping the reminders on a lost renewal", () => {
  it("IS REACHABLE FROM THE ROW, not only from inside Edit", () => {
    mount([sub()]);
    expect(screen.getByRole("button", { name: /^Stop$/ })).toBeTruthy();
  });

  it("ASKS FIRST, AND CHANGES NOTHING IF THE ANSWER IS NO", () => {
    const onChange = mount([sub()]);
    fireEvent.click(screen.getByRole("button", { name: /^Stop$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    expect(onChange, "cancelling still wrote the change").not.toHaveBeenCalled();
  });

  it("MARKS IT LOST, WHICH IS WHAT THE JOB READS", () => {
    /* The assertion that ties the button to the behaviour the user asked
       for. Not "a field changed" — the field whose value `chasable()`
       refuses to chase. */
    const onChange = mount([sub()]);
    fireEvent.click(screen.getByRole("button", { name: /^Stop$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Stop reminders/i }));

    const saved = written(onChange);
    expect(saved.renewalStage).toBe("Lost");
    expect(chasable(saved).ok, "still chasable after being marked Lost").toBe(false);
  });

  it("SAYS SO ON THE ROW AFTERWARDS", () => {
    /* "Lost" printed as one more grey word among nine other stages does not
       tell anybody the CRM has gone quiet about it. */
    mount([sub({ renewalStage: "Lost" })]);
    expect(screen.getByText(/not chased/i)).toBeTruthy();
  });

  it("CAN BE UNDONE FROM THE SAME PLACE", () => {
    /* A deal written off and then recovered is ordinary, and a one-way
       door would push people back into the Edit dialog this exists to
       spare them. */
    const onChange = mount([sub({ renewalStage: "Lost" })]);
    expect(screen.queryByRole("button", { name: /^Stop$/ }), "offered Stop on an already-lost renewal").toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Resume$/ }));
    const saved = written(onChange);
    expect(saved.renewalStage).toBe("Upcoming");
    expect(chasable(saved).ok).toBe(true);
  });

  it("IS NOT OFFERED ON A PERPETUAL LICENCE", () => {
    /* It is never chased in the first place, so a button promising to stop
       the reminders would be describing something that does not happen. */
    mount([sub({ type: "Perpetual", expiryDate: "", renewalStage: "" })]);
    fireEvent.click(screen.getByRole("tab", { name: /Perpetual/i }));
    expect(screen.queryByRole("button", { name: /^Stop$/ })).toBeNull();
  });
});
