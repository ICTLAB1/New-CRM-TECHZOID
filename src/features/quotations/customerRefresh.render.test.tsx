// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { useEffect, useState } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";

import {
  applyCustomer, newQuotation, refreshCustomer,
  type DocSettings, type SalesDocument,
} from "../../domain/documents/create";
import { blankCustomer, type Customer } from "../../domain/customers/customer";

/**
 * The refresh effect settles.
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────
 *
 * An effect that calls setState on a value derived from a prop is how you
 * write an infinite render loop. The editor's refresh depends on `linked`,
 * which is a NEW customer object every time the app rebuilds its customer
 * list — which is on every save anywhere. If refreshCustomer handed back a
 * new document each time, the editor would re-render for ever and take the
 * browser with it, and no source test or domain test would say so.
 *
 * What stops it is that refreshCustomer returns the identical document when
 * there is nothing to do, so React bails out. That is asserted directly in
 * domain/documents/create.test.ts; this drives the real function through
 * the real pattern and counts the renders.
 *
 * It mounts the pattern rather than DocumentEditor, which wants an API, a
 * catalog, a price book and a settings object first — the wiring that the
 * editor uses THIS pattern is held by customerRefreshWiring.test.ts.
 */

const SETTINGS: DocSettings = {
  quotePrefix: "TZ/QT", quoteSeq: 1,
  defaultCurrency: "INR", defaultTaxType: "gst", defaultGst: 18, defaultValidityDays: 15,
};

const customer = (o: Partial<Customer> = {}): Customer => ({
  ...blankCustomer("u-owner", "c1"),
  company: "Acme Industries Pvt Ltd", contact: "Rajesh Kumar",
  address: "12 Industrial Area", city: "New Delhi", pincode: "110034",
  state: "Delhi", country: "India", gstin: "", email: "rajesh@acme.in",
  currency: "INR", taxType: "gst", ...o,
});

let renders = 0;

/** The editor's refresh, on its own. */
function Harness({ record }: { record: Customer }) {
  const [doc, setDoc] = useState<SalesDocument>(() => ({
    ...applyCustomer(
      newQuotation({ settings: SETTINGS, user: { id: "u1", name: "P" }, today: "2026-08-24" }),
      customer(),
      SETTINGS,
    ),
    status: "Draft",
  }));
  renders += 1;
  useEffect(() => {
    setDoc((d) => refreshCustomer(d, record, SETTINGS));
  }, [record]);
  return (
    <div>
      <span data-testid="gstin">{doc.billGstin || "(none)"}</span>
      <span data-testid="ship">{doc.shipAddress || "(billing)"}</span>
    </div>
  );
}

afterEach(cleanup);

describe("the refresh effect", () => {
  it("settles instead of looping, and a fresh record each time changes nothing", () => {
    renders = 0;
    const { rerender } = render(<Harness record={customer()} />);
    const settled = renders;

    /* A new object with identical contents, five times over — which is what
       every save elsewhere in the app hands the editor. */
    for (let i = 0; i < 5; i += 1) {
      act(() => { rerender(<Harness record={customer()} />); });
    }
    /* One render per rerender, and no cascade from the effect. */
    expect(renders).toBe(settled + 5);
  });

  it("shows a GSTIN filled in on the customer after the draft was started", () => {
    renders = 0;
    const { rerender } = render(<Harness record={customer()} />);
    expect(screen.getByTestId("gstin").textContent).toBe("(none)");

    act(() => { rerender(<Harness record={customer({ gstin: "07AAPFU0939F1ZX" })} />); });
    expect(screen.getByTestId("gstin").textContent).toBe("07AAPFU0939F1ZX");
  });

  it("shows a delivery address added to the customer afterwards", () => {
    renders = 0;
    const { rerender } = render(<Harness record={customer()} />);
    expect(screen.getByTestId("ship").textContent).toBe("(billing)");

    act(() => {
      rerender(<Harness record={customer({
        shipSame: false, shipAddress: "Plot 44, RIICO Industrial Area",
        shipCity: "Bhiwadi", shipPincode: "301019",
      })} />);
    });
    expect(screen.getByTestId("ship").textContent)
      .toBe("Plot 44, RIICO Industrial Area, Bhiwadi, 301019");
  });
});
