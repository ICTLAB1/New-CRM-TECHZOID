import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { INTRODUCTION_DOCUMENTS, profileRidesWith } from "./profileRidesWith.mjs";

/**
 * Which documents the company profile is allowed to ride out with.
 *
 * REPORTED: "when we are sending payment receipts etc to customers, still
 * company profile is going along with."
 *
 * email-send asked `if (att.attachment)` — whether the message carried any
 * attachment at all — so every receipt, invoice and purchase order left
 * with a two-megabyte introduction stapled to it.
 */

describe("the documents a company profile rides with", () => {
  it("goes with a quotation and a proforma", () => {
    expect(profileRidesWith("quotation")).toBe(true);
    expect(profileRidesWith("proforma")).toBe(true);
  });

  it("does NOT go with a receipt, an invoice or a purchase order", () => {
    /* The reported bug, named one kind at a time. */
    expect(profileRidesWith("receipt")).toBe(false);
    expect(profileRidesWith("receipt_voucher")).toBe(false);
    expect(profileRidesWith("payment")).toBe(false);
    expect(profileRidesWith("invoice")).toBe(false);
    expect(profileRidesWith("purchase_order")).toBe(false);
  });

  it("does NOT go with a send that names no kind at all", () => {
    /* THE ACTUAL BUG. The receipt voucher send passes no docType, so a
       rule written as a list of kinds to refuse would never have caught
       it. Absent is not an introduction. */
    expect(profileRidesWith(undefined)).toBe(false);
    expect(profileRidesWith(null)).toBe(false);
    expect(profileRidesWith("")).toBe(false);
    expect(profileRidesWith("   ")).toBe(false);
  });

  it("does not go with a kind nobody has taught it about", () => {
    /* An allow-list, so a document type added next year is excluded
       until somebody decides it is an introduction. */
    expect(profileRidesWith("credit_note")).toBe(false);
    expect(profileRidesWith("delivery_challan")).toBe(false);
    expect(profileRidesWith("statement")).toBe(false);
  });

  it("is not fooled by spacing or capitals", () => {
    expect(profileRidesWith(" Quotation ")).toBe(true);
    expect(profileRidesWith("PROFORMA")).toBe(true);
  });

  it("survives a value that is not a string", () => {
    expect(profileRidesWith(7)).toBe(false);
    expect(profileRidesWith({})).toBe(false);
    expect(profileRidesWith(["quotation"])).toBe(false);
  });

  it("keeps the list short, because every entry is a megabyte on a customer's message", () => {
    expect([...INTRODUCTION_DOCUMENTS].sort()).toEqual(["proforma", "quotation"]);
  });
});

describe("the endpoint actually asks", () => {
  const code = readFileSync(new URL("../functions/email-send.mjs", import.meta.url), "utf8");

  it("gates the profile on the kind of document, not merely on there being one", () => {
    expect(code).toContain("profileRidesWith(docType)");
    /* The old test, which is what let every receipt through. */
    expect(code).not.toMatch(/if \(att\.attachment\) \{\s*\n\s*\/\* WHICH COMPANY/);
  });

  it("still requires there to BE a document before attaching an introduction to it", () => {
    /* Both halves: a kind we recognise AND something to ride with. A
       plain email that happens to say docType=quotation must not grow a
       marketing PDF of its own accord. */
    expect(code).toContain("att.attachment && profileRidesWith(docType)");
  });
});
