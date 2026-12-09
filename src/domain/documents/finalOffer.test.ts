import { describe, expect, it } from "vitest";
import {
  canBeFinal, clearFinalOffer, FINAL_TITLE, finalOfferMessage, finalOfferNote,
  finalOfferSubject, isFinalOffer, markAsFinal,
} from "./finalOffer";
import { buildDocumentModel } from "./model";
import { DEFAULT_DOC_TEMPLATE } from "./template";
import { computeDocument } from "../tax/compute";
import type { SalesDocument } from "./create";

const quote = (over: Partial<SalesDocument> = {}): SalesDocument => ({
  id: "q1", number: "TZ/QT/2627/0117", revisionNo: 0,
  billContact: "Rajesh Sharma", billName: "ABC Private Limited",
  date: "2026-08-24", validUntil: "2026-09-23",
  preparedBy: "Abhinav Jain", currency: "INR", taxType: "gst",
  items: [{ id: "it1", qty: 1, rate: 10000, disc: 0, gst: 18 }], terms: [],
  billState: "Delhi", billCountry: "India", roundOff: false, ...over,
} as unknown as SalesDocument);

/* The real totals, not a stand-in: buildDocumentModel reads deep into them
   and a hand-made shape only tests the shape I imagined. */
const modelOf = (doc: SalesDocument, docType = "quotation" as const) =>
  buildDocumentModel({
    doc, settings: { company: { name: "TechZoid Technologies", state: "Delhi" } },
    totals: computeDocument(doc, "Delhi"),
    docType, template: DEFAULT_DOC_TEMPLATE, bankAccount: {},
  });

describe("which documents can carry a final price", () => {
  it("is a quotation and nothing else", () => {
    expect(canBeFinal("quotation")).toBe(true);
    /* A proforma is a request to pay a settled figure and an invoice is a
       demand; neither is an offer still being negotiated. A purchase order
       is us buying, where the price is the supplier's. */
    expect(canBeFinal("proforma")).toBe(false);
    expect(canBeFinal("invoice")).toBe(false);
    expect(canBeFinal("purchase_order")).toBe(false);
  });

  it("ignores the flag on a document that cannot carry one", () => {
    const marked = quote({ finalOffer: true });
    expect(isFinalOffer(marked, "quotation")).toBe(true);
    expect(isFinalOffer(marked, "proforma")).toBe(false);
    expect(isFinalOffer(marked, "invoice")).toBe(false);
  });
});

describe("marking a quotation final", () => {
  it("moves the revision on", () => {
    const next = markAsFinal(quote({ revisionNo: 1 }));
    expect(next.finalOffer).toBe(true);
    expect(next.revisionNo).toBe(2);
  });

  it("does not move it again when the same final price is sent twice", () => {
    /* The first email bounced, or the buyer asked for it again. That is one
       offer, not two, and must not read as a fresh revision each time. */
    const once = markAsFinal(quote({ revisionNo: 0 }));
    const twice = markAsFinal(once);
    expect(twice.revisionNo).toBe(1);
    expect(twice).toBe(once);
  });

  it("leaves the revision where it is when the mark is taken off", () => {
    /* Not wound back: the customer may already hold the document carrying
       it, and two documents at one revision — one final, one not — is the
       confusion this avoids. */
    const final = markAsFinal(quote({ revisionNo: 3 }));
    const undone = clearFinalOffer(final);
    expect(undone.finalOffer).toBe(false);
    expect(undone.revisionNo).toBe(4);
  });

  it("does not touch a document that was never final", () => {
    const plain = quote({ revisionNo: 2 });
    expect(clearFinalOffer(plain)).toBe(plain);
  });
});

describe("what the document says", () => {
  it("titles itself FINAL QUOTATION and prints the note", () => {
    const model = modelOf(markAsFinal(quote()));
    expect(model.title).toBe(FINAL_TITLE);
    expect(model.finalOffer).toBe(true);

    const note = model.notes.find((n) => n.heading === "FINAL PRICE");
    expect(note).toBeTruthy();
    expect(note!.lines.join(" ")).toContain("best and final price");
    expect(note!.lines.join(" ")).toContain("23 Sept 2026");
  });

  it("is an ordinary quotation until it is marked", () => {
    const model = modelOf(quote());
    expect(model.title).toBe("QUOTATION");
    expect(model.finalOffer).toBe(false);
    expect(model.notes.find((n) => n.heading === "FINAL PRICE")).toBeUndefined();
  });

  it("claims only what a higher revision of one number actually does", () => {
    /* It supersedes EARLIER REVISIONS OF THIS QUOTATION. It does not claim
       to override the terms, the GeM conditions, or anything quoted under
       another number — see finalOffer.ts. */
    const lines = finalOfferNote(quote()).join(" ");
    expect(lines).toContain("supersedes all earlier revisions of this quotation");
    expect(lines).not.toMatch(/terms|conditions|GeM/i);
  });

  it("still says something useful with no validity date", () => {
    const lines = finalOfferNote({ validUntil: "" }).join(" ");
    expect(lines).toContain("best and final price");
    expect(lines).not.toContain("undefined");
    expect(lines).not.toContain("Invalid Date");
  });
});

describe("what the email says", () => {
  it("says final in the first two words of the subject", () => {
    const subject = finalOfferSubject(quote(), "ABC Private Limited");
    expect(subject.startsWith("Final price")).toBe(true);
    expect(subject).toContain("TZ/QT/2627/0117");
    expect(subject).toContain("ABC Private Limited");
  });

  it("reads as a message, with the revision and the date in it", () => {
    const body = finalOfferMessage(markAsFinal(quote({ revisionNo: 1 })));
    expect(body).toContain("Dear Rajesh Sharma,");
    expect(body).toContain("best and final price");
    expect(body).toContain("revision 2");
    expect(body).toContain("23 Sept 2026");
    expect(body).toContain("Abhinav Jain");
    /* No greeting line at all where we do not know who we are writing to —
       "Dear Sir/Madam" announces that we did not. */
    expect(finalOfferMessage(quote({ billContact: "" }))).not.toMatch(/^Dear/);
  });

  it("never leaves a blank line stranded at the top or doubled", () => {
    const body = finalOfferMessage(quote({ billContact: "", preparedBy: "" }));
    expect(body.startsWith("\n")).toBe(false);
    expect(body).not.toContain("\n\n\n");
  });
});
