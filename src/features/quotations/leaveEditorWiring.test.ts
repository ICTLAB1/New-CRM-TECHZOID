import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Leaving the document editor — a back button, Escape, and a question.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * The same reason as saveStaysOpenWiring.test.ts beside it: DocumentEditor
 * wants an API, a catalog, a price book, a customer list and a settings
 * object before it will mount, and what is worth holding still is a
 * handful of lines of wiring. The behaviour was driven in a real browser;
 * this is what stops it drifting back.
 *
 * ── THE THREE FAULTS IT IS FOR ───────────────────────────────────────
 *
 * 1. REPORTED: "in quotation there is no back button make it." There was
 *    none. The editor is drawn into the screen rather than into a Modal,
 *    so the only way out was a Cancel button at the foot of a form long
 *    enough to need scrolling back up to.
 *
 * 2. REPORTED: "esc means cancel that screen." Escape did nothing here.
 *    Every dialog in the app answers it; this screen holds more work than
 *    most of them and answered nothing.
 *
 * 3. NOT REPORTED, AND WORSE. Cancel discarded the document without
 *    asking, however much had been typed into it. A dialog in this app
 *    asks first. The screen holding a half-written quotation should not be
 *    the exception because of what it happens to be drawn into.
 */

const SRC = readFileSync(
  join(process.cwd(), "src/features/quotations/DocumentEditor.tsx"), "utf8",
);

