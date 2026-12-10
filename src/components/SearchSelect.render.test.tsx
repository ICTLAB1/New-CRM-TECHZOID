// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";

import { SearchSelect, type PickerOption } from "./SearchSelect";

afterEach(cleanup);

/**
 * REPORTED, from a phone: "there is no customer search column here."
 *
 * The picker was a native <select> listing every customer. These drive the
 * replacement the way somebody raising a quotation does: open it, type part
 * of what they remember, take the one they meant.
 */

const OPTIONS: PickerOption[] = [
  { value: "c1", label: "Acme Industries Pvt Ltd", hint: "CUST-000124 · New Delhi", keywords: "07AAPFU0939F1ZX rajesh@acme.in" },
  { value: "c2", label: "Sapphire Auxiliary Pvt. Ltd. (SAPL)", hint: "CUST-000311 · Bhiwadi" },
  { value: "c3", label: "NSIC,HO", hint: "CUST-000019 · New Delhi" },
  { value: "c4", label: "Lunarays Technologies Private Limited", hint: "CUST-000402 · Jaipur" },
];

function Harness({ onChange, options = OPTIONS }: { onChange?: (v: string) => void; options?: PickerOption[] }) {
  const [value, setValue] = useState("");
  return (
    <SearchSelect
      value={value}
      onChange={(v) => { setValue(v); onChange?.(v); }}
      options={options}
      title="Choose a customer"
      emptyLabel="Not linked to a customer"
      searchHint="Name, contact, city, GSTIN or customer ID"
    />
  );
}

const open = () => fireEvent.click(screen.getByRole("button", { name: /not linked to a customer/i }));
const box = () => screen.getByPlaceholderText(/name, contact, city/i);
const sheet = () => screen.getByRole("listbox");
const rowNames = () =>
  within(sheet()).getAllByRole("option").map((el) => el.textContent ?? "");

describe("a picker you can search", () => {
  it("shows what is chosen, and the empty label when nothing is", () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: /not linked to a customer/i })).toBeTruthy();
  });

  it("opens a sheet with a search box in it — the thing that was missing", () => {
    render(<Harness />);
    expect(screen.queryByRole("listbox")).toBeNull();
    open();
    expect(box()).toBeTruthy();
    expect(rowNames()).toHaveLength(4);
  });

  it("narrows the list as you type", () => {
    render(<Harness />);
    open();
    fireEvent.change(box(), { target: { value: "sapph" } });
    expect(rowNames()).toEqual([expect.stringContaining("Sapphire")]);
  });

  it("searches the subtitle, so a city finds them", () => {
    render(<Harness />);
    open();
    fireEvent.change(box(), { target: { value: "bhiwadi" } });
    expect(rowNames()).toEqual([expect.stringContaining("Sapphire")]);
  });

  /* A GSTIN is pasted off a purchase order and is not shown anywhere in the
     row, but it is what the person has in their hand. */
  it("searches keywords that are never shown", () => {
    render(<Harness />);
    open();
    fireEvent.change(box(), { target: { value: "07AAPFU0939F1ZX" } });
    expect(rowNames()).toEqual([expect.stringContaining("Acme")]);
  });

  it("takes several words as all having to match", () => {
    render(<Harness />);
    open();
    fireEvent.change(box(), { target: { value: "acme delhi" } });
    expect(rowNames()).toHaveLength(1);
    fireEvent.change(box(), { target: { value: "acme bhiwadi" } });
    expect(screen.getByText(/nothing matches/i)).toBeTruthy();
  });

  /* A phone keyboard that autocapitalises turns NSIC into Nsic. */
  it("matches whatever the case", () => {
    render(<Harness />);
    open();
    fireEvent.change(box(), { target: { value: "nsic" } });
    expect(rowNames()).toEqual([expect.stringContaining("NSIC")]);
  });

  it("chooses on a tap, and the closed control then reads the choice", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    fireEvent.change(box(), { target: { value: "lunar" } });
    fireEvent.click(within(sheet()).getAllByRole("option")[0]!);
    expect(onChange).toHaveBeenCalledWith("c4");
    expect(screen.getByRole("button", { name: /lunarays/i })).toBeTruthy();
  });

  it("takes the highlighted row on Enter, so a desktop never needs the mouse", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    fireEvent.change(box(), { target: { value: "nsic" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("c3");
  });

  it("walks the list with the arrows", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("c2");

  });

  it("wraps round when the arrows run off the top", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    /* up from the first wraps to the last */
    fireEvent.keyDown(box(), { key: "ArrowUp" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("c4");
  });

  it("does nothing on Enter when nothing matches", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    fireEvent.change(box(), { target: { value: "zzzz" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("offers the empty row only once there is a choice to undo", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    expect(within(sheet()).queryByText("Not linked to a customer")).toBeNull();

    fireEvent.change(box(), { target: { value: "nsic" } });
    fireEvent.keyDown(box(), { key: "Enter" });

    fireEvent.click(screen.getByRole("button", { name: /nsic/i }));
    fireEvent.click(within(sheet()).getByText("Not linked to a customer"));
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  /* A search left over from last time is a list that looks broken: you open
     the picker, see one name, and the one you want is not there. */
  it("starts each opening from a blank search", () => {
    render(<Harness />);
    open();
    fireEvent.change(box(), { target: { value: "nsic" } });
    expect(rowNames()).toHaveLength(1);
    fireEvent.keyDown(box(), { key: "Enter" });

    fireEvent.click(screen.getByRole("button", { name: /nsic/i }));
    expect(box()).toHaveProperty("value", "");
    expect(rowNames()).toHaveLength(4);
  });

  it("says how many are left rather than drawing hundreds of rows", () => {
    const many = Array.from({ length: 260 }, (_, i) => ({
      value: `c${i}`, label: `Customer number ${i}`,
    }));
    render(<Harness options={many} />);
    open();
    expect(rowNames()).toHaveLength(100);
    expect(screen.getByText(/160 more — keep typing/i)).toBeTruthy();
  });

  /* REPORTED, on the live site before the Modal fix: "everywhere losing
     focus while typing". The search box lost the cursor after each
     letter, which makes a search box useless — you can only ever type one
     character. The cause was in Modal, not here (its focus effect had
     onClose in its dependency list, and this component passes an inline
     arrow like every other caller), so this test is here to prove the
     shared fix reaches this dialog too. */
  it("keeps the cursor in the search box, letter after letter", () => {
    render(<Harness />);
    open();
    const search = box();
    search.focus();
    let typed = "";
    for (const ch of "sapphire") {
      typed += ch;
      fireEvent.change(document.activeElement as HTMLElement, { target: { value: typed } });
      expect(document.activeElement, `after "${typed}"`).toBe(search);
    }
    expect((search as HTMLInputElement).value).toBe("sapphire");
    expect(rowNames()).toEqual([expect.stringContaining("Sapphire")]);
  });

  it("marks the chosen row for a screen reader", () => {
    render(<Harness />);
    open();
    fireEvent.change(box(), { target: { value: "nsic" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: /nsic/i }));
    const chosen = within(sheet()).getAllByRole("option").find((el) => el.textContent?.includes("NSIC"));
    expect(chosen?.getAttribute("aria-selected")).toBe("true");
  });
});
