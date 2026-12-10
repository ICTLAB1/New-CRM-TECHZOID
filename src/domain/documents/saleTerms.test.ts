import { describe, expect, it } from "vitest";
import { SALE_TERMS } from "./saleTerms";
import { PROFORMA_TERMS_SETS, SELLER_TOKEN, forCompany, termsSetsFor } from "./terms";
import { partitionClauses, splitClause } from "./clauses";

/**
 * THE SUPPLIED SCHEDULE OF SALE TERMS, REPRODUCED AND NOT EDITED.
 *
 * It was given as a finished commercial document. The risk here is not
 * that it fails to compile — it is that a clause goes missing, a number
 * slips, or somebody later "tidies" wording that the Customer agreed to.
 * A missing sub-clause would be invisible on the page: the sections around
 * it still number 1 to 21 and the document still looks complete.
 *
 * So this counts what should be there, and names what must not change.
 */

/** Sub-clauses per section, from the supplied document. */
const SUBCLAUSES: Record<number, number> = {
  1: 5, 2: 5, 3: 8, 4: 5, 5: 8, 6: 4, 7: 5, 8: 7, 9: 4, 10: 4, 11: 4,
  12: 2, 13: 3, 14: 3, 15: 4, 16: 3, 17: 6, 18: 2, 19: 2, 20: 6, 21: 1,
};

const HEADINGS = [
  "ACCEPTANCE AND BINDING NATURE OF ORDERS",
  "QUOTATION AND PRICE VALIDITY",
  "PAYMENT OBLIGATIONS",
  "ORDER CANCELLATION AND PROCUREMENT COMMITMENTS",
  "DELIVERY, DISPATCH AND TRANSFER OF RISK",
  "TITLE AND OWNERSHIP OF GOODS",
  "INSPECTION AND ACCEPTANCE",
  "WARRANTY AND PRODUCT LIABILITY",
  "SOFTWARE, DIGITAL PRODUCTS AND THIRD-PARTY SERVICES",
  "CUSTOMER DEFAULT AND RIGHT TO SUSPEND PERFORMANCE",
  "LIMITATION OF LIABILITY",
  "INDEMNIFICATION",
  "CONFIDENTIALITY AND COMMERCIAL INFORMATION",
  "FORCE MAJEURE",
  "TAXES, GST AND STATUTORY DEDUCTIONS",
  "INTELLECTUAL PROPERTY",
  "DISPUTE RESOLUTION AND ARBITRATION",
  "GOVERNING LAW AND JURISDICTION",
  "GOVERNMENT, PSU AND INSTITUTIONAL CONTRACTS",
  "GENERAL LEGAL PROVISIONS",
  "FINAL ACCEPTANCE",
];

const joined = SALE_TERMS.join("\n");

describe("the schedule of sale terms", () => {
  it("has all twenty-one sections, in the order they were given", () => {
    expect(SALE_TERMS).toHaveLength(21);
    expect(SALE_TERMS.map((s) => splitClause(s).label)).toEqual(HEADINGS);
  });

  it("keeps every sub-clause, and its number", () => {
    /* The numbering is load-bearing: clause 11.2 reads "Subject to Clause
       11.3". A renumber here is a cross-reference pointing at the wrong
       obligation. */
    const missing: string[] = [];
    for (const [section, count] of Object.entries(SUBCLAUSES)) {
      for (let i = 1; i <= count; i++) {
        const n = `${section}.${i} `;
        if (!joined.includes(`\n${n}`) && !joined.includes(`: ${n}`)) missing.push(n.trim());
      }
    }
    expect(missing).toEqual([]);
  });

  it("keeps the cross-reference it contains", () => {
    expect(joined).toContain("Subject to Clause 11.3");
    expect(joined).toContain("11.3 Nothing in these terms shall exclude or limit:");
  });

  it("keeps all twenty-two bullet lines", () => {
    expect(joined.match(/\n- /g) ?? []).toHaveLength(22);
  });

  it("names the seller with the workspace token, once, where it is defined", () => {
    /* The full legal name is substituted per workspace, so the name on the
       terms is the name on the letterhead above them. The short form
       "TechZoid" is left as written: clause 1.1 defines it and the rest
       of the document relies on it. */
    expect(joined.match(new RegExp(SELLER_TOKEN, "g")) ?? []).toHaveLength(1);
    expect(SALE_TERMS[0]).toContain(`${SELLER_TOKEN} ("TechZoid", "Company", "Seller")`);

    const printed = forCompany(SALE_TERMS, "Northwind Trading LLP").join("\n");
    expect(printed).toContain('Northwind Trading LLP ("TechZoid", "Company", "Seller")');
    expect(printed).not.toContain(SELLER_TOKEN);
  });

  it("is what a domestic proforma carries", () => {
    const sets = termsSetsFor("proforma");
    expect(sets).toBe(PROFORMA_TERMS_SETS);
    expect(sets[0]!.terms).toBe(SALE_TERMS);
  });

  it("is all numbered terms, with nothing mistaken for a note", () => {
    /* partitionClauses pulls "Important Note" out of the numbered run. A
       section accidentally matching that label would be lifted out of the
       sequence and the numbering would skip. */
    const { numbered, notes } = partitionClauses(SALE_TERMS);
    expect(numbered).toHaveLength(21);
    expect(notes).toEqual([]);
  });

  it("gives every section a heading the renderer will set as one", () => {
    /* Two of them are longer than the old 48-character label limit, which
       is why that limit moved. A heading that fails this prints as body
       text while the twenty around it print as headings. */
    for (const clause of SALE_TERMS) {
      const { label, body } = splitClause(clause);
      expect(label, clause.slice(0, 60)).not.toBeNull();
      expect(body.length).toBeGreaterThan(0);
    }
  });
});
