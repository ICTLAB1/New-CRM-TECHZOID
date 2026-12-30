import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Correcting a filed vendor invoice, through the same form that filed it.
 *
 * ASKED FOR: "now do the edit option for filed vendor bills", after
 * "not able to open invoice as there is no clicking option to open or
 * edit it".
 *
 * The dialog is not mounted in tests — see the note in discountWiring —
 * so this reads the source. What the rules allow is covered properly in
 * domain/purchasing/editBill.test; what is in question here is whether
 * the dialog is given the bill, starts from it, and does not re-fire
 * the things that should happen only once.
 */
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const dialog = strip(readFileSync(
  new URL("./PurchaseBillDialog.tsx", import.meta.url), "utf8",
));
const screen = strip(readFileSync(
  new URL("./PurchaseInvoicesScreen.tsx", import.meta.url), "utf8",
));

describe("the dialog can be given a bill to correct", () => {
  it("takes one", () => {
    expect(dialog).toMatch(/bill: filed/);
    expect(dialog).toMatch(/const editing = !!filed/);
  });

  /* Re-deriving the lines from the order would throw away the checking
     and adjusting that was done when it was filed. */
  it("starts from the filed bill, not from a blank one", () => {
    expect(dialog).toMatch(/filed \? \{ \.\.\.filed \} : blankPurchaseBill/);
    expect(dialog).toMatch(/filed\?\.lines\?\.length \? filed\.lines\.map/);
  });

  /* A blank tax box on an edit form reads as "this invoice has no tax". */
  it("seeds the figures from what is on the record", () => {
    expect(dialog).toMatch(/taxable: fig\(filed\.taxableValue\)/);
    expect(dialog).toMatch(/total: fig\(filed\.total\)/);
  });

  it("keeps filing a new invoice working when no bill is given", () => {
    expect(dialog).toMatch(/blankPurchaseBill\(\{/);
  });
});

describe("the edit is checked against what was filed", () => {
  it("asks whether this bill may be edited at all", () => {
    expect(dialog).toMatch(/mayEditBill\(filed \?\? null\)/);
  });

  it("asks whether this change is a legitimate correction", () => {
    expect(dialog).toMatch(/editProblem\(filed, current\)/);
  });

  /* A bill can be a perfectly well-formed invoice and still not be a
     legitimate correction of the one on the record. */
  it("puts those ahead of the ordinary invoice check", () => {
    expect(dialog).toMatch(/locked\.why \|\| blocked \|\| billProblem\(current\)/);
  });

  it("shows what has already happened to the bill", () => {
    expect(dialog).toMatch(/editWarnings\(filed, current\)/);
    expect(dialog).toMatch(/editNotes\.map/);
  });

  it("stops the save when the bill may not be edited", () => {
    expect(dialog).toMatch(/disabled=\{editing && !locked\.ok\}/);
  });
});

describe("what must not happen twice", () => {
  /* "when purchase invoice is added here, it must automatically go to
     kuldeep" — added, not amended. An accountant who gets a fresh copy
     every time somebody fixes a GSTIN stops reading them. */
  it("does not re-send to the accountant on a correction", () => {
    expect(dialog).toMatch(/if \(!editing\) \{[\s\S]*?sendBillToAccountant/);
  });

  it("still sends it when the invoice is first filed", () => {
    expect(dialog).toMatch(/sendBillToAccountant/);
  });

  /* Saying "no file attached yet" on an edit reads as having lost it. */
  it("does not claim the attached file is missing on an edit", () => {
    expect(dialog).toMatch(/The file already on it is unchanged/);
  });
});

describe("the button on the list", () => {
  it("opens the bill for correction", () => {
    expect(screen).toMatch(/onClick=\{\(\) => setEditing\(b\)\}/);
    expect(screen).toMatch(/bill=\{editing\}/);
  });

  /* Editing one would resurrect a record the books have accounted for. */
  it("is not offered on a cancelled invoice", () => {
    expect(screen).toMatch(/b\.status !== "cancelled" \? \(/);
  });

  /* The order comes off the bill, so an invoice opens straight from
     this list rather than back through "which purchase order is this". */
  it("takes the order from the bill itself", () => {
    expect(screen).toMatch(/id: editing\.poId/);
    expect(screen).toMatch(/number: editing\.poNumber/);
  });

  it("re-reads the list when the dialog closes", () => {
    expect(screen).toMatch(/setEditing\(null\); setReloads\(\(n\) => n \+ 1\)/);
  });
});
