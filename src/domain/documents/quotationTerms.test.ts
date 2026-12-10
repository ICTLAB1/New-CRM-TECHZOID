import { describe, expect, it } from "vitest";

import { isNoteLabel, partitionClauses, splitClause } from "./clauses";
import { QUOTATION_TERMS } from "./quotationTerms";
import { SELLER_TOKEN, forCompany, termsSetsFor } from "./terms";

/*
 * The supplied quotation schedule, checked against the document it came
 * from rather than against itself. Every count here was read off that
 * document: sixteen sections, each sub-clause number in it, seven bullets
 * under 4.2. A clause lost in an edit changes one of these.
 */

/** Sub-clause count per section, 1 to 16, from the supplied document. */
const SUBS: Record<number, number> = {
  1: 3, 2: 4, 3: 5, 4: 4, 5: 5, 6: 6, 7: 5, 8: 4,
  9: 4, 10: 4, 11: 3, 12: 3, 13: 2, 14: 3, 15: 2, 16: 2,
};

const numbered = () => partitionClauses(QUOTATION_TERMS).numbered;
const notes = () => partitionClauses(QUOTATION_TERMS).notes;

describe("the supplied quotation schedule", () => {
  it("carries sixteen numbered sections and two notes", () => {
    expect(numbered()).toHaveLength(16);
    expect(notes()).toHaveLength(2);
  });

  it("gives every section a run-in heading", () => {
    for (const clause of numbered()) {
      expect(splitClause(clause).label).toBeTruthy();
    }
  });

  it("heads the sections in the supplied order", () => {
    expect(numbered().map((c) => splitClause(c).label)).toEqual([
      "QUOTATION VALIDITY",
      "PRICE AND FOREIGN EXCHANGE VARIATION",
      "TAXES AND GST",
      "SCOPE OF SUPPLY - SOFTWARE LICENSING",
      "PAYMENT TERMS",
      "SUBSCRIPTION AND LICENSE ACTIVATION",
      "DISCOUNTS AND PROMOTIONAL PRICING",
      "ORDER CONFIRMATION AND CANCELLATION",
      "DELIVERY AND PROVISIONING",
      "CUSTOMER RESPONSIBILITIES",
      "OEM AND THIRD-PARTY DEPENDENCIES",
      "LIMITATION OF LIABILITY",
      "QUOTATION CONFIDENTIALITY",
      "DISPUTES AND COMMERCIAL INTERPRETATION",
      "GOVERNING LAW AND JURISDICTION",
      "ACCEPTANCE",
    ]);
  });

  it("carries every sub-clause of every section", () => {
    const sections = numbered();
    for (const [n, count] of Object.entries(SUBS)) {
      const section = sections[Number(n) - 1];
      for (let sub = 1; sub <= count; sub += 1) {
        expect(section, `clause ${n}.${sub}`).toContain(`${n}.${sub} `);
      }
      /* and not one more than the document has */
      expect(section, `clause ${n}.${count + 1}`).not.toContain(`${n}.${count + 1} `);
    }
  });

  it("lists the seven exclusions under 4.2", () => {
    const scope = numbered()[3] ?? "";
    const bullets = scope.split("\n").filter((line) => line.startsWith("- "));
    expect(bullets).toHaveLength(7);
    expect(bullets.join(" ")).toContain("End-user training");
  });

  it("carries the TDS exemption, with its citation, under taxes", () => {
    const taxes = numbered()[2];
    expect(taxes).toContain("No TDS shall be deducted");
    expect(taxes).toContain("Notification No. 21/2012");
    /* in section 3, not as a seventeenth section */
    expect(numbered()).toHaveLength(16);
  });

  it("keeps both notes out of the numbering", () => {
    const labels = notes().map((n) => splitClause(n).label);
    expect(labels).toEqual(["Important Note", "IMPORTANT COMMERCIAL NOTE"]);
    for (const label of labels) expect(isNoteLabel(label)).toBe(true);
    expect(notes()[0]).toContain("GeM bid conditions");
    expect(notes()[1]).toContain("strictly limited to license supply");
  });

  it("names the company by token once, where 1.3 defines the short form", () => {
    const withToken = QUOTATION_TERMS.filter((c) => c.includes(SELLER_TOKEN));
    expect(withToken).toHaveLength(1);
    expect(withToken[0] ?? "").toContain("1.3 ");
    expect(forCompany(QUOTATION_TERMS, "Acme Pvt Ltd")[0]).toContain('Acme Pvt Ltd ("TechZoid"');
    expect(forCompany(QUOTATION_TERMS, "Acme Pvt Ltd").join(" ")).not.toContain(SELLER_TOKEN);
  });

  it("is what a domestic quotation is offered", () => {
    expect(termsSetsFor("quotation")[0]?.terms).toBe(QUOTATION_TERMS);
  });

  it("writes bullets as hyphens, the only thing jsPDF can encode", () => {
    expect(QUOTATION_TERMS.join("\n")).not.toContain("•");
    expect(QUOTATION_TERMS.join("\n")).not.toContain("–");
  });
});
