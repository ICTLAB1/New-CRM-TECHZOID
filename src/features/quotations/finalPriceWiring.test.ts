import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The final price reaches the WORDS as well as the attachment.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * Same reason as sendFromWiring.test.ts beside it: `EmailDialog` lives in
 * a file that wants an API, a catalog, a price book and a document before
 * it will mount, and what is worth protecting here is a handful of lines
 * of wiring. The behaviour itself is covered in
 * domain/documents/finalOffer.test.ts.
 *
 * ── THE FAILURE IT IS FOR, WHICH ACTUALLY HAPPENED ───────────────────
 *
 * EmailDialog is mounted all the time and shown by an `open` prop, so its
 * useState took the subject and body from the document AS IT WAS WHEN THE
 * EDITOR OPENED and never looked again. Marking a quotation as the final
 * price changed the title on the page, the revision, the preview and the
 * attachment — and not one word of the email carrying them. It went out
 * titled FINAL QUOTATION under a subject line that did not say so, which
 * is worse than not having the feature: the customer is told in the
 * attachment that this is our last price, in a message that reads like
 * every earlier one.
 *
 * Seen in a browser, not reasoned about. Driving the real button showed
 * the right PDF beside the wrong email.
 */

const read = (file: string) =>
  readFileSync(join(process.cwd(), "src/features/quotations", file), "utf8");

describe("the Send final price button", () => {
  const src = read("DocumentActions.tsx");

  it("re-seeds the dialog's fields each time it opens", () => {
    /* The guard: an effect on `open` that writes the defaults back into
       state. Without it the dialog shows whatever it was built with. */
    const effect = src.match(/useEffect\(\(\) => \{\s*if \(!open\) return;\s*setTo\([\s\S]*?\}, \[open\]\);/);
    expect(effect, "EmailDialog must re-seed to/cc/subject/message when it opens").toBeTruthy();
    const body = effect![0];
    for (const setter of ["setTo(defaultTo)", "setCc(defaultCc)", "setSubject(defaultSubject)", "setMessage(defaultMessage)"]) {
      expect(body).toContain(setter);
    }
    /* And ONLY on the open edge: the document changes under this dialog
       while it is open, and re-seeding then wipes what is being typed. */
    expect(body.trimEnd().endsWith("}, [open]);")).toBe(true);
  });

  it("opens the email only once the document has come back marked final", () => {
    /* Marking it is a change to the document. Opening the dialog in the
       same click builds the subject, the body and the attachment from the
       document as it was a moment earlier. */
    expect(src).toContain("setAwaitingFinal(true)");
    expect(src).toMatch(/if \(!awaitingFinal \|\| !doc\.finalOffer\) return;/);
  });

  it("does not save-and-close when marking a quotation final", () => {
    /* onSave in DocumentEditor saves AND CLOSES. Calling it here took the
       editor away before the email it was opening could appear. */
    const editor = read("DocumentEditor.tsx");
    const wiring = editor.match(/onFinalOffer=\{[^}]*\}/)?.[0] ?? "";
    expect(wiring).toContain("setDoc(markAsFinal)");
    expect(wiring).not.toContain("onSave");
  });

  it("uses the final wording for every way of emailing a final quotation", () => {
    /* Not only the button that marked it. A document that calls itself
       FINAL QUOTATION, emailed from the ordinary Send button under the
       ordinary subject, is the same mismatch in a quieter place. */
    expect(src).toMatch(/const sendingFinal = isFinalOffer\(doc, docType\);/);
    expect(src).toMatch(/sendingFinal\s*\n?\s*\? finalOfferMessage\(doc\)/);
    expect(src).toMatch(/sendingFinal\s*\n?\s*\? finalOfferSubject\(doc/);
    expect(src).toMatch(/label: sendingFinal \? "Final Quotation"/);
  });

  it("offers the button only where a final price means something", () => {
    /* A proforma is a request to pay a settled figure and an invoice is a
       demand; neither is an offer under negotiation. And without a handler
       to save the mark, the button is not shown rather than shown and
       silently doing nothing. */
    expect(src).toMatch(/canBeFinal\(docType\) && onFinalOffer && !sendingFinal/);
  });
});
