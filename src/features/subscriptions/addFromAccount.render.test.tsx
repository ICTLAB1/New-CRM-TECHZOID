// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { SubscriptionModal } from "./RenewalsScreen";
import { blankSubscription } from "../../domain/subscriptions/save";

/**
 * Adding a subscription from a customer's own account.
 *
 * Until now a licence could only be recorded on the renewals screen,
 * which meant leaving the account, finding the same customer again in a
 * second picker, and hoping it was the same one. The form is now reached
 * from the account as well — the SAME form, because a second one would be
 * a second set of field rules to keep in step with the vendor, type and
 * billing lists.
 */

afterEach(cleanup);

const CUSTOMER = { id: "c-77", name: "Renergy Dynamics Pvt. Ltd." };
const ME = "7f3a1c2e-0000-4000-8000-00000000abcd";

const mount = (lock = true) => {
  const onSave = vi.fn();
  render(
    <ToastProvider>
      <SubscriptionModal
        sub={blankSubscription(ME, CUSTOMER)}
        lockCustomer={lock}
        customers={[]}
        onSave={onSave}
        onClose={() => {}}
      />
    </ToastProvider>,
  );
  return onSave;
};

describe("the editor opened from a customer's account", () => {
  it("states the customer instead of asking which one", () => {
    /* On their account, asking which customer is asking a question the
       screen can already see the answer to — and leaves room to file the
       licence against the wrong one. */
    mount();
    expect(screen.getByText(CUSTOMER.name)).toBeTruthy();
    expect(screen.queryByText("Select a customer…")).toBeNull();
    expect(screen.queryByTitle("Choose a customer")).toBeNull();
  });

  it("still asks on the renewals screen, where nobody has been named", () => {
    mount(false);
    expect(screen.queryByText(CUSTOMER.name)).toBeNull();
  });

  it("saves it against THAT customer, with a real owner", () => {
    /* `owner_id` is a NOT NULL uuid and is what row-level security reads
       to decide who may ever see the row again. An empty string reaches
       Postgres as 22P02 and the person as "that change couldn't be
       saved" — it cost us every new subscription once. */
    const onSave = mount();
    fireEvent.click(screen.getByText("Save"));
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]?.[0];
    expect(saved.customerId).toBe("c-77");
    expect(saved.customerName).toBe(CUSTOMER.name);
    expect(saved.ownerId).toBe(ME);
    expect(saved.ownerId).not.toBe("");
  });

  it("is born active and due for renewal, not in some null state", () => {
    const onSave = mount();
    fireEvent.click(screen.getByText("Save"));
    const saved = onSave.mock.calls[0]?.[0];
    expect(saved.status).toBe("Active");
    expect(saved.renewalStage).toBe("Upcoming");
  });
});
