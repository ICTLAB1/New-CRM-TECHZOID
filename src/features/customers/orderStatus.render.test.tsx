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

/**
 * Remembering the redemption steps per vendor.
 *
 * The CRM ships no vendor instructions of its own and should not start
 * now — these are the sender's words, kept so they are written once and
 * checked, rather than retyped and guessed at.
 */
describe("the steps kept per vendor", () => {
  const withSteps = (over: Record<string, unknown> = {}) => {
    const loadSteps = vi.fn(async (oem: string) =>
      oem.toLowerCase() === "microsoft" ? "Sign in to the admin portal and paste the key." : "");
    const saveSteps = vi.fn(async () => undefined);
    const onSend = vi.fn();
    render(
      <OrderStatusDialog
        open
        customer={customer}
        senderName="Kuldeep Singh"
        vendors={["Microsoft", "Adobe"]}
        loadSteps={loadSteps}
        saveSteps={saveSteps}
        onClose={() => {}}
        onSend={onSend}
        {...over}
      />,
    );
    return { loadSteps, saveSteps, onSend };
  };

  const setVendor = (v: string) =>
    fireEvent.change(screen.getByLabelText("Vendor"), { target: { value: v } });

  it("fills in the steps kept for a vendor", async () => {
    withSteps();
    toCompleted();
    setVendor("Microsoft");
    expect(await screen.findByDisplayValue(/Sign in to the admin portal/)).toBeTruthy();
  });

  it("looks the vendor up whatever the capitals", async () => {
    const { loadSteps } = withSteps();
    toCompleted();
    setVendor("microsoft");
    await screen.findByDisplayValue(/Sign in to the admin portal/);
    expect(loadSteps).toHaveBeenCalledWith("microsoft");
  });

  it("leaves the box empty for a vendor with nothing kept", async () => {
    const { loadSteps } = withSteps();
    toCompleted();
    setVendor("Adobe");
    await vi.waitFor(() => expect(loadSteps).toHaveBeenCalledWith("Adobe"));
    expect(screen.queryByDisplayValue(/Sign in to the admin portal/)).toBeNull();
  });

  /* The small betrayal this avoids: correcting the vendor's spelling
     and watching a paragraph you just wrote disappear. */
  it("does not overwrite what the sender has already typed", async () => {
    withSteps();
    toCompleted();
    const box = screen.getByPlaceholderText(/How to redeem this/);
    fireEvent.change(box, { target: { value: "My own wording for this one customer." } });
    setVendor("Microsoft");

    /* WAIT FOR PROOF THE LOOKUP LANDED, not merely for a tick. This
       label only says "Replace" once the stored steps are in state AND
       differ from the box — so reaching it means the prefill had its
       chance and declined to take it. Asserting on a bare timer passed
       even when the prefill clobbered the box, because the assertion
       ran first. */
    expect(await screen.findByText(/Replace the steps kept for Microsoft/)).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe("My own wording for this one customer.");
  });

  it("offers to remember steps for a vendor that has none", async () => {
    const { loadSteps } = withSteps();
    toCompleted();
    setVendor("Adobe");
    await vi.waitFor(() => expect(loadSteps).toHaveBeenCalledWith("Adobe"));
    fireEvent.change(screen.getByPlaceholderText(/How to redeem this/), { target: { value: "New steps." } });
    const box = screen.getByLabelText("Remember these steps") as HTMLInputElement;
    expect(box.checked).toBe(true);
  });

  /* An overwrite is a decision, not a thing that happens. */
  it("does not pre-tick replacing steps that already exist", async () => {
    withSteps();
    toCompleted();
    setVendor("Microsoft");
    await screen.findByDisplayValue(/Sign in to the admin portal/);
    fireEvent.change(screen.getByDisplayValue(/Sign in to the admin portal/), { target: { value: "Different wording." } });
    expect((screen.getByLabelText("Remember these steps") as HTMLInputElement).checked).toBe(false);
  });

  it("saves the steps when the box is ticked", async () => {
    const { saveSteps, loadSteps } = withSteps();
    toCompleted();
    setVendor("Adobe");
    await vi.waitFor(() => expect(loadSteps).toHaveBeenCalledWith("Adobe"));
    fireEvent.change(screen.getByPlaceholderText(/How to redeem this/), { target: { value: "Adobe steps." } });
    /* Steps with nothing to redeem are refused by design, so give it a
       key — otherwise this is testing the guard, not the saving. */
    fireEvent.change(screen.getByLabelText("Activation key 1"), { target: { value: KEY } });
    fireEvent.click(screen.getByText("Send"));
    await vi.waitFor(() => expect(saveSteps).toHaveBeenCalledWith("Adobe", "Adobe steps."));
  });

  it("does not save when the box is cleared", async () => {
    const { saveSteps, loadSteps } = withSteps();
    toCompleted();
    setVendor("Adobe");
    await vi.waitFor(() => expect(loadSteps).toHaveBeenCalledWith("Adobe"));
    fireEvent.change(screen.getByPlaceholderText(/How to redeem this/), { target: { value: "Adobe steps." } });
    fireEvent.change(screen.getByLabelText("Activation key 1"), { target: { value: KEY } });
    fireEvent.click(screen.getByLabelText("Remember these steps"));
    fireEvent.click(screen.getByText("Send"));
    await vi.waitFor(() => expect(screen.getByText("Send")).toBeTruthy());
    expect(saveSteps).not.toHaveBeenCalled();
  });

  /* The customer is waiting for a licence. Whether we filed the
     boilerplate is our problem, not theirs. */
  it("still sends the email when the steps will not save", async () => {
    const { onSend, loadSteps } = withSteps({
      saveSteps: vi.fn(async () => { throw new Error("permission denied"); }),
    });
    toCompleted();
    setVendor("Adobe");
    await vi.waitFor(() => expect(loadSteps).toHaveBeenCalledWith("Adobe"));
    fireEvent.change(screen.getByPlaceholderText(/How to redeem this/), { target: { value: "Adobe steps." } });
    /* Steps with nothing to redeem are refused by design, so give it a
       key — otherwise this is testing the guard, not the saving. */
    fireEvent.change(screen.getByLabelText("Activation key 1"), { target: { value: KEY } });
    fireEvent.click(screen.getByText("Send"));
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledOnce());
  });

  it("says so rather than swallowing a failed save", async () => {
    const { loadSteps } = withSteps({
      saveSteps: vi.fn(async () => { throw new Error("permission denied"); }),
    });
    toCompleted();
    setVendor("Adobe");
    await vi.waitFor(() => expect(loadSteps).toHaveBeenCalledWith("Adobe"));
    fireEvent.change(screen.getByPlaceholderText(/How to redeem this/), { target: { value: "Adobe steps." } });
    /* Steps with nothing to redeem are refused by design, so give it a
       key — otherwise this is testing the guard, not the saving. */
    fireEvent.change(screen.getByLabelText("Activation key 1"), { target: { value: KEY } });
    fireEvent.click(screen.getByText("Send"));
    expect(await screen.findByText(/were not kept for Adobe/)).toBeTruthy();
  });

  it("offers no vendor box at all on a confirmation", () => {
    withSteps();
    expect(screen.queryByLabelText("Vendor")).toBeNull();
  });
});
