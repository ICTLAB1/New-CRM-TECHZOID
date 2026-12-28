import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The off switch for a quotation's follow-ups.
 *
 * ── THE FAULT IT IS FOR ──────────────────────────────────────────────
 *
 * REPORTED: "there is no option to stop followup for quotations.. make
 * and enable it optionally."
 *
 * There was a Stop button, but only once a sequence had been armed, and
 * it was one-way: it cancelled the queued rows, and sending the document
 * again armed them afresh. The only chance to decline beforehand was a
 * tick inside the send dialog — so a salesperson who downloaded the PDF
 * and sent it from Outlook, which the code elsewhere notes is most of
 * them, had no way to say no at all.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * What the switch MEANS is tested properly against the real rule, twice,
 * in domain/followups/followups.test.ts and netlify/lib/lib.test.mjs —
 * once for each copy of stopReason. This holds the wiring that those two
 * cannot see: that the editor passes the flag and saves it, and that the
 * strip offers the switch rather than only reporting the state.
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

const editor = read("src/features/quotations/DocumentEditor.tsx");
const strip = read("src/features/quotations/FollowUpStrip.tsx");
const create = read("src/domain/documents/create.ts");

describe("turning follow-ups off for one quotation", () => {
  it("is a field on the document, so it travels with it", () => {
    expect(create).toContain("followUpsOff?: boolean;");
  });

  it("is handed to the strip by the editor", () => {
    expect(editor).toContain("followUpsOff={doc.followUpsOff === true}");
    expect(editor).toContain("onFollowUpsOff=");
  });

  /* A decision about what this CRM does when nobody is watching must not
     sit in unsaved state: that is how a customer gets chased by a
     document somebody believed they had turned off. */
  it("is saved the moment it is changed, not on the next Save", () => {
    const wiring = editor.slice(editor.indexOf("<FollowUpStrip"));
    const block = wiring.slice(0, wiring.indexOf("/>"));
    expect(block).toMatch(/onFollowUpsOff=\{\(off\) => \{ void saveNow\(\{ \.\.\.doc, followUpsOff: off \}\); \}\}/);
  });

  it("offers the switch rather than only reporting it", () => {
    expect(strip).toContain("onFollowUpsOff(!e.target.checked)");
    expect(strip).toMatch(/type="checkbox"/);
  });

  /* The old Stop button cancels what is queued; this says "not this one"
     and keeps saying it. Both are wanted, so both are offered. */
  it("keeps the Stop button as well", () => {
    expect(strip).toContain("Stop follow-ups");
  });

  /* The strip is rendered on screens that cannot save the document. An
     off switch that silently does nothing is worse than none.

     MATCHED ON THE CONDITION, not on one spelling of it. This used to pin
     the exact ternary, and so failed when the switch was moved to module
     scope and the ternary became an early return — a refactor that changed
     nothing about when the switch appears. A test that breaks on
     rephrasing teaches people to loosen it until it checks nothing. */
  it("hides the switch where there is nothing to save it with", () => {
    expect(strip).toMatch(/!chaseable \|\| !onFollowUpsOff\)?\s*(\?\s*null|return null)/);
  });

  it("says plainly that queued messages are stopped too", () => {
    expect(strip).toMatch(/including anything already queued/i);
  });

  /* It used to end "You can turn them off on the send dialog", which was
     the whole complaint: that was the only place you could. */
  it("no longer sends the reader to the send dialog to decline", () => {
    expect(strip).not.toContain("turn them off on the send dialog");
  });
});
