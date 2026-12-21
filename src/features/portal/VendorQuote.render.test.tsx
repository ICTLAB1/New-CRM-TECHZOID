// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VendorQuote } from "./VendorQuote";

/**
 * The page a supplier puts their prices on.
 *
 * Who is looking at it: a distributor's sales desk, on a phone, with no
 * account here and no reason to trust the page beyond the link that
 * brought them. What this pins is what that person can and cannot do —
 * and, above all, what the page must never show them.
 *
 * All names and figures are invented.
 */

const TOKEN = "a".repeat(40);

const loaded = (over: Record<string, unknown> = {}) => ({
  ok: true,
  open: true,
  late: false,
  vendorName: "TEST Alpha Distributors - ignore",
  requisition: {
    number: "TZ/RFQ/26-27/0004",
    closesAt: "2026-12-29",
    notes: "Originals only.",
    currency: "INR",
    lines: [
      { id: "l1", desc: "HP EliteBook 840 G11", sku: "9G0K8PT", qty: 10, unit: "nos" },
      { id: "l2", desc: "Kingston 16GB SODIMM", qty: 20 },
    ],
  },
  quote: null,
  ...over,
});

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.history.pushState({}, "", `/rfq/${TOKEN}`);
  fetchMock = vi.fn(async (_url: string, init?: { method?: string }) =>
    ({
      ok: true,
      json: async () => (init?.method === "POST" ? { ok: true, revision: 1 } : loaded()),
    }) as unknown as Response);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ready = async () => {
  render(<VendorQuote />);
  await waitFor(() => expect(screen.getByText("Your best price, please")).toBeTruthy());
};

describe("what the supplier sees", () => {
  it("shows the lines, the quantities and when it is wanted by", async () => {
    await ready();
    expect(screen.getByText(/10 nos x HP EliteBook 840 G11 \(9G0K8PT\)/)).toBeTruthy();
    expect(screen.getByText(/20 x Kingston 16GB SODIMM/)).toBeTruthy();
    expect(screen.getByText(/TZ\/RFQ\/26-27\/0004/)).toBeTruthy();
  });

  it("NEVER CALLS IT AN ORDER", async () => {
    /* A supplier who ships against this page has been misled by us, and
       the words are the only thing stopping that. */
    await ready();
    expect(screen.getByText(/Request for prices — not an order/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/purchase order|confirmed order|your order/i);
  });

  it("asks for freight SEPARATELY, because it is charged separately", async () => {
    /* Folded into a unit price it makes one supplier look dearer than
       another who left it off. */
    await ready();
    expect(screen.getByLabelText(/Freight for the whole order/)).toBeTruthy();
    expect(screen.getByLabelText(/Duty and clearing/)).toBeTruthy();
  });
});

describe("answering", () => {
  it("WILL NOT SEND AN EMPTY FORM", async () => {
    await ready();
    const button = screen.getByRole("button", { name: "Send my prices" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(fetchMock.mock.calls.filter((c) => c[1]?.method === "POST")).toHaveLength(0);
  });

  it("sends once a price is on one line", async () => {
    await ready();
    fireEvent.change(screen.getByLabelText("Unit price for HP EliteBook 840 G11"), { target: { value: "78500" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my prices" }));
    await waitFor(() => expect(screen.getByText(/Thank you — we have your prices/)).toBeTruthy());

    const post = fetchMock.mock.calls.find((c) => c[1]?.method === "POST")!;
    const body = JSON.parse(String((post[1] as { body: string }).body));
    expect(body.token).toBe(TOKEN);
    expect(body.lines.find((l: { lineId: string }) => l.lineId === "l1").price).toBe("78500");
  });

  it("TAKES 'CANNOT SUPPLY' AS A REAL ANSWER", async () => {
    /* "No stock on the 840" is worth as much to the buyer as a price,
       and a form that forces a number into every box gets a made-up
       number. */
    await ready();
    fireEvent.click(screen.getByLabelText("Cannot supply HP EliteBook 840 G11"));
    const button = screen.getByRole("button", { name: "Send my prices" });
    expect(button.hasAttribute("disabled")).toBe(false);

    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText(/Thank you/)).toBeTruthy());
    const post = fetchMock.mock.calls.find((c) => c[1]?.method === "POST")!;
    const body = JSON.parse(String((post[1] as { body: string }).body));
    expect(body.lines.find((l: { lineId: string }) => l.lineId === "l1").unable).toBe(true);
  });

  it("says so when the send fails, rather than looking sent", async () => {
    await ready();
    fetchMock.mockImplementationOnce(async () =>
      ({ ok: false, json: async () => ({ error: "This requirement is closed." }) }) as unknown as Response);
    fireEvent.change(screen.getByLabelText("Unit price for HP EliteBook 840 G11"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my prices" }));
    await waitFor(() => expect(screen.getByText("This requirement is closed.")).toBeTruthy());
    expect(screen.queryByText(/Thank you/)).toBeNull();
  });
});

describe("a second answer", () => {
  it("STARTS FROM WHAT THEY SAID BEFORE, not from a blank form", async () => {
    fetchMock.mockImplementation(async (_u: string, init?: { method?: string }) =>
      ({
        ok: true,
        json: async () => (init?.method === "POST" ? { ok: true } : loaded({
          quote: { revision: 1, currency: "INR", paymentTerms: "30 days", lines: [{ lineId: "l1", price: 78500, gst: 18, leadDays: 5 }] },
        })),
      }) as unknown as Response);

    await ready();
    expect(screen.getByText(/You answered this before/)).toBeTruthy();
    expect((screen.getByLabelText("Unit price for HP EliteBook 840 G11") as HTMLInputElement).value).toBe("78500");
    expect(screen.getByRole("button", { name: "Send revised prices" })).toBeTruthy();
  });
});

describe("a late answer", () => {
  it("IS TAKEN, AND SAID TO BE LATE", async () => {
    /* A supplier who answers the morning after is still telling us
       something true, and a page that refused them would lose the buyer
       a price. */
    fetchMock.mockImplementation(async () =>
      ({ ok: true, json: async () => loaded({ late: true }) }) as unknown as Response);
    await ready();
    expect(screen.getByText(/we will mark it as a late answer/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send my prices" })).toBeTruthy();
  });
});

describe("a link that does not work", () => {
  it("says to ask for a fresh one, and blames nobody", async () => {
    fetchMock.mockImplementation(async () =>
      ({ ok: false, json: async () => ({ error: "This link is not valid." }) }) as unknown as Response);
    render(<VendorQuote />);
    await waitFor(() => expect(screen.getByText("This link isn't working")).toBeTruthy());
    expect(screen.getByText(/nothing you have done is wrong/)).toBeTruthy();
  });

  it("does not even ask the server when the link is not token-shaped", async () => {
    window.history.pushState({}, "", "/rfq/short");
    render(<VendorQuote />);
    await waitFor(() => expect(screen.getByText("This link isn't working")).toBeTruthy());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
