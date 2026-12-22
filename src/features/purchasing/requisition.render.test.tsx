// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "../../components/Toast";
import { RequisitionEditor } from "./RequisitionEditor";
import { blankVendor, type Vendor } from "../../domain/purchasing/vendor";
import type { Requisition } from "../../domain/purchasing/requisition";

/**
 * Raising a requirement and choosing who to ask.
 *
 * The wording is pinned against the server's copy in
 * netlify/lib/requisitionNotice.test.mjs, and who is reachable in the
 * domain's own tests. What this pins is the screen's promises: that the
 * preview is the real message, that the customer never appears in it,
 * and that the suggestion never becomes a filter.
 *
 * All names and figures are invented.
 */

const vendor = (over: Partial<Vendor> = {}): Vendor => ({
  ...blankVendor("u1", over.id ?? "v1"),
  name: "TEST Alpha Distributors - ignore",
  contacts: [{ id: "c1", name: "A Person", email: "a@example.test", forQuotes: true }],
  ...over,
});

const req = (over: Partial<Requisition> = {}): Requisition => ({
  id: "r1",
  ownerId: "u1",
  state: "draft",
  closesAt: "2026-12-29",
  lines: [{ id: "l1", desc: "HP EliteBook 840 G11", sku: "9G0K8PT", brand: "HP", qty: 10 }],
  ...over,
});

afterEach(cleanup);

function show(opts: {
  req?: Requisition;
  vendors?: Vendor[];
  chosen?: string[];
  onChange?: ReturnType<typeof vi.fn>;
  onChoose?: ReturnType<typeof vi.fn>;
  onSend?: ReturnType<typeof vi.fn>;
} = {}) {
  const onChange = opts.onChange ?? vi.fn();
  const onChoose = opts.onChoose ?? vi.fn();
  const onSend = opts.onSend ?? vi.fn();
  render(
    <ToastProvider>
      <RequisitionEditor
        req={opts.req ?? req()}
        vendors={opts.vendors ?? [vendor()]}
        companyName="TechZoid Technologies Pvt Ltd"
        buyer={{ name: "Rohan Mehta", phone: "+91 11 41459235" }}
        chosen={new Set(opts.chosen ?? [])}
        onChange={onChange}
        onChoose={onChoose}
        saving={false}
        onSave={vi.fn()}
        onSend={onSend}
      />
    </ToastProvider>,
  );
  return { onChange, onChoose, onSend };
}

/**
 * THE PREVIEW BOXES ONLY, not the whole page.
 *
 * Scanning document.textContent fails this for the wrong reason: the
 * private-notes box is on screen by design, in its own field labelled
 * "never sent". What matters is whether those words reach the MESSAGE.
 */
const preview = (): string => {
  fireEvent.click(screen.getByRole("button", { name: /Show the message/ }));
  const subject = (screen.getByLabelText("Subject") as HTMLInputElement).value;
  const body = (screen.getByLabelText("Email") as HTMLTextAreaElement).value;
  const wa = (screen.getByLabelText("WhatsApp") as HTMLTextAreaElement).value;
  return [subject, body, wa].join("\n");
};

describe("the message the supplier will get", () => {
  it("shows the real wording, not a description of it", () => {
    show();
    const text = preview();
    expect(text).toContain("10 x HP EliteBook 840 G11 (9G0K8PT)");
    expect(text).toContain("This is a request for prices only. It is not an order.");
  });

  it("NEVER SHOWS THE CUSTOMER OR THE PRIVATE NOTES", () => {
    /* A distributor who learns whose order this is has been handed the
       one thing a reseller sells. The strip is in the domain; this is
       the screen proving it still holds where somebody can see it. */
    show({
      req: req({
        customerId: "cust-1",
        customerName: "ACME NEVER SEND THIS LTD",
        privateNotes: "SECRET we can go to 12% margin",
      }),
    });
    const text = preview();
    expect(text).not.toContain("ACME NEVER SEND THIS LTD");
    expect(text).not.toContain("SECRET we can go to 12% margin");
  });

  it("says the private box is never sent, on the box itself", () => {
    show();
    expect(screen.getByText(/Never sent\. For you and the team only\./)).toBeTruthy();
  });

  it("tells the buyer nobody learns who else was asked", () => {
    show();
    expect(screen.getByText(/Nobody is told who else was asked/)).toBeTruthy();
  });
});

describe("choosing who to ask", () => {
  it("OFFERS EVERY SUPPLIER, not only the ones carrying the brand", () => {
    /* The brands suggest; they never restrict. A buyer who wants to ask
       somebody unexpected must be able to — that is how a new supplier
       gets its first order. */
    show({
      vendors: [
        vendor({ id: "v1", name: "TEST HP House - ignore", brands: ["HP"] }),
        vendor({ id: "v2", name: "TEST Lenovo Only - ignore", brands: ["Lenovo"] }),
      ],
    });
    expect(screen.getByText("TEST HP House - ignore")).toBeTruthy();
    expect(screen.getByText("TEST Lenovo Only - ignore")).toBeTruthy();
  });

  it("puts the supplier who carries the brand first", () => {
    show({
      vendors: [
        vendor({ id: "v2", name: "TEST Lenovo Only - ignore", brands: ["Lenovo"] }),
        vendor({ id: "v1", name: "TEST HP House - ignore", brands: ["HP"] }),
      ],
    });
    const names = [...document.querySelectorAll(".mini-card-name")].map((n) => n.textContent);
    expect(names[0]).toBe("TEST HP House - ignore");
  });

  it("hands back the supplier that was picked", () => {
    const { onChoose } = show();
    fireEvent.click(screen.getByText("TEST Alpha Distributors - ignore").closest("button")!);
    expect([...onChoose.mock.calls[0]![0]]).toEqual(["v1"]);
  });

  it("NAMES A SUPPLIER NOBODY CAN REACH, rather than hiding it", () => {
    /* Silence from a supplier who was never written to looks exactly
       like silence from one who ignored you, and only one of those is
       worth chasing. */
    show({
      vendors: [vendor({ id: "v9", name: "TEST No Contact Ltd - ignore", contacts: [] })],
    });
    expect(screen.getByText(/cannot be asked/)).toBeTruthy();
    expect(screen.getByText(/TEST No Contact Ltd - ignore/)).toBeTruthy();
  });

  it("says where to go when no supplier can be asked at all", () => {
    show({ vendors: [] });
    expect(screen.getByText(/Buy → Suppliers/)).toBeTruthy();
  });
});

describe("sending", () => {
  it("WILL NOT SEND WITH NOTHING ON IT", () => {
    const { onSend } = show({ req: req({ lines: [] }), chosen: ["v1"] });
    const button = screen.getByRole("button", { name: /^Send to/ });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("will not send with nobody chosen, AND SAYS WHAT IS MISSING", () => {
    /* The button is disabled, so its words are the only thing telling
       somebody why. It used to read "Send to … suppliers", which reads
       as a loading state rather than as an instruction. */
    const { onSend } = show({ chosen: [] });
    const button = screen.getByRole("button", { name: "Choose who to ask" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends once it has a line and somebody to ask", () => {
    const { onSend } = show({ chosen: ["v1"] });
    fireEvent.click(screen.getByRole("button", { name: /^Send to 1 supplier$/ }));
    expect(onSend).toHaveBeenCalled();
  });
});
