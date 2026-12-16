import { describe, expect, it } from "vitest";
import {
  MAX_DRAFT_CHARS, SPEC_SYSTEM, cleanDraft, draftStillWanted, specQuestion, worthAsking,
} from "./aiSpecs";

/**
 * The text this produces goes under a product's name on a quotation a
 * customer reads. These are the rules that keep a guess out of it.
 */

describe("what the assistant is asked", () => {
  it("names the product, the brand, the part number and the licence", () => {
    const q = specQuestion({
      name: "Microsoft 365 Business Basic", brand: "Microsoft",
      sku: "CFQ7TTC0LH18:0001", licence: "P1Y · Annual",
    });
    expect(q).toContain("Product: Microsoft 365 Business Basic");
    expect(q).toContain("Brand: Microsoft");
    expect(q).toContain("Part number: CFQ7TTC0LH18:0001");
    expect(q).toContain("Licence: P1Y · Annual");
  });

  it("leaves out what the line does not know, rather than sending empty labels", () => {
    const q = specQuestion({ name: "Veeam Backup Essentials" });
    expect(q).not.toContain("Brand:");
    expect(q).not.toContain("Part number:");
  });

  it("tells the assistant to refuse rather than guess, and to quote no prices", () => {
    expect(SPEC_SYSTEM).toContain("reply with exactly: UNKNOWN");
    expect(SPEC_SYSTEM).toContain("Never state a price");
    expect(SPEC_SYSTEM).toContain("Never promise support, warranty, or service levels.");
  });

  it("does not bother asking about a line that is not a product", () => {
    expect(worthAsking({ name: "" })).toBe(false);
    expect(worthAsking({ name: "Misc" })).toBe(false);
    expect(worthAsking({ name: "12345678" })).toBe(false);
    expect(worthAsking({ name: "Microsoft 365 Business Basic" })).toBe(true);
  });
});

describe("what is safe to put in the box", () => {
  const good = "Microsoft 365 Business Basic includes business-class email with a 50 GB mailbox, "
    + "Teams, SharePoint and 1 TB of OneDrive storage per user. Desktop Office applications are not included.";

  it("keeps a clean paragraph as it is", () => {
    expect(cleanDraft(good)).toBe(good);
  });

  it("REFUSES A DRAFT CARRYING A PRICE, which is a commitment and not a description", () => {
    expect(cleanDraft(good + " Priced at ₹1,032 per user per month.")).toBe("");
    expect(cleanDraft(good + " It costs 125 USD a year.")).toBe("");
    expect(cleanDraft(good + " Rs. 8,000 per seat.")).toBe("");
  });

  it("TAKES NOTHING FROM AN ASSISTANT THAT DID NOT KNOW", () => {
    expect(cleanDraft("UNKNOWN")).toBe("");
    /* Long enough to pass every other check, and still a refusal. A
       hedge printed under a product name reads as a specification. */
    expect(cleanDraft(
      "UNKNOWN — I am not certain which edition of this product is meant, so I would rather not guess.",
    )).toBe("");
    expect(cleanDraft(
      "I'm not sure which Microsoft edition this part number refers to, and the contents differ between them.",
    )).toBe("");
    expect(cleanDraft("I do not know this product.")).toBe("");
    expect(cleanDraft("Sorry, I can't help with that one.")).toBe("");
    expect(cleanDraft("")).toBe("");
    expect(cleanDraft(null)).toBe("");
  });

  it("strips the shape of an answer — preamble, markdown, bullets, quotes", () => {
    expect(cleanDraft("Here is the description:\n\n" + good)).toBe(good);
    expect(cleanDraft("**" + good + "**")).toBe(good);
    expect(cleanDraft('"' + good + '"')).toBe(good);
    expect(cleanDraft("- " + good)).toBe(good);
    expect(cleanDraft("## Specification\n" + good)).toBe(good);
  });

  it("rejects something too short to be a description", () => {
    expect(cleanDraft("A Microsoft product.")).toBe("");
  });

  it("cuts an overlong draft at a sentence, never mid-word", () => {
    const long = ("Sentence number one is here and it says something useful about the product. ").repeat(20);
    const out = cleanDraft(long);
    expect(out.length).toBeLessThanOrEqual(MAX_DRAFT_CHARS);
    expect(out.endsWith(".")).toBe(true);
  });
});

describe("whether the answer may still be used", () => {
  /* A second passes between the question and the answer. */
  const asked = "Microsoft 365 Business Basic";

  it("lands on the line it was asked for", () => {
    expect(draftStillWanted({ desc: asked, subDesc: "" }, asked)).toBe(true);
  });

  it("REPLACES THE LICENCE SHAPE THIS PUT THERE, which is what it is for", () => {
    expect(draftStillWanted({ desc: asked, subDesc: "1 Year · Annual", specsAuto: true }, asked)).toBe(true);
  });

  it("NEVER LANDS ON A LINE WHOSE PRODUCT HAS CHANGED", () => {
    /* Otherwise a description of one product prints under another's
       name, on a document going to a customer. */
    expect(draftStillWanted({ desc: "Adobe Acrobat Pro", subDesc: "" }, asked)).toBe(false);
    expect(draftStillWanted({ desc: "", subDesc: "" }, asked)).toBe(false);
  });

  it("NEVER OVERWRITES WHAT SOMEBODY TYPED WHILE IT WAS THINKING", () => {
    expect(draftStillWanted({ desc: asked, subDesc: "As agreed, 40 seats" }, asked)).toBe(false);
  });

  it("is not wanted by a line that has gone", () => {
    expect(draftStillWanted(undefined, asked)).toBe(false);
  });
});
