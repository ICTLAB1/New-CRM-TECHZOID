// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(cleanup);
import { OrderStatusDialog } from "./OrderStatusDialog";

const KEY = "NKJFK-GPHP7-G8C3J-P6JXR-HQRJW";

const customer = {
  id: "cust-1",
  name: "Trident Industries",
  contactName: "Rajesh",
  email: "rajesh@trident.example",
  phone: "+919812345678",
};

const mount = (over: Record<string, unknown> = {}) => {
  const onSend = vi.fn();
  render(
    <OrderStatusDialog
      open
      customer={customer}
      senderName="Kuldeep Singh"
      companyName="TechZoid Technologies"
      orderRef="SO/26-27/0042"
      items={["Microsoft 365 Business Standard — 25 users"]}
      onClose={() => {}}
      onSend={onSend}
      {...over}
    />,
  );
  return { onSend };
};

const toCompleted = () =>
  fireEvent.change(screen.getByDisplayValue(/Order confirmed/), { target: { value: "completed" } });

describe("the order-status dialog", () => {
  it("opens on the confirmation, not the completion", () => {
    mount();
    /* The commoner message, and the safer default: a confirmation cannot
       carry a key by accident. */
    expect(screen.getByDisplayValue(/Order confirmed/)).toBeTruthy();
  });

  it("offers no key fields until the order is complete", () => {
    mount();
    expect(screen.queryByLabelText("Activation key 1")).toBeNull();
    toCompleted();
    expect(screen.getByLabelText("Activation key 1")).toBeTruthy();
  });

  it("shows the letter in the words it will arrive in", () => {
    mount();
    expect(screen.getByText(/being processed with the vendor/)).toBeTruthy();
  });

  it("takes several keys", () => {
    mount();
    toCompleted();
    fireEvent.click(screen.getByText("Add another key"));
    expect(screen.getByLabelText("Activation key 2")).toBeTruthy();
  });

  it("hands the typed key to the sender", () => {
    const { onSend } = mount();
    toCompleted();
    fireEvent.change(screen.getByLabelText("Activation key 1"), { target: { value: KEY } });
    fireEvent.change(screen.getByLabelText("Product 1"), { target: { value: "Microsoft 365" } });
    fireEvent.click(screen.getByText("Send"));

    expect(onSend).toHaveBeenCalledOnce();
    const sent = onSend.mock.calls[0]![0];
    expect(sent.fields.stage).toBe("completed");
    expect(sent.fields.keys[0]).toMatchObject({ product: "Microsoft 365", key: KEY });
    expect(sent.to).toBe("rajesh@trident.example");
  });

  /**
   * The thing that must not happen: a credential left in a form reaching
   * the next company the sender opens.
   */
  it("clears the keys when it is reopened for somebody else", () => {
    const { rerender } = render(
      <OrderStatusDialog open customer={customer} senderName="K" onClose={() => {}} onSend={() => {}} />,
    );
    fireEvent.change(screen.getByDisplayValue(/Order confirmed/), { target: { value: "completed" } });
    fireEvent.change(screen.getByLabelText("Activation key 1"), { target: { value: KEY } });
    expect((screen.getByLabelText("Activation key 1") as HTMLInputElement).value).toBe(KEY);

    rerender(
      <OrderStatusDialog
        open
        customer={{ id: "cust-2", name: "Mirvan Ltd", email: "a@mirvan.example" }}
        senderName="K"
        onClose={() => {}}
        onSend={() => {}}
      />,
    );
    /* Back to a confirmation, so the key field is gone entirely. */
    expect(screen.queryByLabelText("Activation key 1")).toBeNull();
    expect((screen.getByDisplayValue(/Order confirmed/) as HTMLSelectElement).value).toBe("processing");
  });

  it("will not send without an address", () => {
    const { onSend } = mount({ customer: { ...customer, email: "" } });
    fireEvent.click(screen.getByText("Send"));
    expect(onSend).not.toHaveBeenCalled();
  });

  it("says so when no mailbox is connected", () => {
    mount({ mailbox: null });
    expect(screen.getByText(/No mailbox is connected/)).toBeTruthy();
  });
});

describe("the WhatsApp nudge in the dialog", () => {
  it("shows the exact words that will go, and they hold no key", () => {
    mount();
    toCompleted();
    fireEvent.change(screen.getByLabelText("Activation key 1"), { target: { value: KEY } });
    const note = screen.getByText(/The details are in the email/);
    expect(note.textContent).not.toContain(KEY);
  });

  it("is not offered to a customer with no number", () => {
    mount({ customer: { ...customer, phone: "" } });
    expect(screen.queryByText(/Also send a short WhatsApp note/)).toBeNull();
  });

  it("is not sent when it is switched off", () => {
    const { onSend } = mount();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByText("Send"));
    expect(onSend.mock.calls[0]![0].phone).toBe("");
  });
});

/**
 * The reset effect once listed `items` — a prop whose identity changes on
 * every render of the parent — in its dependencies. Each render re-ran
 * it, which called setState, which rendered again: the dialog hung, and
 * so did the test suite.
 *
 * A hang is a miserable way to find out. This asserts the symptom
 * directly: a re-render with equivalent props must not wipe what the
 * sender has typed.
 */
describe("the reset effect does not run on every render", () => {
  it("keeps what was typed when the parent re-renders with equal props", () => {
    const props = {
      open: true as const,
      customer,
      senderName: "Kuldeep Singh",
      orderRef: "SO/26-27/0042",
      onClose: () => {},
      onSend: () => {},
    };
    /* A FRESH ARRAY EACH TIME, which is exactly what a parent doing
       `items={rows.map(...)}` hands down. */
    const { rerender } = render(<OrderStatusDialog {...props} items={["A line"]} />);
    fireEvent.change(screen.getByDisplayValue("SO/26-27/0042"), { target: { value: "SO/26-27/0099" } });

    rerender(<OrderStatusDialog {...props} items={["A line"]} />);

    expect((screen.getByDisplayValue("SO/26-27/0099") as HTMLInputElement).value).toBe("SO/26-27/0099");
  });

  it("does reset when the items genuinely change", () => {
    const props = {
      open: true as const,
      customer,
      senderName: "Kuldeep Singh",
      orderRef: "SO/26-27/0042",
      onClose: () => {},
      onSend: () => {},
    };
    const { rerender } = render(<OrderStatusDialog {...props} items={["A line"]} />);
    fireEvent.change(screen.getByDisplayValue("SO/26-27/0042"), { target: { value: "edited" } });
    rerender(<OrderStatusDialog {...props} items={["A different line"]} />);
    expect(screen.getByDisplayValue("SO/26-27/0042")).toBeTruthy();
  });
});
