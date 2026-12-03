import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Every kind of record the reassignment cascade moves is actually written
 * back.
 *
 * ── THE BUG THIS EXISTS FOR ──────────────────────────────────────────
 *
 * Tax invoices were missing from the cascade for a long time. A handover
 * moved the quotations, the proformas, the orders, the challans and the
 * subscriptions, and left the invoices with the old owner — so the new
 * owner got an account whose money they could not see, row-level security
 * keeping it visible only to somebody who no longer handled it. The count
 * shown before the handover was short by the same documents, so the screen
 * agreed with itself and both were wrong.
 *
 * ── WHY THIS IS A SOURCE TEST AND NOT A UNIT TEST ────────────────────
 *
 * TypeScript already stops HALF of it coming back: `ownershipOf` returns an
 * `OwnershipWorkspace`, so a missing list there is a compile error — which
 * is how adding `invoices` to that type found six other places that build
 * one.
 *
 * It cannot stop the other half. `applyOwnership` is a sequence of
 * `move(...)` calls, and leaving one out compiles perfectly and silently
 * does nothing: the records are carried through the cascade, counted in
 * the promise shown to the admin, and then not saved. That is the exact
 * shape of the original bug, and nothing about the types would object.
 *
 * `applyOwnership` is a closure inside a 900-line component, so reaching it
 * from a unit test would mean rendering the whole Workbench or pulling the
 * logic out into a module for the sake of being tested. Reading the source
 * is cheaper and fails for the right reason, with a message that says what
 * to add.
 */

const SOURCE = readFileSync(join(import.meta.dirname, "Workbench.tsx"), "utf8");

/** The lists the cascade can move, read from the projection itself. */
function projectedLists(): string[] {
  const block = /const ownershipOf = \(data: WorkspaceData\): OwnershipWorkspace => \(\{([\s\S]*?)\n\}\);/
    .exec(SOURCE)?.[1];
  if (!block) throw new Error("ownershipOf is not where this test expects it — update the pattern, not the expectation");
  return [...block.matchAll(/^\s*([a-zA-Z]+):/gm)].map((m) => m[1]!);
}

/**
 * Which cascade lists `applyOwnership` actually writes back.
 *
 * READ FROM `owners(next.X)` AND NOT FROM THE FIRST ARGUMENT, because the
 * two names differ on purpose: the database table is `quotes` and every
 * screen calls them quotations, so the call reads
 * `move("quotations", quotations, owners(next.quotes))`. The first argument
 * names the table being saved; `next.X` names the cascade list being read,
 * and that is the one this test is about.
 */
function movedLists(): string[] {
  const block = /const applyOwnership = \(next: OwnershipWorkspace\) => \{([\s\S]*?)\n  \};/
    .exec(SOURCE)?.[1];
  if (!block) throw new Error("applyOwnership is not where this test expects it — update the pattern, not the expectation");
  return [...block.matchAll(/owners\(next\.([a-zA-Z]+)\)/g)].map((m) => m[1]!);
}

describe("the reassignment cascade's wiring", () => {
  it("PROJECTS THE TAX INVOICES", () => {
    expect(projectedLists()).toContain("invoices");
  });

  it("WRITES THE TAX INVOICES BACK", () => {
    /* The half the compiler cannot check: a missing move() compiles, and
       quietly does nothing. */
    expect(movedLists()).toContain("invoices");
  });

  it("WRITES BACK EVERY LIST IT PROJECTS", () => {
    /* The general rule, so the next record type added to the cascade
       cannot repeat this. `challans` is keyed by order rather than
       customer but still moves, so it is in both lists like the rest. */
    const projected = projectedLists();
    const moved = movedLists();
    expect(projected.length).toBeGreaterThan(0);
    for (const list of projected) {
      expect(moved, `applyOwnership never saves ${list} — add move("${list}", …)`).toContain(list);
    }
  });

  it("does not claim to save something it never projected", () => {
    const projected = projectedLists();
    for (const list of movedLists()) {
      expect(projected, `applyOwnership saves ${list}, which ownershipOf does not carry`).toContain(list);
    }
  });
});
