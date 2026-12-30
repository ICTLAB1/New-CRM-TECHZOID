import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The Supplier box on a purchase order offers the vendor master.
 *
 * REPORTED: "why supplier list not coming here" — typing "Mir" into
 * Supplier offered nothing. Nothing was wrong with the master: the
 * editor never had it. There was no vendors prop, no listVendors call,
 * and the box was a plain <Input>, so there was no list to come.
 *
 * DocumentEditor is never mounted in tests — see the note in
 * discountWiring — so this reads the source, which is enough: all that
 * is in question is whether the master reaches the box at all. What the
 * picked vendor does to the document is covered properly, as rules, in
 * domain/purchasing/applyVendor.test.
 */
const src = readFileSync(
  new URL("./DocumentEditor.tsx", import.meta.url), "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

describe("the vendor master reaches the editor", () => {
  it("loads the vendors", () => {
    expect(src).toMatch(/listVendors\(/);
  });

  /* Nothing above this editor holds vendors, so it loads its own — as
     VendorsScreen and RequisitionsScreen both do. */
  it("loads them only for a purchase order", () => {
    expect(src).toMatch(/if \(!isPo \|\| !vendorsAvailable\(\)\) return/);
  });

  it("passes the company, so one company cannot see another's vendors", () => {
    expect(src).toMatch(/listVendors\(companyId \?\? null\)/);
  });
});

describe("the Supplier box is a picker, not a bare text input", () => {
  const supplier = src.slice(src.indexOf('label="Supplier"'));

  it("offers the vendors through the same picker the customer uses", () => {
    expect(supplier).toMatch(/<SearchSelect/);
    expect(supplier.slice(0, supplier.indexOf("</Field>"))).toMatch(/options=\{vendorOptions\}/);
  });

  it("puts the chosen vendor on the document", () => {
    expect(src).toMatch(/onChange=\{pickVendor\}/);
    expect(src).toMatch(/setDoc\(\(d\) => applyVendor\(d, vendor\)\)/);
  });

  /* The document carries a name, not an id, so the picker has to find
     its own selection again. */
  it("finds the vendor the document is already against", () => {
    expect(src).toMatch(/vendorMatching\(vendors, doc\.vendorName\)/);
  });

  /* A supplier who is not on the master yet still has to be typeable —
     that is how most of them start. */
  it("keeps the name editable for a supplier not on file", () => {
    const field = supplier.slice(0, supplier.indexOf("</Field>"));
    expect(field).toMatch(/<Input[\s\S]*value=\{doc\.vendorName \?\? ""\}/);
    expect(field).toMatch(/onChange=\{set\("vendorName"\)\}/);
  });

  it("lets a GSTIN or a city find a vendor whose name nobody recalls", () => {
    expect(src).toMatch(/keywords: \[v\.gstin, v\.city, v\.state/);
  });
});
