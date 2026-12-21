// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { DocumentsPanel } from "./DocumentsPanel";
import type { documentsForCustomer } from "../../domain/customers/documents";

/**
 * Copying one of a customer's documents, from the customer.
 *
 * ASKED FOR: several quotations for one customer — option A, option B,
 * option C — without retyping the lines each time. Duplicating already
 * existed on the Quotations screen; what was missing was a way in from
 * the customer, which is where somebody is standing when they decide to
 * quote the same company a second way.
 *
 * Every company and number below is invented.
 */

afterEach(cleanup);

type Row = ReturnType<typeof documentsForCustomer>[number];

const rows = [
  {
    source: "quotation", id: "q1", number: "TZ/QT/26-27/0012", kind: "Quotation",
    date: "2026-12-01", status: "Sent", amount: 236000, currency: "INR",
  },
  {
    source: "invoice", id: "i1", number: "TZ/INV/26-27/0003", kind: "Tax invoice",
    date: "2026-12-10", status: "Issued", amount: 118000, currency: "INR",
  },
] as unknown as Row[];

describe("copying a document from the customer", () => {
  it("offers a copy on each document", () => {
    render(<DocumentsPanel documents={rows} onCopy={vi.fn()} />);
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(2);
  });

  it("asks for the one whose row was pressed", () => {
    const onCopy = vi.fn();
    render(<DocumentsPanel documents={rows} onCopy={onCopy} />);
    const row = screen.getByText("TZ/QT/26-27/0012").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Copy" }));
    expect(onCopy).toHaveBeenCalledWith("quotation", "q1");
  });

  it("DOES NOT ALSO OPEN THE DOCUMENT IT WAS ASKED TO COPY", () => {
    /* The row itself opens the record. Without stopping the click here,
       pressing Copy would open the original in the editor as well — and
       the copy somebody wanted would be behind it, or lost to a prompt
       about unsaved changes on the wrong document. */
    const onOpen = vi.fn();
    const onCopy = vi.fn();
    render(<DocumentsPanel documents={rows} onOpen={onOpen} onCopy={onCopy} />);
    const row = screen.getByText("TZ/QT/26-27/0012").closest("tr") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Copy" }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("offers nothing where the caller cannot copy", () => {
    /* A button that looks like it does something and does not is worse
       than no button — the same rule the row's own click follows. */
    render(<DocumentsPanel documents={rows} onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Copy" })).toBe(null);
  });

  it("still opens the document when the number is pressed", () => {
    const onOpen = vi.fn();
    render(<DocumentsPanel documents={rows} onOpen={onOpen} onCopy={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "TZ/QT/26-27/0012" }));
    expect(onOpen).toHaveBeenCalledWith("quotation", "q1");
  });
});
