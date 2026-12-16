import { describe, expect, it } from "vitest";
import {
  ORDER_BY_LABEL, PRICE_CLAUSE_LABEL, PRICE_NOTICE_HEADING, PRICE_RISE_FROM,
  PRICE_RISE_FROM_LABEL, hasMicrosoftLine, microsoftPriceClause, microsoftPriceNotice,
  priceNoticeApplies,
} from "./priceNotice";
import { isNoteLabel, partitionClauses, splitClause } from "./clauses";

const ms = { id: "1", brand: "Microsoft", desc: "Microsoft 365 Business Premium", qty: 25, rate: 18900 };
const hp = { id: "2", brand: "HP", desc: "HP EliteBook 840 G11", qty: 10, rate: 112500 };

describe("which documents it is about", () => {
  it("finds Microsoft in the brand column", () => {
    expect(hasMicrosoftLine([hp, ms])).toBe(true);
  });

  it("finds it in the description, which is where people type it", () => {
    /* "Microsoft 365 E3" goes in the description far more often than
       "Microsoft" goes in the brand box. */
    expect(hasMicrosoftLine([{ id: "1", desc: "Microsoft 365 E3", qty: 1, rate: 100 }])).toBe(true);
  });

  it("leaves a document with nothing from Microsoft alone", () => {
    /* A customer buying Dell hardware warned about a Microsoft increase
       that cannot affect their price reads it as pressure selling. */
    expect(hasMicrosoftLine([hp])).toBe(false);
    expect(hasMicrosoftLine([])).toBe(false);
    expect(hasMicrosoftLine(null)).toBe(false);
  });
});

describe("when it stops applying", () => {
  it("applies to a document dated before the increase", () => {
    expect(priceNoticeApplies([ms], "2026-12-16")).toBe(true);
    expect(priceNoticeApplies([ms], "2026-12-25")).toBe(true);
    expect(priceNoticeApplies([ms], "2026-12-31")).toBe(true);
  });

  it("stops on the day the new prices take effect", () => {
    /* A notice telling somebody to order before 25 December is worse
       than nothing on a quotation raised in February: it reads as a
       company that does not look at what it sends. Nobody has to
       remember to take it out. */
    expect(priceNoticeApplies([ms], PRICE_RISE_FROM)).toBe(false);
    expect(priceNoticeApplies([ms], "2027-02-10")).toBe(false);
  });

  it("goes by the document's own date, not by today", () => {
    /* A quotation raised in December and reprinted in March has to
       print what it said when it was issued. The customer holding the
       original and the reprint must not find them different. */
    expect(priceNoticeApplies([ms], "2026-12-20")).toBe(true);
  });

  it("keeps the notice on a document whose date cannot be read", () => {
    /* The alternative is silently dropping it from a quotation that
       needs it, which is the more expensive way to be wrong. */
    expect(priceNoticeApplies([ms], "")).toBe(true);
    expect(priceNoticeApplies([ms], null)).toBe(true);
    expect(priceNoticeApplies([ms], "not a date")).toBe(true);
  });
});

describe("what the block says", () => {
  const block = microsoftPriceNotice([ms], "2026-12-16")!;

  it("says what changes, by how much and from when", () => {
    const text = block.lines.join(" ");
    expect(text).toContain(PRICE_RISE_FROM_LABEL);
    expect(text).toContain("20-25%");
  });

  it("says what the customer has to do, and by when", () => {
    const text = block.lines.join(" ");
    expect(text).toContain(ORDER_BY_LABEL);
    expect(text).toMatch(/order must reach us/i);
  });

  it("says plainly what happens after the date", () => {
    /* The point of the whole notice. A deadline with no stated
       consequence is a deadline people treat as a suggestion. */
    expect(block.lines.join(" ")).toMatch(/re-quoted at the revised prices/i);
  });

  it("is headed so it cannot be mistaken for a pleasantry", () => {
    expect(block.heading).toBe(PRICE_NOTICE_HEADING);
    expect(block.heading).toContain("IMPORTANT");
  });

  it("prints nothing at all where it does not apply", () => {
    expect(microsoftPriceNotice([hp], "2026-12-16")).toBeNull();
    expect(microsoftPriceNotice([ms], "2027-01-01")).toBeNull();
  });
});

describe("the clause for the terms", () => {
  const clause = microsoftPriceClause([ms], "2026-12-16")!;

  it("carries the dates and the range", () => {
    expect(clause).toContain(PRICE_RISE_FROM_LABEL);
    expect(clause).toContain(ORDER_BY_LABEL);
    expect(clause).toContain("20-25%");
  });

  it("says it overrides the validity stated elsewhere", () => {
    /* Without this it contradicts the clause that says the quotation is
       valid for thirty days, and a customer is entitled to rely on
       whichever suits them. */
    expect(clause).toMatch(/irrespective of the\s+validity/i);
  });

  it("is labelled as a note, not numbered among the conditions", () => {
    /* It is a statement about the prices in this document, not a
       condition of supply — and when it expires, the numbering of
       everything above it must not move. */
    const split = splitClause(clause);
    expect(split.label).toBe(PRICE_CLAUSE_LABEL);
    expect(isNoteLabel(split.label)).toBe(true);

    /* And it lands in the notes rather than among the numbered terms
       when the whole set is partitioned, which is what the renderers
       actually call. */
    const { numbered, notes } = partitionClauses(["Prices are exclusive of GST.", clause]);
    expect(numbered).toHaveLength(1);
    expect(notes.join(" ")).toContain(PRICE_CLAUSE_LABEL);
  });

  it("prints nothing where it does not apply", () => {
    expect(microsoftPriceClause([hp], "2026-12-16")).toBeNull();
    expect(microsoftPriceClause([ms], "2027-06-01")).toBeNull();
  });
});

describe("it survives the PDF", () => {
  it("carries no character the document fonts cannot encode", () => {
    /* jsPDF's built-in faces are Latin-1 and substitute silently, so an
       en dash or a curly quote reaches a customer as something else.
       This is the one place the whole notice is written down. */
    const printed = [
      PRICE_NOTICE_HEADING,
      PRICE_CLAUSE_LABEL,
      PRICE_RISE_FROM_LABEL,
      ORDER_BY_LABEL,
      microsoftPriceClause([ms], "2026-12-16")!,
      ...microsoftPriceNotice([ms], "2026-12-16")!.lines,
    ].join(" ");
    const bad = [...printed].filter((ch) => ch.charCodeAt(0) > 255);
    expect(bad, `characters the PDF cannot encode: ${bad.join(" ")}`).toEqual([]);
  });

  it("keeps the clause label free of the colon the parser splits on", () => {
    /* layoutClause takes everything up to the first ": " as the label. A
       label with a colon inside it prints a clause headed with half of
       itself. */
    expect(PRICE_CLAUSE_LABEL).not.toContain(":");
  });
});
