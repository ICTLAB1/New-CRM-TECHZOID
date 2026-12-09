import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Saving leaves the editor open — and the open editor is the SAVED one.
 *
 * ── WHY A SOURCE TEST ────────────────────────────────────────────────
 *
 * The same reason as sendFromWiring.test.ts beside it: DocumentEditor and
 * QuotationsScreen want an API, a catalog, a price book, a customer list
 * and a settings object before they will mount, and what is worth holding
 * still here is a handful of lines of wiring. The behaviour was checked by
 * driving the real screens in a browser; this is what stops it drifting
 * back.
 *
 * ── THE THREE FAULTS IT IS FOR ───────────────────────────────────────
 *
 * 1. REPORTED: "after saving quotation it gets closed, but it must not
 *    close automatically." commit() ended with setEditing(null), so every
 *    save threw the writer back to the list. A quotation is saved
 *    part-written — to take its number and be sure of it — and then kept
 *    open while the lines and the terms are worked out.
 *
 * 2. The status dropdown IN THE LIST saves through the same function. A
 *    plain setEditing(doc) to keep the editor open would have flung the
 *    whole list into the editor every time somebody marked a row
 *    Accepted.
 *
 * 3. THE EXPENSIVE ONE. allocateNumber returns the document with the
 *    number the database gave it AND autoNumber turned off. An editor
 *    left open on its own pre-save copy still has autoNumber true, so the
 *    next Save takes a SECOND number out of the series for one document —
 *    the same class of fault as the tax invoices that all came out 0001.
 *    The editor has to adopt what came back.
 */

const read = (file: string) =>
  readFileSync(join(process.cwd(), "src/features/quotations", file), "utf8");

describe("saving a document", () => {
  const screen = read("QuotationsScreen.tsx");
  const editor = read("DocumentEditor.tsx");

  it("does not close the editor", () => {
    /* A STATEMENT, not the word. The comment in commit() explains what it
       used to do and names setEditing(null) while doing so, and a test
       that cannot tell prose from code fails on its own documentation. */
    const commit = screen.slice(screen.indexOf("const commit = async"));
    const body = commit.slice(0, commit.indexOf("const duplicate"));
    expect(body).not.toMatch(/^\s*setEditing\(null\);\s*$/m);
  });

  it("updates only an editor already open on that same document", () => {
    /* Not setEditing(doc): the list's status dropdown saves through here
       too, and that would open the editor on top of the list. */
    expect(screen).toMatch(/setEditing\(\(cur\) => \(cur && cur\.id === doc\.id \? doc : cur\)\);/);
  });

  it("hands the filed document back to whoever asked for the save", () => {
    const save = screen.slice(screen.indexOf("const save = async"), screen.indexOf("const commit = async"));
    expect(save).toMatch(/return saved;/);
  });

  it("makes the editor adopt what came back", () => {
    /* Or the next Save takes a second number out of the series: the
       document on screen still has autoNumber true and the provisional
       number it was drafted under. */
    expect(editor).toMatch(/const saveNow = async \([\s\S]*?const filed = await onSave\(next\);\s*if \(filed\) setDoc\(filed\);/);
    /* Every route to a save goes through it — the button, the shortcut,
       and the send that marks a document Sent. */
    expect(editor).toMatch(/onConfirm: \(\) => \{ void saveNow\(\); \}/);
    expect(editor).toMatch(/onSent=\{\(\) => void saveNow\(\{ \.\.\.doc, status:/);
    expect(editor).not.toMatch(/onConfirm: \(\) => onSave\(doc\)/);
  });
});
