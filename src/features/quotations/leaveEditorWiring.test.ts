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
    const handles = SRC.match(/onClick=\{leave\.ask\}/g) ?? [];
    expect(handles.length, "Cancel and Back should both call leave.ask").toBeGreaterThanOrEqual(2);
    const esc = SRC.slice(SRC.indexOf('key: "Escape"'));
    expect(esc.slice(0, esc.indexOf("\n    },")), "Escape should leave by the same door")
      .toMatch(/leave\.ask\(\)/);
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
