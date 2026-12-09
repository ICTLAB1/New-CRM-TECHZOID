import { describe, expect, it } from "vitest";
import { DEFAULT_DOC_TEMPLATE, normalizeDocTemplate } from "./template";
import { buildDocumentModel } from "./model";
import { computeDocument } from "../tax/compute";
import type { SalesDocument } from "./create";

/**
 * A QUOTATION COMES WITH SOMEWHERE TO SIGN IT.
 *
 * Asked for: "turn on the acceptance box by default". It was off because
 * the approved reference quotation did not carry one.
 *
 * The half of this worth testing is not the flag — it is WHAT BEATS IT. A
 * stored template wins over the default, and the Settings panel stores the
 * whole normalised object the moment anybody saves it, so a workspace that
 * has touched that panel keeps its own answer. That is correct, and it is
 * also the reason turning this on in code does not turn it on for everyone;
 * the test says so out loud rather than leaving it to be rediscovered.
 */

const quote = (): SalesDocument => ({
  id: "q1", number: "TZ/QT/2627/0001", revisionNo: 0,
  date: "2026-08-24", validUntil: "2026-09-23", currency: "INR", taxType: "gst",
  billName: "ABC Private Limited", billState: "Delhi", billCountry: "India",
  items: [{ id: "i1", qty: 1, rate: 10000, disc: 0, gst: 18 }], terms: [],
  roundOff: false, preparedBy: "Abhinav Jain",
} as unknown as SalesDocument);

const modelWith = (saved: unknown, docType: "quotation" | "proforma" = "quotation") => {
  const doc = quote();
  return buildDocumentModel({
    doc,
    settings: { company: { name: "TechZoid Technologies", state: "Delhi" } },
    totals: computeDocument(doc, "Delhi"),
    docType,
    template: normalizeDocTemplate(saved as never),
    bankAccount: {},
  });
};

describe("the customer acceptance box", () => {
  it("is on in the shipped default", () => {
    expect(DEFAULT_DOC_TEMPLATE.sections.customerAcceptance).toBe(true);
  });

  it("prints on a quotation for a workspace that has never set a template", () => {
    const m = modelWith(undefined);
    expect(m.signature.acceptance).not.toBeNull();
    expect(m.signature.acceptance!.heading).toBe("Customer Acceptance");
    expect(m.signature.acceptance!.fields).toEqual(["Name", "Signature", "Date"]);
  });

  it("still prints when a stored template predates the toggle", () => {
    /* Absent means visible — the rule the whole SectionToggles interface
       is built on, so an old settings row does not silently lose a
       section it never knew about. */
    expect(modelWith({ sections: { terms: true } }).signature.acceptance).not.toBeNull();
  });

  it("stays OFF for a workspace that has stored its own false", () => {
    /* THE IMPORTANT ONE. The Document panel saves the whole normalised
       template, so anybody who has opened and saved it holds an explicit
       value — and it beats the default. Changing the default in code does
       not reach them, and they tick the box on that panel instead. */
    expect(modelWith({ sections: { customerAcceptance: false } }).signature.acceptance).toBeNull();
  });

  it("is still not on a proforma, whatever the template says", () => {
    /* A proforma is a request to pay a settled figure. There is no offer
       left to accept, and the closing line already says it is not a tax
       invoice. */
    expect(modelWith(undefined, "proforma").signature.acceptance).toBeNull();
  });
});