describe("leaving the document editor", () => {
  it("has a back control", () => {
    expect(SRC).toMatch(/>\s*Back\s*</);
  });

  it("binds Escape", () => {
    expect(SRC).toMatch(/key:\s*"Escape"/);
  });

  /* Escape is the one key that must reach the handler from inside a field:
     it has never meant a character, and it is pressed precisely when
     somebody is halfway through a line they have decided against. The
     hotkey hook suppresses bare keys while typing unless told otherwise. */
  it("lets Escape work while the caret is in a field", () => {
    const esc = SRC.slice(SRC.indexOf('key: "Escape"'));
    const binding = esc.slice(0, esc.indexOf("},"));
    expect(binding).toMatch(/whileTyping:\s*true/);
  });

  /* THE ONE THAT BITES. The catalog, the price book, the new-customer
     sheet and every SearchSelect are dialogs with their own Escape, and
     both handlers see the same keypress. Without the gate, one Escape
     would close the dialog AND set the editor behind it asking whether to
     discard the document. */
  it("stands aside while a dialog is open over it", () => {
    const esc = SRC.slice(SRC.indexOf('key: "Escape"'));
    const binding = esc.slice(0, esc.indexOf("\n    },"));
    expect(binding).toMatch(/if\s*\(anyDialogOpen\(\)\)\s*return;/);
    expect(SRC).toMatch(/import \{ anyDialogOpen \} from "\.\.\/\.\.\/components\/scrollLock"/);
  });

  /* One door, three handles. If Cancel kept its own straight-to-onClose
     path, the question would be asked on two ways out of three — which is
     worse than never asking, because it teaches that leaving is safe. */
  it("sends Cancel, Back and Escape through the same guard", () => {
    const handles = SRC.match(/onClick=\{askToLeave\}/g) ?? [];
    expect(handles.length, "Cancel and Back should both go through the guard").toBeGreaterThanOrEqual(2);
    const esc = SRC.slice(SRC.indexOf('key: "Escape"'));
    expect(esc.slice(0, esc.indexOf("\n    },")), "Escape should leave by the same door")
      .toMatch(/askToLeave\(\)/);
    expect(SRC, "Cancel must not bypass the guard").not.toMatch(/onClick=\{onClose\}>Cancel/);
  });

  it("asks only when there is something to lose", () => {
    const block = SRC.slice(SRC.indexOf("const leave = useConfirmedAction"));
    expect(block.slice(0, 500)).toMatch(/enabled:\s*dirty/);
  });

  /* The comparison must be conservative in one direction only: saying
     "dirty" about a clean document costs one extra question, saying
     "clean" about a changed one costs somebody their work. */
  it("treats a document it cannot compare as unsaved", () => {
    const block = SRC.slice(SRC.indexOf("const dirty = useMemo"));
    const body = block.slice(0, block.indexOf("}, [doc, baseline]"));
    expect(body).toMatch(/catch\s*\{[\s\S]*?return true;/);
  });

  it("renders the guard's dialog, or it could never appear", () => {
    expect(SRC).toMatch(/\{leave\.dialog\}/);
  });
});

/**
 * Reaching the customer from the document that names them.
 *
 * REPORTED: "there must be a edit customer button and open customer
 * button, in quotation and PI and other panels too." There was neither.
 * The moment a GSTIN turns out to be wrong is the moment somebody is
 * raising a document against it, and the only route was to leave a
 * half-written quotation, find the customer on another screen and come
 * back to a document still carrying the old snapshot.
 */
describe("the customer buttons on a document", () => {
  it("offers both doors", () => {
    expect(SRC).toMatch(/>\s*Open customer\s*</);
    expect(SRC).toMatch(/>\s*Edit customer\s*</);
  });

  /* Two buttons that open nothing are worse than no buttons, and "not
     linked to a customer" is a real state on a purchase order. */
  it("shows them only when a customer is actually named", () => {
    expect(SRC).toMatch(/\{linkedCustomer \?/);
  });

  /* The SNAPSHOT on the document is not the record. Editing the snapshot
     corrects nothing — the record is what the next document reads. */
  it("edits the workspace's customer, not the document's copy", () => {
    const block = SRC.slice(SRC.indexOf("const linkedCustomer"));
    expect(block.slice(0, 200)).toMatch(/customers\.find\(\(c\) => c\.id === doc\.customerId\)/);
  });

  /* And the correction has to land on the document too, or the CRM is
     fixed and the printed invoice still shows the old GSTIN. */
  it("pushes the correction back onto the open document", () => {
    const block = SRC.slice(SRC.indexOf("const saveLinkedCustomer"));
    const body = block.slice(0, block.indexOf("\n  };"));
    expect(body).toMatch(/applyCustomer\(d, c, settings\)/);
    expect(body).toMatch(/onUpdateCustomer\?\.\(c\)/);
  });

  /* onCreateCustomer PREPENDS. Saving a correction through it would leave
     two rows with the same id, and screens reading by id would get
     whichever they found first. */
  it("saves a correction through the update path, not the create one", () => {
    const block = SRC.slice(SRC.indexOf("const saveLinkedCustomer"));
    expect(block.slice(0, block.indexOf("\n  };")), "must not reuse the create path")
      .not.toMatch(/onCreateCustomer/);
  });
});

/**
 * Going to the customer's account from a document.
 *
 * "Open customer" NAVIGATES — it switches the shell to the customers
 * screen — which unmounts this editor exactly as Cancel does. Sending it
 * straight there would have thrown away a half-written quotation with no
 * question asked: the same fault the leave guard was added for, under a
 * button whose label promises nothing of the kind.
 *
 * It opens the account rather than the sheet because the account —
 * statement, history, renewals — is built where the documents and bills
 * are loaded. A sheet opened from here has no profile and shows the form
 * alone, which is the right thing for "Edit customer" and far less than
 * "Open customer" says.
 */
describe("opening the customer's account from a document", () => {
  it("asks about unsaved work before navigating away", () => {
    const at = SRC.indexOf("onOpenCustomerRecord) {");
    expect(at, "the navigation branch should exist").toBeGreaterThan(-1);
    expect(SRC.slice(at, at + 220)).toMatch(/leaveFor\(/);
    expect(SRC.slice(at, at + 220), "must not navigate straight out")
      .not.toMatch(/^\s*onOpenCustomerRecord\(linkedCustomer\.id\);/m);
  });

  /* The confirm fires later, after the state that chose the destination
     has re-rendered, so where to go is held in a ref. */
  it("remembers where it was going across the question", () => {
    expect(SRC).toMatch(/leavingTo = useRef/);
    const block = SRC.slice(SRC.indexOf("const leave = useConfirmedAction"));
    expect(block.slice(0, 700)).toMatch(/leavingTo\.current/);
  });

  /* A cancelled "Open customer" must not leave its destination behind for
     the next plain Cancel to walk into. */
  it("forgets the destination on an ordinary exit", () => {
    expect(SRC).toMatch(/const askToLeave = \(\) => \{ leavingTo\.current = null;/);
  });

  it("falls back to the sheet where the shell cannot navigate", () => {
    const at = SRC.indexOf("onOpenCustomerRecord) {");
    expect(SRC.slice(at, at + 300)).toMatch(/setOpenCustomer\(\{ customer: linkedCustomer \}\)/);
  });
});
