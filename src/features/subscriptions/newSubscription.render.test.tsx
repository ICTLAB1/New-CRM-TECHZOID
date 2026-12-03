// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { RenewalsScreen } from "./RenewalsScreen";
import type { Subscription } from "../../domain/subscriptions/expiry";

/**
 * A new subscription has to be born with a real owner.
 *
 * ── THE BUG THIS EXISTS FOR ──────────────────────────────────────────
 *
 * "New subscription" built its record with `ownerId: ""`, because the
 * screen was never handed the signed-in user — it was the one record
 * screen of nine that did not take `currentUser`. Nothing in TypeScript
 * objected: the field is a `string` and "" is a string.
 *
 * `owner_id` on the table is a NOT NULL uuid. Postgres does not round an
 * empty string down to null or reject it with anything a person could act
 * on; it raises "invalid input syntax for type uuid", SQLSTATE 22P02.
 * That is not the 23514 that `data/refusal.ts` forwards verbatim, so it
 * reached the screen as "That change couldn't be saved. Your workspace has
 * been reloaded — please try again."
 *
 * Which was true, unhelpful, and permanent: every new subscription failed,
 * every time, and the only record of why was a console line. The optimistic
 * toast said "Subscription saved." first, so the screen contradicted itself
 * before the banner arrived.
 *
 * ── WHY IT IS TESTED HERE AND NOT AT THE STORE ───────────────────────
 *
 * The store did nothing wrong: it wrote the owner it was given. The defect
 * is that the screen had no owner to give, and the only place that is
 * observable is the record this button hands to `onChange`.
 */

const CUSTOMERS = [{ id: "c1", company: "Ridgeway Components" }];
const ME = { id: "7f3a1c2e-0000-4000-8000-00000000abcd" };

afterEach(cleanup);

const mount = (subs: Subscription[] = []) => {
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
  return onChange;
};

/** Open "New subscription", fill the least the form needs, and save. */
function createOne(onChange: ReturnType<typeof vi.fn>) {
  fireEvent.click(screen.getByRole("button", { name: /New subscription/i }));
  fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
  expect(onChange, "the save never reached the workspace").toHaveBeenCalled();
  const written = onChange.mock.calls.at(-1)![0] as Subscription[];
  return written.find((s) => s.ownerId !== undefined) ?? written[0]!;
}

describe("creating a subscription", () => {
  it("STAMPS THE SIGNED-IN USER AS THE OWNER", () => {
    /* The whole bug in one assertion. An empty string here is what Postgres
       refused, and it is also what row-level security would read to decide
       who may see the row again. */
    const onChange = mount();
    expect(createOne(onChange).ownerId).toBe(ME.id);
  });

  it("NEVER HANDS THE STORE AN EMPTY OWNER, whatever else is blank", () => {
    /* Said separately from the assertion above because this is the property
       that matters to the database, and it must not start passing again
       just because some other default changed. */
    const onChange = mount();
    const owner = createOne(onChange).ownerId;
    expect(owner).toBeTruthy();
    expect(String(owner).trim()).not.toBe("");
  });

  it("leaves an existing subscription's owner alone when it is edited", () => {
    /* Reassignment is a deliberate act elsewhere. Opening somebody else's
       renewal to correct an expiry date must not quietly take it off them,
       which is the obvious way to overcorrect this fix. */
    const theirs: Subscription = {
      id: "s1", ownerId: "00000000-0000-4000-8000-0000000000ff",
      customerId: "c1", status: "Active", renewalStage: "Upcoming",
      product: "Microsoft 365 E3", expiryDate: "2027-03-31",
    } as Subscription;
    const onChange = mount([theirs]);

    /* The default window is the next 30 days and this one runs to 2027, so
       it is not on screen until the window is widened. */
    fireEvent.click(screen.getByText(/All subscriptions/));
    fireEvent.click(screen.getByRole("button", { name: /^Edit$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));

    const written = (onChange.mock.calls.at(-1)![0] as Subscription[])[0]!;
    expect(written.ownerId).toBe("00000000-0000-4000-8000-0000000000ff");
  });
});
