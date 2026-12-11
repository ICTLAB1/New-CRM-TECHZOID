import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * THE GATE IS STILL ON EVERY DOOR.
 *
 * A purchase order may not go to a supplier until an Admin has approved
 * it. Three ways out of this screen hand somebody a document to send —
 * email it, open it in WhatsApp, download the PDF — and a rule applied
 * to two of them is not a rule. The failure this prevents is somebody
 * adding a fourth next year and nobody noticing the gate was not on it.
 *
 * "Open PDF" is deliberately NOT guarded. The Admin being asked to
 * approve an order has to read it, and so does whoever prepared it; what
 * they see is watermarked NOT APPROVED across its face, which is the
 * control. A preview nobody can open would only mean approving blind.
 *
 * These read the source. That is the right level for this claim: it is
 * about the shape of the file, not about what one render happens to do,
 * and the behaviour it guards (who may approve) is proved against a real
 * Postgres in supabase/tests/po_approval.sql and against the real
 * component in poApproval.render.test.tsx.
 */

const root = join(__dirname, "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

/** Comments carry the words we are looking for; strip them first. */
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("the purchase-order gate in DocumentActions", () => {
  const src = code(read("features/quotations/DocumentActions.tsx"));

  it("asks the one rule rather than reading the state itself", () => {
    /* If this file started comparing `approvalState` by hand it would be
       a second copy of the rule, and the two would drift. */
    expect(src).toContain("canIssuePurchaseOrder");
    expect(src).not.toMatch(/approvalState\s*===/);
  });

  it("guards the email, WhatsApp and the download", () => {
    /* Matched as written, on purpose. Rewriting one of these in another
       shape should fail this test and send whoever did it back to check
       the gate is still on the door, rather than passing because the
       words "issue.ok" survive somewhere else in the file. */
    expect(src).toContain("issue.ok ? setEmailOpen(true) : refuse()");
    expect(src).toContain("issue.ok ? setWhatsAppOpen(true) : refuse()");

    const download = src.indexOf("const download = ");
    expect(download).toBeGreaterThan(-1);
    const body = src.slice(download, download + 420);
    expect(body).toContain("if (!issue.ok) { refuse(); return; }");
    /* And the guard comes BEFORE the file is built, not after. */
    expect(body.indexOf("issue.ok")).toBeLessThan(body.indexOf("downloadPdf("));
  });

  it("tells the person why rather than doing nothing", () => {
    /* A button that silently fails reads as a broken CRM, and the next
       thing that happens is the PDF going out from somebody's phone. */
    expect(src).toContain("issue.reason");
  });
});

describe("the approval is the database's to state, not the browser's", () => {
  it("never writes the approval fields back into the document blob", () => {
    /* They are columns a browser holds no privilege on. Copying them
       into `data` would leave a second, writable copy of "this was
       approved" beside the real one. */
    const store = code(read("data/store.ts"));
    expect(store).toContain("dataToSave");
    const entities = code(read("data/entities.ts"));
    expect(entities).toContain("APPROVAL_FIELDS");
    expect(entities).toContain("delete out[field]");
  });

  it("reads them as real columns, not out of the blob", () => {
    const entities = code(read("data/entities.ts"));
    expect(entities).toContain("approval_state");
    expect(entities).toContain("selectFor");
  });
});

describe("the document itself", () => {
  it("carries the watermark and the stamp on the model", () => {
    /* So the PDF, the preview and the screen cannot disagree about
       whether an order was authorised. */
    const model = code(read("domain/documents/model.ts"));
    expect(model).toContain("approvalWatermark");
    expect(model).toContain("approvalStamp");
  });

  it("draws the watermark last, over everything", () => {
    /* Drawn earlier, a later block covers it — and a purchase order
       whose NOT APPROVED is hidden behind the item table is a purchase
       order a supplier will act on. */
    const render = code(read("documents/pdf/render.ts"));
    const draw = render.indexOf("drawApprovalWatermark();");
    const pageLoop = render.indexOf("for (let i = 1; i <= pages; i++)");
    expect(draw).toBeGreaterThan(pageLoop);
    expect(pageLoop).toBeGreaterThan(-1);
  });
});
