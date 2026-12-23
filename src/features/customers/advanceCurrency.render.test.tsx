// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { RecordAdvanceDialog } from "./RecordAdvanceDialog";
import type { Customer } from "../../domain/customers/customer";

/**
 * The currency an advance arrived in is asked for, not assumed.
 *
 * It used to be read off the customer's record when the dialog opened
 * and then left alone, with nothing on the screen to show it and no way
 * to change it. A customer filed in one currency who paid in another got
 * a receipt voucher denominated in money they had not sent, and the only
 * way to put it right was to go and edit the customer — which would then
 * be wrong for everything else.
 */

afterEach(cleanup);

const customer = (o: Partial<Customer> = {}): Customer =>
  ({ id: "c1", ownerId: "u1", company: "Mirvan Enterprises Ltd", contact: "Rajesh Kumar",
     email: "rajesh@mirvan.example", phone: "+91 98100 12345", state: "Delhi",
     currency: "INR", ...o } as Customer);

const show = (c: Customer) =>
  render(
    <RecordAdvanceDialog
      open
      customer={c}
      currentUser={{ id: "u1", name: "Vikas Sharma", email: "vikas@techzoid.example" } as never}
      settings={{ company: { name: "TechZoid Technologies Pvt Ltd", state: "Delhi" } } as never}
      companyId="co1"
      api={{ sendEmail: vi.fn() } as never}
      onClose={vi.fn()}
      onIssued={vi.fn()}
    />,
  );

const picker = () => screen.getByLabelText("Currency") as HTMLSelectElement;

describe("choosing the currency an advance came in", () => {
  it("puts a currency next to the amount", () => {
    show(customer());
    expect(picker()).toBeTruthy();
  });

  it("starts on the customer's own currency", () => {
    show(customer({ currency: "AED" }));
    expect(picker().value).toBe("AED");
  });

  it("offers the three and nothing else", () => {
    show(customer());
    expect([...picker().options].map((o) => o.value)).toEqual(["INR", "USD", "AED"]);
  });

  it("CHANGES THE VOUCHER, not just the box", () => {
    /* The point of the control. Picking a currency has to reach the
       voucher shown beside the form, or it is decoration. */
    show(customer());
    fireEvent.change(picker(), { target: { value: "USD" } });
    expect(picker().value).toBe("USD");
    /* The preview's words follow the currency, so they name dollars. */
    expect(screen.getByText(/Dollars? Only/i)).toBeTruthy();
  });
});

describe("a customer already filed in something else", () => {
  /* Not hypothetical: a live customer record holds Zambian kwacha,
     picked back when every ISO currency was on offer. The dialog has to
     stay usable for them rather than silently redenominate the advance. */
  it("keeps that currency selected instead of dropping to rupees", () => {
    show(customer({ currency: "ZMW" }));
    expect(picker().value).toBe("ZMW");
    expect([...picker().options].map((o) => o.value)).toContain("ZMW");
  });

  it("lets it be moved onto one of the three", () => {
    show(customer({ currency: "ZMW" }));
    fireEvent.change(picker(), { target: { value: "INR" } });
    expect(picker().value).toBe("INR");
  });
});
