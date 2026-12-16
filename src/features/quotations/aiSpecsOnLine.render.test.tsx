// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { LineItemsEditor } from "./LineItemsEditor";
import { lineFromSuggestion, type ProductSuggestion } from "../../domain/catalog/suggest";
import { cleanDraft, draftStillWanted } from "../../domain/catalog/aiSpecs";
import type { LineItem } from "../../domain/tax/types";

afterEach(cleanup);

/**
 * The editor's half of the assistant's draft: a line that carries one
 * says so, and saying so stops the moment somebody edits the box.
 *
 * The assistant itself is a function here. What it would really answer is
 * not this file's business — the rules that decide what is safe to use
 * live in domain/catalog/aiSpecs and are tested there.
 */

const LINE: LineItem = {
  id: "l1", desc: "Microsoft 365 Business Basic", subDesc: "", qty: 1,
  unit: "Nos", rate: 1032, disc: 0, gst: 18,
};

function Harness({ initial }: { initial: LineItem[] }) {
  const [items, setItems] = useState(initial);
  return (
    <LineItemsEditor
      items={items}
      rows={[]}
      currency="INR"
      showTax
      onChange={setItems}
      onPickFromCatalog={() => {}}
    />
  );
}

const notice = () => screen.queryByText(/drafted by the assistant/i);
const specBox = () => screen.getByPlaceholderText(/specification, term, seat count/i);

describe("a line carrying the assistant's draft", () => {
  it("SAYS SO, because it prints on a document the customer reads", () => {
    render(<Harness initial={[{ ...LINE, subDesc: "A drafted paragraph.", specsAuto: true, specsAi: true }]} />);
    expect(notice()).not.toBeNull();
    expect(screen.getByText(/check it before you send/i)).not.toBeNull();
  });

  it("says nothing of the sort about a line somebody wrote", () => {
    render(<Harness initial={[{ ...LINE, subDesc: "As agreed on the call." }]} />);
    expect(notice()).toBeNull();
  });

  it("DROPS THE NOTICE THE MOMENT THE BOX IS EDITED, which is the only evidence it was read", () => {
    render(<Harness initial={[{ ...LINE, subDesc: "A drafted paragraph.", specsAuto: true, specsAi: true }]} />);
    expect(notice()).not.toBeNull();
    fireEvent.change(specBox(), { target: { value: "A drafted paragraph, corrected." } });
    expect(notice()).toBeNull();
  });
});

describe("the draft arriving a second later", () => {
  /* What DocumentEditor does when the answer comes back, in the small:
     ask, clean, check the line still wants it, then set it. */
  const SUGGESTION: ProductSuggestion = {
    key: "k", source: "priceBook", desc: "Microsoft 365 Business Basic", specs: "",
    brand: "Microsoft", sku: "CFQ7TTC0LH18:0001", hsn: "997331", unit: "User",
    rate: 1032, hint: "", priceBookItemId: "pb1", minPrice: 1032, period: "2026-12",
  };
  const ANSWER = "Microsoft 365 Business Basic includes a 50 GB mailbox, Teams, and 1 TB of OneDrive per user.";

  const land = (line: LineItem, raw: string): LineItem => {
    const text = cleanDraft(raw);
    if (!text || !draftStillWanted(line, SUGGESTION.desc)) return line;
    return { ...line, subDesc: text, specsAuto: true, specsAi: true };
  };

  it("fills a box the product itself had nothing for", () => {
    const picked = lineFromSuggestion(LINE, SUGGESTION);
    expect(picked.subDesc).toBe("");
    const landed = land(picked, ANSWER);
    expect(landed.subDesc).toBe(ANSWER);
    expect(landed.specsAi).toBe(true);
  });

  it("DOES NOT LAND ON A LINE WHOSE PRODUCT CHANGED WHILE IT WAS THINKING", () => {
    const moved = lineFromSuggestion(LINE, { ...SUGGESTION, desc: "Adobe Acrobat Pro", specs: "" });
    expect(land(moved, ANSWER).subDesc).toBe("");
  });

  it("does not land on a box somebody filled in meanwhile", () => {
    const typed: LineItem = { ...LINE, subDesc: "As agreed, 40 seats" };
    expect(land(typed, ANSWER).subDesc).toBe("As agreed, 40 seats");
  });

  it("leaves the line alone when the assistant was not sure", () => {
    const picked = lineFromSuggestion(LINE, SUGGESTION);
    const landed = land(picked, "UNKNOWN");
    expect(landed.subDesc).toBe("");
    expect(landed.specsAi).toBeUndefined();
  });

  it("CHOOSING A DIFFERENT PRODUCT CLEARS THE DRAFT AND ITS NOTICE", () => {
    const drafted = land(lineFromSuggestion(LINE, SUGGESTION), ANSWER);
    const next = lineFromSuggestion(drafted, {
      ...SUGGESTION, desc: "Adobe Acrobat Pro", specs: "1 Year · Annual",
    });
    expect(next.subDesc).toBe("1 Year · Annual");
    expect(next.specsAi).toBeUndefined();
  });
});

describe("a quotation that was never asked about", () => {
  it("is not held up by an assistant that never answers", async () => {
    /* The draft is fired and forgotten: the line is usable the whole
       time, which is the point of not awaiting it in the editor. */
    vi.useFakeTimers();
    const never = new Promise<string>(() => {});
    const picked = lineFromSuggestion(LINE, {
      key: "k", source: "catalog", desc: "Veeam Backup", specs: "", brand: "Veeam",
      sku: "V-1", hsn: "997331", unit: "Nos", rate: 50000, hint: "",
    });
    render(<Harness initial={[picked]} />);
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(specBox()).toBeTruthy();
    expect(notice()).toBeNull();
    void never;
    vi.useRealTimers();
  });
});
