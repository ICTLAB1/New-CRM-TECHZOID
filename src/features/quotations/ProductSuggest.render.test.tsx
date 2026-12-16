// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { ProductSuggest } from "./ProductSuggest";
import type { ProductSuggestion } from "../../domain/catalog/suggest";

afterEach(() => { cleanup(); vi.useRealTimers(); });

/**
 * REPORTED: "here product automatically must come when we start typing,
 * and its part number must automatically updated from pricelist."
 *
 * These drive the field the way somebody filling in a line does: type part
 * of a product name, take the one they meant, and find the rest of the row
 * filled in.
 */

const E3: ProductSuggestion = {
  key: "price-book:pb1", source: "priceBook", desc: "Microsoft 365 E3", specs: "P1Y · Annual",
  brand: "Microsoft", sku: "CFQ7TTC0LFLX:0001", hsn: "997331", unit: "License",
  rate: 29800, priceBookItemId: "pb1", minPrice: 29800, period: "2026-12",
  hint: "Microsoft · CFQ7TTC0LFLX:0001 · Annual",
};
const BUSINESS: ProductSuggestion = {
  key: "catalog:c1", source: "catalog", desc: "Microsoft 365 Business Standard", specs: "Annual Subscription",
  brand: "Microsoft", sku: "CFQ7TTC0LDPB:0001", hsn: "998313", unit: "License",
  rate: 10500, cost: 8900, hint: "Microsoft · CFQ7TTC0LDPB:0001",
};

function Harness({
  suggest,
  onPick = () => {},
  initial = "",
}: {
  suggest: (q: string) => Promise<ProductSuggestion[]>;
  onPick?: (s: ProductSuggestion) => void;
  initial?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ProductSuggest
      value={value}
      onChange={setValue}
      onPick={(s) => { setValue(s.desc); onPick(s); }}
      suggest={suggest}
      currency="INR"
      placeholder="Product or service description"
    />
  );
}

const field = () => screen.getByPlaceholderText(/product or service/i);
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const rows = () => screen.queryAllByRole("option").map((el) => el.textContent ?? "");

/** Let the debounce elapse and the lookup's promise settle. */
const settle = async () => {
  await act(async () => { vi.advanceTimersByTime(300); });
};

describe("the products under the description field", () => {
  it("offers what matches once there is something to match on", async () => {
    vi.useFakeTimers();
    const suggest = vi.fn().mockResolvedValue([E3, BUSINESS]);
    render(<Harness suggest={suggest} />);

    type("mic");
    await settle();

    expect(suggest).toHaveBeenCalledWith("mic");
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain("Microsoft 365 E3");
  });

  it("asks nothing of either list for a single character", async () => {
    vi.useFakeTimers();
    const suggest = vi.fn().mockResolvedValue([E3]);
    render(<Harness suggest={suggest} />);

    type("m");
    await settle();

    expect(suggest).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });

  it("says nothing about a description that was already on the line", async () => {
    // CAUGHT IN A BROWSER: a document opened with six filled-in lines ran
    // six searches on mount and dropped a list over every one of them.
    // Suggestions answer typing, and that text was not typed just now.
    vi.useFakeTimers();
    const suggest = vi.fn().mockResolvedValue([E3]);
    render(<Harness suggest={suggest} initial="Microsoft 365 E3" />);

    await settle();

    expect(suggest).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });

  it("starts suggesting as soon as that description is edited", async () => {
    vi.useFakeTimers();
    const suggest = vi.fn().mockResolvedValue([BUSINESS]);
    render(<Harness suggest={suggest} initial="Microsoft 365 E3" />);

    await settle();
    type("Microsoft 365 Bus");
    await settle();

    expect(suggest).toHaveBeenCalledWith("Microsoft 365 Bus");
    expect(rows()).toHaveLength(1);
  });

  it("searches once for a word typed quickly, not once per letter", async () => {
    vi.useFakeTimers();
    const suggest = vi.fn().mockResolvedValue([E3]);
    render(<Harness suggest={suggest} />);

    type("mi");
    type("mic");
    type("micr");
    await settle();

    expect(suggest).toHaveBeenCalledTimes(1);
    expect(suggest).toHaveBeenCalledWith("micr");
  });

  it("fills the line in from the row that is clicked", async () => {
    vi.useFakeTimers();
    const picked = vi.fn();
    render(<Harness suggest={vi.fn().mockResolvedValue([E3, BUSINESS])} onPick={picked} />);

    type("mic");
    await settle();
    fireEvent.click(screen.getAllByRole("option")[1] as HTMLElement);

    expect(picked).toHaveBeenCalledTimes(1);
    expect(picked.mock.calls[0]?.[0]).toMatchObject({ sku: "CFQ7TTC0LDPB:0001" });
    expect((field() as HTMLInputElement).value).toBe("Microsoft 365 Business Standard");
  });

  it("closes afterwards rather than reopening over the next field", async () => {
    vi.useFakeTimers();
    render(<Harness suggest={vi.fn().mockResolvedValue([E3])} onPick={() => {}} />);

    type("mic");
    await settle();
    fireEvent.click(screen.getAllByRole("option")[0] as HTMLElement);
    await settle();

    expect(rows()).toEqual([]);
  });

  it("takes the highlighted row on Enter, once the arrows have chosen one", async () => {
    vi.useFakeTimers();
    const picked = vi.fn();
    render(<Harness suggest={vi.fn().mockResolvedValue([E3, BUSINESS])} onPick={picked} />);

    type("mic");
    await settle();
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "Enter" });

    expect(picked.mock.calls[0]?.[0]).toMatchObject({ desc: "Microsoft 365 Business Standard" });
  });

  it("does nothing on Enter while no row is highlighted", async () => {
    // Somebody typing a description of their own and pressing Enter out of
    // habit must not find a product they never chose on their quotation.
    vi.useFakeTimers();
    const picked = vi.fn();
    render(<Harness suggest={vi.fn().mockResolvedValue([E3])} onPick={picked} />);

    type("mic");
    await settle();
    fireEvent.keyDown(field(), { key: "Enter" });

    expect(picked).not.toHaveBeenCalled();
  });

  it("closes on Escape and leaves what was typed alone", async () => {
    vi.useFakeTimers();
    render(<Harness suggest={vi.fn().mockResolvedValue([E3])} />);

    type("mic");
    await settle();
    fireEvent.keyDown(field(), { key: "Escape" });

    expect(rows()).toEqual([]);
    expect((field() as HTMLInputElement).value).toBe("mic");
  });

  it("keeps the field usable when the lookup fails", async () => {
    vi.useFakeTimers();
    render(<Harness suggest={vi.fn().mockRejectedValue(new Error("offline"))} />);

    type("mic");
    await settle();

    expect(rows()).toEqual([]);
    expect((field() as HTMLInputElement).value).toBe("mic");
  });

  it("ignores an answer overtaken by a later one", async () => {
    // The catalog is local and the price book is a round trip, so answers
    // come back out of order. The newest query's answer is the only one
    // allowed to paint.
    vi.useFakeTimers();
    let releaseSlow: (v: ProductSuggestion[]) => void = () => {};
    const slow = new Promise<ProductSuggestion[]>((resolve) => { releaseSlow = resolve; });
    const suggest = vi.fn()
      .mockReturnValueOnce(slow)
      .mockResolvedValueOnce([BUSINESS]);
    render(<Harness suggest={suggest} />);

    type("mic");
    await settle();
    type("micro");
    await settle();
    await act(async () => { releaseSlow([E3]); });

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Business Standard");
  });
});
